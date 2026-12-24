// Shared Chrome launcher for verification scripts. BASE=http://host:port to target another server.
import { chromium } from 'playwright-core';
export const BASE = process.env.BASE ?? 'http://127.0.0.1:58685';
export const OUT = process.env.OUT ?? 'docs/captures';
export async function launch(extra = [], headless = true) {
  return chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless, chromiumSandbox: true, args: ['--enable-unsafe-webgpu', '--use-angle=metal', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-features=WebRtcHideLocalIpsWithMdns', ...extra] });
}
export async function open(browser, path = '/', viewport = { width: 1440, height: 810 }, opts = {}) {
  const ctx = await browser.newContext({ viewport, ...opts }), page = await ctx.newPage(); page.errors = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') page.errors.push(m.text().slice(0, 400)); }); page.on('pageerror', (e) => page.errors.push('PAGEERROR ' + String(e.stack).slice(0, 600)));
  await page.goto(BASE + path); return page;
}
export const ready = (page, ms = 45000) => page.waitForFunction(() => window.pocketRush && ['menu', 'error'].includes(window.pocketRush.state.screen), null, { timeout: ms });
export const report = (page) => page.evaluate(() => window.pocketRush.report());
