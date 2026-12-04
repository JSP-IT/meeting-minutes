// Captures README screenshots from a running instance with sample data.
//   npm run seed && npm start   (or any URL with the sample data loaded)
//   node scripts/screenshots.mjs http://localhost:3000
// Uses an installed Chrome or Edge through playwright-core (set BROWSER_CHANNEL=chrome|msedge).
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://localhost:3000';
const out = new URL('../docs/screenshots/', import.meta.url);
mkdirSync(out, { recursive: true });
// --lang sets the language of native date and time inputs, which ignore the context locale in some browsers.
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge', args: ['--lang=en-GB'] });

async function session({ email, password, theme = 'light', width = 1440, height = 900, mobile = false, locale = 'en-GB' }) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: mobile ? 2 : 1,
    isMobile: mobile,
    hasTouch: mobile,
    colorScheme: theme,
    locale,
  });
  const page = await context.newPage();
  await page.goto(base);
  await page.evaluate((t) => {
    localStorage.setItem('mm.theme', t);
    localStorage.setItem('mm.locale', 'en');
  }, theme);
  await page.reload();
  await page.getByLabel(/Email|Sähköposti/).fill(email);
  await page.getByLabel(/^(Password|Salasana)$/).fill(password);
  await page.getByRole('button', { name: /Sign in|Kirjaudu sisään/ }).click();
  await page.waitForSelector('#sidebar nav', { state: 'attached' });
  return { context, page };
}

async function shot(page, name, path) {
  await page.goto(base + path);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(250);
  await page.screenshot({ path: new URL(`${name}.png`, out).pathname.replace(/^\/([A-Za-z]:)/, '$1') });
  console.log(`saved ${name}.png`);
}

// Sign-in page
{
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light', locale: 'en-GB' });
  const page = await context.newPage();
  await page.goto(base);
  await page.evaluate(() => localStorage.setItem('mm.locale', 'en'));
  await page.reload();
  await shot(page, 'sign-in', '/');
  await context.close();
}

// English, light theme (editor account)
{
  const { context, page } = await session({ email: 'editor@example.com', password: 'editor-demo-2026' });
  await shot(page, 'dashboard', '/');
  await shot(page, 'meetings', '/meetings');
  const firstHeld = await page.evaluate(async () => {
    const r = await fetch('/api/meetings?q=Steering');
    return (await r.json()).items[0].id;
  });
  await shot(page, 'meeting-agenda', `/meetings/${firstHeld}?tab=agenda`);
  await shot(page, 'meeting-decisions', `/meetings/${firstHeld}?tab=decisions`);
  await shot(page, 'meeting-actions', `/meetings/${firstHeld}?tab=actions`);
  await shot(page, 'action-items', '/actions');
  await shot(page, 'new-meeting', '/meetings/new');
  await context.close();
}

// Finnish, dark theme (admin account)
{
  const { context, page } = await session({ email: 'admin@example.com', password: 'admin-demo-2026', theme: 'dark', locale: 'fi-FI' });
  await shot(page, 'dashboard-dark-fi', '/');
  await shot(page, 'templates-dark-fi', '/templates');
  await context.close();
}

// Mobile
{
  const { context, page } = await session({ email: 'editor@example.com', password: 'editor-demo-2026', width: 390, height: 844, mobile: true });
  await shot(page, 'mobile-dashboard', '/');
  await shot(page, 'mobile-actions', '/actions');
  await context.close();
}

await browser.close();
