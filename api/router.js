const apiHandler = require('./[...path].js');

module.exports = function router(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const route = url.searchParams.get('__vercel_path');
  if (route) {
    const segments = route.split('/').filter(Boolean);
    const query = new URLSearchParams(url.searchParams);
    query.delete('__vercel_path');
    const queryString = query.toString();
    req.url = `/api/${segments.map(encodeURIComponent).join('/')}${queryString ? `?${queryString}` : ''}`;
  }
  return apiHandler(req, res);
};
