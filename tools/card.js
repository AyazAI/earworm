// Makes card.png, the picture a shared link shows.
const { chromium } = require('playwright'), path = require('path');
(async () => { const b = await chromium.launch({ args: ['--allow-file-access-from-files'] }), p = await b.newPage({ viewport: { width: 1200, height: 630 } });
  await p.goto('file://' + path.join(__dirname, 'card.html')); await p.evaluate(() => setup()); await p.screenshot({ path: path.join(__dirname, '../card.png') }); await b.close(); })();
