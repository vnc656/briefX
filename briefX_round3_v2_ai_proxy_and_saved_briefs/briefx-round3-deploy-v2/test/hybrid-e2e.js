const assert = require('assert');
const { chromium } = require('playwright');
const { startServer } = require('./e2e-server');
const { startMockProvider } = require('./mock-provider');

const APP_PORT = 8783, PROV_PORT = 8782, KEY = 'test-key-123';
const BASE = 'http://localhost:' + APP_PORT;
const REQUEST = 'We need a website for our bakery. It should show our cakes and take online payment. Budget is ₹25,000.';

(async () => {
  process.env.AI_API_KEY = KEY;
  process.env.AI_BASE_URL = 'http://localhost:' + PROV_PORT;
  process.env.AI_PROVIDER = 'anthropic';
  const prov = await startMockProvider(PROV_PORT);
  const server = await startServer(APP_PORT);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [], outbound = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('request', r => { if (r.url().startsWith('http') && !r.url().startsWith(BASE)) outbound.push(r.url()); });
  const aiHeaders = [];
  page.on('request', r => { if (r.url().includes('/.netlify/functions/ai')) aiHeaders.push(r.headers()); });
  let passed = 0;
  const ok = async (name, fn) => { await fn(); passed++; console.log('  ok  ' + name); };
  try {
    console.log('Hybrid mode through the server proxy (browser)');
    await page.goto(BASE + '/index.html'); await page.waitForTimeout(1500);

    await ok('the browser has no key field, provider choice or model field', async () => {
      assert.equal(await page.locator('#hyKey').count(), 0);
      assert.equal(await page.locator('#hyProv').count(), 0);
      assert.equal(await page.locator('#hyModel').count(), 0);
      assert.equal(await page.locator('#hyBase').count(), 0);
    });

    await ok('hybrid mode without sign-in says it needs sign-in and still runs the offline engine', async () => {
      await page.check('#hyOn');
      await page.fill('#req', REQUEST);
      await page.click('#analyzeBtn');
      await page.waitForSelector('#analyzeBtn:not([disabled])', { timeout: 15000 });
      const ai = await page.evaluate(() => !!(S.res && S.res.ai));
      assert.equal(ai, false);
      assert.equal(aiHeaders.length, 0, 'no AI call should be made when signed out');
    });

    await ok('after signing in, the AI pass runs on the server and its items are verified', async () => {
      await page.locator('#tabs').getByText('Saved', { exact: true }).click();
      await page.fill('#clEmail', 'ana@example.com');
      await page.fill('#clPass', 'password123');
      await page.click('[data-cl="up"]');
      await page.waitForSelector('text=Account created');
      await page.click('[data-cl="in"]');
      await page.waitForSelector('text=Signed in as');
      await page.fill('#req', REQUEST);
      await page.click('#analyzeBtn');
      await page.waitForSelector('#analyzeBtn:not([disabled])', { timeout: 15000 });
      const info = await page.evaluate(() => ({ ai: !!(S.res && S.res.ai), titles: (S.res && S.res.findings || []).filter(f => f.ai).map(f => f.title) }));
      assert.equal(info.ai, true);
      // "Online payment" is already found by the offline engine, so the AI copy is correctly skipped as a duplicate.
      assert.ok(info.titles.some(t => /show our cakes/i.test(t)), 'verified AI item missing: ' + JSON.stringify(info.titles));
      assert.ok(!info.titles.some(t => /Mobile app/i.test(t)), 'an invented AI item got through the verifier');
    });

    await ok('the browser never sends the provider key, and only talks to this site', async () => {
      assert.ok(aiHeaders.length >= 1);
      aiHeaders.forEach(h => { assert.ok(!('x-api-key' in h)); assert.ok(!JSON.stringify(h).includes(KEY)); });
      assert.deepEqual(outbound.filter(u => !u.includes('/.netlify/')), [], 'unexpected outbound requests: ' + outbound.join(', '));
      const html = await page.content();
      assert.ok(!html.includes(KEY));
    });

    await ok('the page has no script errors during hybrid mode', async () => {
      assert.deepEqual(errors, []);
    });

    console.log(`\n${passed} hybrid checks passed`);
  } catch (e) {
    console.error('FAILED:', e.message);
    console.error('page errors:', errors);
    process.exitCode = 1;
  } finally {
    await browser.close(); server.close(); prov.server.close();
  }
})();
