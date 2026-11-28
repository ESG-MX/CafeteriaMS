/* Choque contra un índice o restricción ÚNICA, por NÚMERO de error de SQL Server
   (2601 índice, 2627 restricción). Buscar el nombre del índice dentro del mensaje
   se rompe en cuanto el texto cambia de idioma o de versión.
   (`routes/users.js` tiene su propia copia de esta misma regla.) */
const esDuplicado = (e) => e?.number === 2601 || e?.number === 2627

module.exports = { esDuplicado }
