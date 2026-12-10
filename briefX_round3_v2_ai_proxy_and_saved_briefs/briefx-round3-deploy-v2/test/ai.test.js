const assert = require('assert');
const { setStoreForTests } = require('../lib/store');
const { createMemStore } = require('./memstore');
const { startMockProvider } = require('./mock-provider');
const ai = require('../netlify/functions/ai').handler;

const KEY = 'test-key-123';
const TEXT = 'We need a website for our bakery. It should show our cakes and take online payment. Budget is ₹25,000.';
const ctx = sub => (sub ? { clientContext: { user: { sub } } } : {});
const post = (body, method = 'POST') => ({ httpMethod: method, body: body === undefined ? null : JSON.stringify(body), queryStringParameters: {} });
const data = r => JSON.parse(r.body);

let passed = 0;
async function t(name, fn) { await fn(); passed++; console.log('  ok  ' + name); }

(async () => {
  const store = createMemStore();
  setStoreForTests(store);
  const { server, state } = await startMockProvider(8781);
  process.env.AI_API_KEY = KEY;
  process.env.AI_BASE_URL = 'http://localhost:8781';
  process.env.AI_PROVIDER = 'anthropic';
  process.env.AI_TIMEOUT_MS = '500';
  delete process.env.AI_ENABLED;
  console.log('AI proxy tests');

  await t('anonymous requests are refused before any provider call', async () => {
    state.last = null;
    const r = await ai(post({ text: TEXT }), ctx(null));
    assert.equal(r.statusCode, 401);
    assert.equal(state.last, null);
  });

  await t('only POST is accepted', async () => {
    assert.equal((await ai(post(undefined, 'GET'), ctx('u1'))).statusCode, 405);
  });

  await t('the site says so when no key is configured, and no key is needed in the browser', async () => {
    const saved = process.env.AI_API_KEY; delete process.env.AI_API_KEY;
    const r = await ai(post({ text: TEXT }), ctx('u1'));
    assert.equal(r.statusCode, 503);
    process.env.AI_API_KEY = saved;
  });

  await t('the site owner can switch hybrid mode off', async () => {
    process.env.AI_ENABLED = 'off';
    assert.equal((await ai(post({ text: TEXT }), ctx('u1'))).statusCode, 503);
    delete process.env.AI_ENABLED;
  });

  await t('empty and over-long requests are refused', async () => {
    assert.equal((await ai(post({ text: '   ' }), ctx('u1'))).statusCode, 400);
    assert.equal((await ai(post({ text: 'x'.repeat(6001) }), ctx('u1'))).statusCode, 413);
  });

  await t('a valid request reaches the provider with the server key, and only the request text is sent as content', async () => {
    state.mode = 'ok';
    state.last = null;
    const r = await ai(post({ text: TEXT }), ctx('u2'));
    assert.equal(r.statusCode, 200);
    assert.equal(state.last.headers['x-api-key'], KEY);
    assert.equal(state.last.body.messages[0].content, TEXT);
    assert.match(state.last.body.system, /untrusted data/);
  });

  await t('replies are checked: invented evidence and untitled items are dropped, bad state and category are corrected', async () => {
    state.mode = 'ok';
    const items = data(await ai(post({ text: TEXT }), ctx('u2'))).items;
    assert.deepEqual(items, [
      { state: 'confirmed', cat: 'Feature', title: 'Online payment', evidence: 'online payment' },
      { state: 'unclear', cat: 'Feature', title: 'Cakes page', evidence: 'show our cakes' },
    ]);
  });

  await t('the key never appears in any response, including errors', async () => {
    const bodies = [];
    state.mode = 'error';
    bodies.push((await ai(post({ text: TEXT }), ctx('u3'))).body);
    state.mode = 'garbage';
    bodies.push((await ai(post({ text: TEXT }), ctx('u4'))).body);
    state.mode = 'ok';
    bodies.push((await ai(post({ text: TEXT }), ctx('u5'))).body);
    bodies.forEach(b => assert.ok(!b.includes(KEY)));
  });

  await t('provider errors, unreadable replies and timeouts return a clear message', async () => {
    state.mode = 'error';
    const e1 = await ai(post({ text: TEXT }), ctx('u3'));
    assert.equal(e1.statusCode, 502);
    assert.match(data(e1).error, /offline engine still works/);
    state.mode = 'garbage';
    assert.equal((await ai(post({ text: TEXT }), ctx('u4'))).statusCode, 502);
    state.mode = 'slow';
    const slow = await ai(post({ text: TEXT }), ctx('u6'));
    assert.equal(slow.statusCode, 502);
    assert.match(data(slow).error, /timed out/);
    state.mode = 'ok';
  });

  await t('the OpenAI-compatible path uses the chat endpoint and the bearer key', async () => {
    process.env.AI_PROVIDER = 'openai';
    state.mode = 'ok';
    const r = await ai(post({ text: TEXT }), ctx('u7'));
    assert.equal(r.statusCode, 200);
    assert.equal(state.last.url, '/chat/completions');
    assert.equal(state.last.headers.authorization, 'Bearer ' + KEY);
    process.env.AI_PROVIDER = 'anthropic';
  });

  await t('each signed-in user has a daily limit, and other users are not affected', async () => {
    state.mode = 'ok';
    for (let i = 0; i < 20; i++) assert.equal((await ai(post({ text: TEXT }), ctx('quota'))).statusCode, 200);
    assert.equal((await ai(post({ text: TEXT }), ctx('quota'))).statusCode, 429);
    assert.equal((await ai(post({ text: TEXT }), ctx('someone-else'))).statusCode, 200);
  });

  server.close();
  console.log(`\n${passed} AI proxy tests passed`);
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
