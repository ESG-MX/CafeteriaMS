function parseConnectionString(connStr) {
  const obj = {};
  connStr.split(';').forEach(pair => {
    const idx = pair.indexOf('=');
    if (idx < 0) return;
    const key = pair.slice(0, idx).trim().toLowerCase();
    const val = pair.slice(idx + 1).trim();
    if (key) obj[key] = val;
  });
  const serverRaw   = obj['server'] || obj['data source'] || '';
  const serverClean = serverRaw.replace(/^tcp:/i, '');
  const [host, portStr] = serverClean.split(',');
  return {
    server:   host.trim(),
    port:     portStr ? parseInt(portStr.trim(), 10) : 1433,
    database: obj['initial catalog'] || obj['database'] || '',
    user:     obj['user id'] || obj['uid'] || obj['user'] || '',
    password: obj['password'] || obj['pwd'] || '',
    options: {
      encrypt:                true,
      trustServerCertificate: false,
      connectTimeout:         30000,
      requestTimeout:         30000,
    },
  };
}

module.exports = parseConnectionString;
