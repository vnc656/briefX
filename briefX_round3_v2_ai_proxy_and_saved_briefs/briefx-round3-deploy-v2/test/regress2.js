const { chromium } = require('playwright');
const { startServer } = require('./e2e-server');
(async () => {
  const server = await startServer(8774);
  const b = await chromium.launch(); const p = await b.newPage();
  await p.goto('http://localhost:8774/index.html'); await p.waitForTimeout(1500);
  await p.locator('#tabs').getByText('Self-tests', { exact: true }).click();
  await p.click('[data-act="runTests"]'); await p.waitForTimeout(5000);
  const txt = await p.locator('#view').innerText();
  const lines = txt.split('\n').filter(l => /pass|fail|tests? (passed|checks)|\/\s*\d+/i.test(l)).slice(0, 8);
  console.log(lines.join('\n'));
  await b.close(); server.close();
})();
