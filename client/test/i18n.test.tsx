import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SUITE_APP_NAMES, suiteAppName } from '../src/i18n/app-names.ts';
import { en } from '../src/i18n/en.ts';
import { fi } from '../src/i18n/fi.ts';
import { translate } from '../src/i18n/index.tsx';

describe('localization', () => {
  it('has a Finnish translation for every English message', () => {
    expect(Object.keys(fi).sort()).toEqual(Object.keys(en).sort());
    for (const [k, v] of Object.entries(fi)) expect(v, k).not.toBe('');
  });

  it('keeps the same placeholders in both languages', () => {
    const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
    for (const k of Object.keys(en) as (keyof typeof en)[]) expect(vars(fi[k]), k).toBe(vars(en[k]));
  });

  it('interpolates variables', () => {
    expect(translate('en', 'common.pageOf', { page: 2, pages: 5 })).toBe('Page 2 of 5');
    expect(translate('fi', 'common.pageOf', { page: 2, pages: 5 })).toBe('Sivu 2 / 5');
  });
});

describe('names of the apps', () => {
  const names = Object.values(SUITE_APP_NAMES);

  it("are in the language of the text, without the maker's name", () => {
    expect(fi['app.name']).toBe('Kokousmuistio');
    for (const [k, v] of Object.entries(fi)) {
      for (const n of names) expect(v, k).not.toContain(n.en);
      expect(v, k).not.toMatch(/JSP-(?!IT Solutions)/);
    }
    for (const [k, v] of Object.entries(en)) {
      // The Finnish names are ordinary words too, but none of them is an English one.
      for (const n of names) expect(v, k).not.toContain(n.fi);
      expect(v, k).not.toMatch(/JSP-(?!IT Solutions)/);
    }
  });

  it('cover every app of the suite, the same on the server', () => {
    expect(names).toHaveLength(18);
    for (const n of names) {
      expect(n.en).toMatch(/^[A-Z]/);
      expect(n.fi).toMatch(/^[A-Z]/);
      expect(n.fi).not.toBe(n.en);
    }
    const table = (file: string) => {
      const text = readFileSync(join(import.meta.dirname, file), 'utf8');
      return text.slice(text.indexOf('export const'));
    };
    expect(table('../src/i18n/app-names.ts')).toBe(table('../../server/src/services/suite-apps.ts'));
    expect(suiteAppName('timesheet', 'fi', 'JSP-Timesheet')).toBe('Tuntikirjaus');
    expect(suiteAppName('timesheet', 'en', 'JSP-Timesheet')).toBe('Timesheet');
    expect(suiteAppName('my-own-app', 'fi', 'Oma sovellus')).toBe('Oma sovellus');
    expect(suiteAppName('my-own-app', 'en')).toBe('my-own-app');
  });
});
