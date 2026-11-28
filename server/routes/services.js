const express = require('express');
const router = express.Router();
const { responderError } = require('../lib/errorSeguro');
const db = require('../db');
const { auth, adminOnly } = require('../middleware/auth');

// Toda ruta de servicios requiere sesión
router.use(auth);

// Leer el catálogo lo puede hacer cualquier usuario autenticado
// (lo necesita la página de Empleados para asignar acceso a servicios)
router.get('/', async (req, res) => {
  try {
    const rows = await db.allAsync('SELECT * FROM service_types ORDER BY name');
    res.json(rows);
  } catch (e) { responderError(res, e); }
});

// Crear/editar/borrar el catálogo (incluye PRECIOS) — solo super_admin
router.post('/', adminOnly, async (req, res) => {
  const { name, description, price } = req.body;
  if (!name || price == null) return res.status(400).json({ error: 'Nombre y precio requeridos' });
  try {
    const r = await db.runAsync(
      'INSERT INTO service_types (name, description, price) VALUES (?, ?, ?)',
      [name, description || null, price]
    );
    res.json({ id: r.lastID });
  } catch (e) { responderError(res, e); }
});

router.put('/:id', adminOnly, async (req, res) => {
  const { name, description, price, active } = req.body;
  try {
    await db.runAsync(
      'UPDATE service_types SET name=?, description=?, price=?, active=? WHERE id=?',
      [name, description, price, active ?? 1, req.params.id]
    );
    res.json({ ok: true });
  } catch (e) { responderError(res, e); }
});

router.delete('/:id', adminOnly, async (req, res) => {
  await db.runAsync('UPDATE service_types SET active = 0 WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
});

module.exports = router;
