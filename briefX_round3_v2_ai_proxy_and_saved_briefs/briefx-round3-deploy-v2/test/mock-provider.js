// Local stand-in for an AI provider. It records what it was sent and replies according to the mode.
const http = require('http');

const GOOD_REPLY = JSON.stringify({ items: [
  { state: 'confirmed', cat: 'Feature', title: 'Online payment', evidence: 'online payment' },
  { state: 'confirmed', cat: 'Page', title: 'Mobile app', evidence: 'mobile app' },          // not in the request: must be dropped
  { state: 'weird', cat: 'Weird', title: 'Cakes page', evidence: 'show our cakes' },        // bad state/cat: coerced
  { state: 'confirmed', cat: 'Feature', title: '', evidence: 'bakery' },                     // no title: dropped
] });

function startMockProvider(port) {
  const state = { mode: 'ok', last: null };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      state.last = { url: req.url, headers: req.headers, body: JSON.parse(body || '{}') };
      const reply = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
      const text = state.mode === 'garbage' ? 'Sorry, I cannot help with that.' : GOOD_REPLY;
      const wrap = () => (req.url.includes('/v1/messages')
        ? { content: [{ type: 'text', text }] }
        : { choices: [{ message: { content: text } }] });
      if (state.mode === 'error') return reply(500, { error: 'boom' });
      if (state.mode === 'slow') return setTimeout(() => reply(200, wrap()), 2000);
      reply(200, wrap());
    });
  });
  return new Promise(resolve => server.listen(port, () => resolve({ server, state })));
}

module.exports = { startMockProvider };
