const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage();
    await page.clock.install({ time: new Date('2026-12-02T12:00:00+08:00') });
    await page.goto(pathToFileURL(path.resolve(__dirname, '../index.html')).href);
    const canvas = page.locator('#wh-canvas');
    const box = await canvas.boundingBox();
    const click = (x, y) => page.mouse.click(box.x + x * box.width / 560, box.y + y * box.height / 320);
    async function residentX() {
      // 直接检查画面中人物头发的高光位置。
      return canvas.evaluate(el => {
        const { data } = el.getContext('2d').getImageData(0, 0, 560, 320);
        let sum = 0, count = 0;
        for (let i = 0; i < data.length; i += 4) {
          const y = Math.floor(i / 4 / 560);
          if ((y < 190 || y > 202) && data[i] === 215 && data[i + 1] === 139 && data[i + 2] === 80) {
            sum += (i / 4) % 560;
            count++;
          }
        }
        return sum / count;
      });
    }
    await click(95, 239);
    await page.clock.runFor(5000);
    assert.match(await page.innerText('#wh-motion'), /扶手椅/);
    assert.ok(Math.abs(await residentX() - 95) < 12, '人物应在扶手椅上');
    await click(53, 223);
    await page.clock.runFor(3500);
    assert.ok(Math.abs(await residentX() - 53) < 12, '可起身并走到椅旁空地');

    const fire = page.locator('#wh-fire');
    await fire.click();
    await page.clock.runFor(5500);
    assert.equal(await fire.getAttribute('aria-pressed'), 'false');
    assert.ok(await residentX() > 130, '熄火时在右侧把手前');
    await click(96, 162);
    await page.clock.runFor(3000);
    assert.equal(await fire.getAttribute('aria-pressed'), 'true');
    const right = await residentX();
    assert.ok(right > 99 && right < 125, '从右边来时在炉口右前方引火');
    await fire.click();
    await page.clock.runFor(3000);
    await click(52, 204);
    await page.clock.runFor(2400);
    await fire.click();
    await page.clock.runFor(3000);
    assert.equal(await fire.getAttribute('aria-pressed'), 'true');
    assert.ok(await residentX() < 88, '从左边来时在炉口左前方引火');
    console.log('通过：扶手椅坐下和离座、两侧炉口引火、右侧把手熄火');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
