const assert = require('assert');
const { chromium } = require('playwright');
const { startServer } = require('./e2e-server');

const PORT = 8771;
const BASE = 'http://localhost:' + PORT;
const REQUEST = 'We need a website for our bakery. It should show our cakes and take online payment. Budget is ₹25,000 and we need it in 2 weeks.';

(async () => {
  const server = await startServer(PORT);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  let passed = 0;
  const ok = async (name, fn) => { await fn(); passed++; console.log('  ok  ' + name); };
  const waitIdle = () => page.waitForSelector('#analyzeBtn:not([disabled])', { timeout: 15000 });
  const toastText = () => page.locator('#toast').innerText().catch(() => '');
  try {
    console.log('End-to-end: saved briefs, login and client links');
    await page.goto(BASE + '/index.html');
    await page.waitForTimeout(1500);

    await ok('the Saved tab shows the cloud panel', async () => {
      await page.locator('#tabs').getByText('Saved', { exact: true }).click();
      await page.waitForSelector('#clBox');
      assert.match(await page.locator('#clBox').innerText(), /Not signed in/);
    });

    await ok('a new account can be created, then signed in', async () => {
      await page.fill('#clEmail', 'ana@example.com');
      await page.fill('#clPass', 'password123');
      await page.click('[data-cl="up"]');
      await page.waitForSelector('text=Account created');
      await page.click('[data-cl="in"]');
      await page.waitForSelector('text=Signed in as');
      assert.match(await page.locator('#clBox').innerText(), /Signed in as ana@example.com/);
    });

    await ok('a request is analysed and saved to the cloud', async () => {
      await page.fill('#req', REQUEST);
      await page.click('#analyzeBtn');
      await waitIdle();
      await page.locator('#tabs').getByText('Saved', { exact: true }).click();
      await page.click('[data-cl="save"]');
      await page.waitForSelector('text=Saved to cloud.');
      await page.waitForSelector('#clBox table');
      assert.match(await page.locator('#clBox table').innerText(), /bakery/i);
    });

    let shareUrl;
    await ok('a read-only client link is created and copied', async () => {
      await page.click('[data-cl="share"]');
      await page.waitForSelector('[data-cl="copy"]');
      shareUrl = await page.getAttribute('[data-cl="copy"]', 'data-link');
      assert.match(shareUrl, /share\.html\?t=[a-f0-9]{32}$/);
    });

    await ok('the client opens the link, reads the brief and replies', async () => {
      const client = await browser.newPage();
      const clientErrors = [];
      client.on('pageerror', e => clientErrors.push(String(e)));
      await client.goto(shareUrl);
      await client.waitForSelector('#f:not([hidden])');
      assert.match(await client.locator('#brief').innerText(), /bakery/i);
      assert.doesNotMatch(await client.content(), /ana@example\.com/);
      await client.fill('#name', 'Ravi');
      await client.fill('#text', 'Yes, go ahead with the menu.');
      await client.click('#send');
      await client.waitForSelector('text=Yes, go ahead with the menu.');
      assert.deepEqual(clientErrors, []);
      await client.close();
    });

    await ok('the owner sees the reply', async () => {
      await page.click('[data-cl="replies"]');
      await page.waitForSelector('text=Yes, go ahead with the menu.');
    });

    await ok('a request with an email address is not saved to the cloud', async () => {
      const before = await page.locator('#clBox table tr').count();
      await page.fill('#req', 'Contact ravi@example.com about the website. Budget is ₹5,000.');
      await page.click('#analyzeBtn');
      await waitIdle();
      await page.locator('#tabs').getByText('Saved', { exact: true }).click();
      await page.click('[data-cl="save"]');
      await page.waitForTimeout(400);
      assert.match(await toastText(), /Mask sensitive values first/);
      assert.equal(await page.locator('#clBox table tr').count(), before);
    });

    await ok('turning the link off stops the client page', async () => {
      await page.click('[data-cl="revoke"]');
      await page.waitForSelector('text=Client link turned off.');
      const client = await browser.newPage();
      await client.goto(shareUrl);
      await client.waitForSelector('text=Link not available');
      await client.close();
    });

    await ok('signing out returns to the sign-in form, with no page errors', async () => {
      await page.click('[data-cl="out"]');
      await page.waitForSelector('text=Not signed in');
      assert.deepEqual(errors, []);
    });

    console.log(`\n${passed} end-to-end checks passed`);
  } catch (e) {
    console.error('FAILED:', e.message);
    console.error('page errors so far:', errors);
    process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
})();
