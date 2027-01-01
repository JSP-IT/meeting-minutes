// Captures README screenshots from running instances with the sample data.
// The English set goes to docs/screenshots/, the Finnish set to docs/screenshots/fi/ with the same file names. The
// Finnish dark-theme images of the README (dashboard-dark-fi.png, templates-dark-fi.png) come from the Finnish run.
// Each language needs its own instance with that language's sample data:
//   npm run seed && npm start                      English sample data (http://localhost:3000)
//   npm run seed -- --lang fi                      Finnish sample data, in a second instance with its own
//                                                  DATABASE_PATH and PORT (for example 3001)
//   node scripts/screenshots.mjs http://localhost:3000 http://localhost:3001   both sets
//   node scripts/screenshots.mjs http://localhost:3000                         English set only
//   node scripts/screenshots.mjs --lang fi http://localhost:3001               Finnish set only
// Uses an installed Chrome or Edge through playwright-core (set BROWSER_CHANNEL=chrome|msedge).
// The project and the customer of a meeting come from other Business Suite apps, which the instances here do not have.
// For those two pictures the browser gets invented answers in place of theirs (fakeReferences); the instance's own data
// does not change, and everything else in the pictures is the app itself.
// SCREENSHOT_NOW=2026-12-04T12:00 pins the browser's clock, to retake a set for the date the servers' sample data
// was loaded and served for.
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const args = process.argv.slice(2);
const langFlag = args.indexOf('--lang');
const only = langFlag >= 0 ? args.splice(langFlag, 2)[1] : null;
if (only && only !== 'en' && only !== 'fi') throw new Error('--lang must be "en" or "fi"');
const sets = only
  ? [{ lang: only, base: args[0] ?? 'http://localhost:3000' }]
  : [
      { lang: 'en', base: args[0] ?? 'http://localhost:3000' },
      ...(args[1] ? [{ lang: 'fi', base: args[1] }] : []),
    ];

// Texts the script looks for in the sample data, per language of the sample data.
const TEXT = {
  en: { steering: 'Steering' },
  fi: { steering: 'Ohjausryhmä' },
};

// Invented projects and customer, in the form that this app's server gives them (ReferenceOptions in client/src/api/types.ts).
const REFERENCES = {
  en: {
    projects: [
      ['P-2026-003', 'Cleaning contract of Kauppakeskus Pohjola'],
      ['P-2026-004', 'Window cleaning in June'],
      ['P-2026-005', 'New cleaning plan for the food court'],
    ],
    appName: 'Project Management',
  },
  fi: {
    projects: [
      ['P-2026-003', 'Kauppakeskus Pohjolan siivoussopimus'],
      ['P-2026-004', 'Kesäkuun ikkunanpesu'],
      ['P-2026-005', 'Ravintola-alueen uusi siivoussuunnitelma'],
    ],
    appName: 'Projektinhallinta',
  },
};
const CUSTOMER = 'Kauppakeskus Pohjola';

/** Answers for the other apps: turns the two features on and gives the meeting `id` a project and a customer. */
async function fakeReferences(page, lang, id) {
  const { projects, appName } = REFERENCES[lang];
  const items = projects.map(([code, name], i) => ({
    id: `project:${i + 3}`,
    name,
    detail: `${code} · ${CUSTOMER}`,
    businessId: '',
    url: `https://projects.example.com/projects/${i + 3}`,
  }));
  const project = { app: 'project-management', id: items[0].id, name: items[0].name, url: items[0].url };
  const customer = { app: 'customer-management', id: 'customer:1', name: CUSTOMER, url: 'https://customers.example.com/customers/1' };
  const add = (fields) => async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), ...fields } });
  };
  await page.route('**/api/auth/status', add({ suiteProjects: true, suiteCustomers: true }));
  await page.route(`**/api/meetings/${id}`, add({ project, customer }));
  await page.route(`**/api/meetings/${id}/project/options?*`, (route) =>
    route.fulfill({ json: { signIn: false, sources: [{ app: 'project-management', name: appName, state: 'ok', items }] } }),
  );
}

for (const { lang, base } of sets) await takeSet(lang, base);

async function takeSet(lang, base) {
  const text = TEXT[lang];
  const root = new URL('../docs/screenshots/', import.meta.url);
  const out = lang === 'en' ? root : new URL(`${lang}/`, root);
  mkdirSync(out, { recursive: true });
  const browserLocale = lang === 'fi' ? 'fi-FI' : 'en-GB';
  // --lang sets the language of native date and time inputs, which ignore the context locale in some browsers. On Linux
  // Chrome takes it from LANGUAGE instead.
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL ?? 'msedge',
    args: [`--lang=${browserLocale}`],
    env: { ...process.env, LANGUAGE: browserLocale.replace('-', '_') },
  });
  const newContext = async (options) => {
    const context = await browser.newContext(options);
    if (process.env.SCREENSHOT_NOW) await context.clock.setFixedTime(new Date(process.env.SCREENSHOT_NOW));
    return context;
  };

  // The interface language after signing in is the account's own; the sample accounts of each language have theirs.
  async function session({ email, password, theme = 'light', width = 1440, height = 900, mobile = false }) {
    const context = await newContext({
      viewport: { width, height },
      deviceScaleFactor: mobile ? 2 : 1,
      isMobile: mobile,
      hasTouch: mobile,
      colorScheme: theme,
      locale: browserLocale,
    });
    const page = await context.newPage();
    await page.goto(base);
    await page.evaluate(([t, l]) => {
      localStorage.setItem('mm.theme', t);
      localStorage.setItem('mm.locale', l);
    }, [theme, lang]);
    await page.reload();
    await page.getByLabel(/Email|Sähköposti/).fill(email);
    await page.getByLabel(/^(Password|Salasana)$/).fill(password);
    await page.getByRole('button', { name: /Sign in|Kirjaudu sisään/ }).click();
    await page.waitForSelector('#sidebar nav', { state: 'attached' });
    return { context, page };
  }

  async function shot(page, name, path, dir = out) {
    await page.goto(base + path);
    await page.waitForLoadState('networkidle');
    await save(page, name, dir);
  }

  async function save(page, name, dir = out) {
    await page.waitForTimeout(250);
    await page.screenshot({ path: new URL(`${name}.png`, dir).pathname.replace(/^\/([A-Za-z]:)/, '$1') });
    console.log(`saved ${dir === root ? '' : `${lang}/`}${name}.png`);
  }

  // Sign-in page
  {
    const context = await newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light', locale: browserLocale });
    const page = await context.newPage();
    await page.goto(base);
    await page.evaluate((l) => localStorage.setItem('mm.locale', l), lang);
    await page.reload();
    await shot(page, 'sign-in', '/');
    await context.close();
  }

  // Light theme (editor account)
  {
    const { context, page } = await session({ email: 'editor@example.com', password: 'editor-demo-2026' });
    await shot(page, 'dashboard', '/');
    await shot(page, 'meetings', '/meetings');
    const firstHeld = await page.evaluate(async (q) => {
      const r = await fetch(`/api/meetings?q=${encodeURIComponent(q)}`);
      return (await r.json()).items[0].id;
    }, text.steering);
    await shot(page, 'meeting-agenda', `/meetings/${firstHeld}?tab=agenda`);
    await shot(page, 'meeting-decisions', `/meetings/${firstHeld}?tab=decisions`);
    await shot(page, 'meeting-actions', `/meetings/${firstHeld}?tab=actions`);
    await shot(page, 'action-items', '/actions');
    await shot(page, 'new-meeting', '/meetings/new');

    await fakeReferences(page, lang, firstHeld);
    await page.goto(`${base}/meetings/${firstHeld}?tab=details`);
    const choose = page.getByRole('button', { name: /^(Change|Vaihda)\s*: (Project|Projekti)$/ });
    await choose.waitFor();
    await page.waitForLoadState('networkidle');
    // The project and the customer are below the details: scroll past the meeting's title, so that no row of the form is cut at the top.
    await page.getByLabel(/^(Date|Päivämäärä)$/).evaluate((el) => globalThis.scrollTo(0, globalThis.scrollY + el.getBoundingClientRect().top - 48));
    await save(page, 'meeting-references');
    await choose.click();
    await page.locator('.reference-results').waitFor();
    await save(page, 'choose-project');
    await context.close();
  }

  // Finnish, dark theme (admin account), shown in the README
  if (lang === 'fi') {
    const { context, page } = await session({ email: 'admin@example.com', password: 'admin-demo-2026', theme: 'dark' });
    await shot(page, 'dashboard-dark-fi', '/', root);
    await shot(page, 'templates-dark-fi', '/templates', root);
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
}
