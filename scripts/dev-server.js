require('dotenv').config({ path: '.env.local' });
const fs = require('fs');
const http = require('http');
const path = require('path');
const apiHandler = require('../api/[...path].js');

const root = path.resolve(__dirname, '..');
const assets = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8']
};
const headers = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: https:; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'"
};

function sendText(res, status, message) {
  res.writeHead(status, { ...headers, 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(message);
}

const port = Number(process.env.PORT || 3000);
const server = http.createServer(async (req, res) => {
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);

  if (req.url.split('?')[0].startsWith('/api/')) {
    res.status = (status) => {
      res.statusCode = status;
      return res;
    };
    res.json = (value) => {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(value));
      return res;
    };
    try {
      await apiHandler(req, res);
    } catch (error) {
      console.error('Local API request failed:', error);
      if (!res.headersSent) sendText(res, 500, 'The API request could not be completed.');
    }
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    return sendText(res, 400, 'Invalid request path.');
  }
  const asset = assets[pathname];
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return sendText(res, 405, 'Method not allowed.');
  }
  if (!asset) return sendText(res, 404, 'Not found.');

  const filePath = path.join(root, asset[0]);
  fs.readFile(filePath, (error, content) => {
    if (error) {
      console.error(`Unable to serve ${asset[0]}:`, error.message);
      return sendText(res, 500, 'The requested app file could not be loaded.');
    }
    res.writeHead(200, {
      ...headers,
      'Content-Type': asset[1],
      'Content-Length': content.length
    });
    res.end(req.method === 'HEAD' ? undefined : content);
  });
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Tech Accessories app is running at http://localhost:${port}`);
});

server.on('error', (error) => {
  console.error('Unable to start the local server:', error.message);
  process.exitCode = 1;
});
