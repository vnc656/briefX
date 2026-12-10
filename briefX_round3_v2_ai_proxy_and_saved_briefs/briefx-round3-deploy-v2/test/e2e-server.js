// Local stand-in for Netlify: serves the site and routes /.netlify/functions and /.netlify/identity.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { setStoreForTests } = require('../lib/store');
const { createMemStore } = require('./memstore');
const briefs = require('../netlify/functions/briefs').handler;
const share = require('../netlify/functions/share').handler;
const ai = require('../netlify/functions/ai').handler;

const ROOT = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };

function startServer(port) {
  setStoreForTests(createMemStore());
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', async () => {
      const url = new URL(req.url, 'http://localhost');
      const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
      try {
        if (url.pathname.startsWith('/.netlify/identity/')) {
          const kind = url.pathname.split('/').pop();
          if (kind === 'token') {
            const form = new URLSearchParams(body);
            if ((form.get('password') || '').length < 8) return send(400, { msg: 'Invalid login credentials' });
            return send(200, { access_token: 'tok:' + form.get('username'), expires_in: 3600 });
          }
          if (kind === 'signup') {
            const j = JSON.parse(body || '{}');
            if ((j.password || '').length < 8) return send(400, { msg: 'Password should be at least 8 characters' });
            return send(200, { email: j.email });
          }
          return send(404, { msg: 'unknown identity route' });
        }
        if (url.pathname.startsWith('/.netlify/functions/')) {
          const name = url.pathname.split('/').pop();
          const fn = name === 'briefs' ? briefs : name === 'ai' ? ai : share;
          const auth = req.headers.authorization || '';
          const sub = auth.startsWith('Bearer tok:') ? auth.slice('Bearer tok:'.length) : null;
          const event = { httpMethod: req.method, body: body || null, queryStringParameters: Object.fromEntries(url.searchParams), headers: req.headers };
          const context = sub ? { clientContext: { user: { sub } } } : {};
          const r = await fn(event, context);
          res.writeHead(r.statusCode, r.headers);
          return res.end(r.body);
        }
        const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
        const full = path.join(ROOT, file);
        if (!full.startsWith(ROOT) || !fs.existsSync(full)) { res.writeHead(404); return res.end('not found'); }
        res.writeHead(200, { 'content-type': TYPES[path.extname(full)] || 'application/octet-stream' });
        res.end(fs.readFileSync(full));
      } catch (e) {
        send(500, { error: String(e && e.message) });
      }
    });
  });
  return new Promise(resolve => server.listen(port, () => resolve(server)));
}

module.exports = { startServer };
if (require.main === module) startServer(Number(process.argv[2] || 8765)).then(() => console.log('serving on', process.argv[2] || 8765));
