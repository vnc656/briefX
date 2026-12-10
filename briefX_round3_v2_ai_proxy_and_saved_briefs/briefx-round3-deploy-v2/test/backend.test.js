const assert = require('assert');
const { setStoreForTests } = require('../lib/store');
const { createMemStore } = require('./memstore');
const briefs = require('../netlify/functions/briefs').handler;
const share = require('../netlify/functions/share').handler;

const ctx = sub => (sub ? { clientContext: { user: { sub } } } : {});
const ev = (method, body, q) => ({ httpMethod: method, body: body ? JSON.stringify(body) : null, queryStringParameters: q || {} });
const data = r => JSON.parse(r.body);

let passed = 0;
async function t(name, fn) { await fn(); passed++; console.log('  ok  ' + name); }

(async () => {
  const store = createMemStore();
  setStoreForTests(store);
  console.log('Backend tests');

  await t('brief endpoints refuse anonymous requests', async () => {
    const r = await briefs(ev('GET'), ctx(null));
    assert.equal(r.statusCode, 401);
  });

  let briefId;
  await t('signed-in user can save and list a brief', async () => {
    const r = await briefs(ev('PUT', { name: 'Bakery site', text: 'Build a bakery website', markdown: '# Bakery' }), ctx('user-a'));
    assert.equal(r.statusCode, 200);
    briefId = data(r).brief.id;
    const list = data(await briefs(ev('GET'), ctx('user-a')));
    assert.equal(list.briefs.length, 1);
    assert.equal(list.briefs[0].name, 'Bakery site');
  });

  await t('one user cannot see another user\'s briefs or open them by id', async () => {
    const list = data(await briefs(ev('GET'), ctx('user-b')));
    assert.equal(list.briefs.length, 0);
    const replies = data(await briefs(ev('GET', null, { replies: briefId }), ctx('user-b')));
    assert.deepEqual(replies.replies, []);
  });

  let token;
  await t('owner creates a read-only link and the public page shows the brief without owner details', async () => {
    token = data(await briefs(ev('POST', null, { share: briefId }), ctx('user-a'))).token;
    assert.match(token, /^[a-f0-9]{32}$/);
    const pub = await share(ev('GET', null, { t: token }));
    assert.equal(pub.statusCode, 200);
    const body = data(pub);
    assert.equal(body.name, 'Bakery site');
    assert.equal(body.markdown, '# Bakery');
    assert.ok(!('owner' in body) && !('sub' in body));
  });

  await t('client can post a reply; the owner sees it; the reply is trimmed and labelled', async () => {
    const r = await share(ev('POST', { name: '  ', text: '  Yes, please go ahead.  ' }, { t: token }));
    assert.equal(r.statusCode, 200);
    const replies = data(await briefs(ev('GET', null, { replies: briefId }), ctx('user-a'))).replies;
    assert.equal(replies.length, 1);
    assert.equal(replies[0].text, 'Yes, please go ahead.');
    assert.equal(replies[0].name, 'Client');
  });

  await t('empty replies are refused and long replies are cut to the limit', async () => {
    assert.equal((await share(ev('POST', { text: '   ' }, { t: token }))).statusCode, 400);
    await share(ev('POST', { text: 'x'.repeat(5000) }, { t: token }));
    const replies = data(await briefs(ev('GET', null, { replies: briefId }), ctx('user-a'))).replies;
    assert.equal(replies[replies.length - 1].text.length, 1000);
  });

  await t('the client cannot change the brief through the link', async () => {
    const r = await share(ev('PUT', { markdown: 'hacked' }, { t: token }));
    assert.equal(r.statusCode, 405);
    assert.equal(data(await share(ev('GET', null, { t: token }))).markdown, '# Bakery');
  });

  await t('saving a newer version updates what the link shows', async () => {
    await briefs(ev('PUT', { id: briefId, name: 'Bakery site v2', text: 'x', markdown: '# Bakery v2' }), ctx('user-a'));
    const body = data(await share(ev('GET', null, { t: token })));
    assert.equal(body.markdown, '# Bakery v2');
    assert.equal(body.name, 'Bakery site v2');
  });

  await t('bad or unknown tokens are refused', async () => {
    assert.equal((await share(ev('GET', null, { t: 'not-a-token' }))).statusCode, 404);
    assert.equal((await share(ev('GET', null, { t: 'a'.repeat(32) }))).statusCode, 404);
  });

  await t('revoking a link stops the public page and replies', async () => {
    const r = await briefs(ev('DELETE', null, { share: briefId }), ctx('user-a'));
    assert.equal(r.statusCode, 200);
    assert.equal((await share(ev('GET', null, { t: token }))).statusCode, 404);
    assert.equal((await share(ev('POST', { text: 'hi' }, { t: token }))).statusCode, 404);
  });

  await t('deleting a brief removes its link and replies', async () => {
    const tok = data(await briefs(ev('POST', null, { share: briefId }), ctx('user-a'))).token;
    await share(ev('POST', { text: 'still there?' }, { t: tok }));
    await briefs(ev('DELETE', null, { id: briefId }), ctx('user-a'));
    assert.equal((await share(ev('GET', null, { t: tok }))).statusCode, 404);
    const leftover = [...store._map.keys()].filter(k => k.startsWith('r/') || k.startsWith('s/'));
    assert.deepEqual(leftover, []);
  });

  await t('the saved-brief limit is enforced', async () => {
    for (let i = 0; i < 100; i++) {
      const r = await briefs(ev('PUT', { name: 'n' + i, text: 't', markdown: 'm' }), ctx('user-c'));
      assert.equal(r.statusCode, 200);
    }
    const over = await briefs(ev('PUT', { name: 'extra', text: 't', markdown: 'm' }), ctx('user-c'));
    assert.equal(over.statusCode, 409);
  });

  await t('oversized and malformed bodies are refused', async () => {
    const big = await briefs({ httpMethod: 'PUT', body: 'x'.repeat(260000), queryStringParameters: {} }, ctx('user-d'));
    assert.equal(big.statusCode, 400);
    const bad = await briefs({ httpMethod: 'PUT', body: '{not json', queryStringParameters: {} }, ctx('user-d'));
    assert.equal(bad.statusCode, 400);
  });

  await t('reply limit per link is enforced', async () => {
    const tok = data(await briefs(ev('POST', null, { share: (data(await briefs(ev('PUT', { name: 'L', text: 't', markdown: 'm' }), ctx('user-e')))).brief.id }), ctx('user-e'))).token;
    for (let i = 0; i < 100; i++) assert.equal((await share(ev('POST', { text: 'r' + i }, { t: tok }))).statusCode, 200);
    assert.equal((await share(ev('POST', { text: 'one more' }, { t: tok }))).statusCode, 429);
  });

  console.log(`\n${passed} backend tests passed`);
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
