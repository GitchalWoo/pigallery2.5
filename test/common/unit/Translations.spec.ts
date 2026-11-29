import {expect} from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';

// A translation must use the placeholders of its English source (<x id=…/> tags and ICU
// variables): Angular builds the page from the target, so a lost {{count}} or <code> tag
// is missing from that language. Guards the imports of upstream translations (Fork-Packs U2).
describe('Translations', () => {
  const dir = path.join(__dirname, '../../../src/frontend/translate');
  const locales = fs.readdirSync(dir).filter((f) => /^messages\.[a-z-]+\.xlf$/i.test(f));

  const placeholders = (text: string): string[] => [
    ...[...text.matchAll(/<x\b[^>]*\bid="([^"]+)"/g)].map((m) => 'x:' + m[1]),
    ...[...text.matchAll(/\{(VAR_[A-Z_]+)\s*,/g)].map((m) => 'icu:' + m[1]),
  ].sort();

  const ids = (locale: string): string[] =>
    [...fs.readFileSync(path.join(dir, locale), 'utf8').matchAll(/<trans-unit\b[^>]*\bid="([^"]+)"/g)]
      .map((m) => m[1]).sort();

  it('finds the translation files', () => {
    expect(locales.length).to.be.greaterThan(10);
  });

  // A message missing from one file shows in English in that language only; add it to every
  // file with scripts/import-upstream-translations.mjs --sync (Fork-Packs U2).
  it('has the messages of messages.en.xlf in every file', () => {
    const en = ids('messages.en.xlf');
    for (const locale of locales) {
      expect(ids(locale), locale).to.deep.equal(en);
    }
  });

  for (const locale of locales) {
    it(`${locale} keeps the placeholders of every source`, () => {
      const xlf = fs.readFileSync(path.join(dir, locale), 'utf8');
      const wrong: string[] = [];
      for (const m of xlf.matchAll(/<trans-unit\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/trans-unit>/g)) {
        const source = m[2].match(/<source>([\s\S]*?)<\/source>/);
        const target = m[2].match(/<target\b[^>]*>([\s\S]*?)<\/target>/);
        if (source && target &&
          placeholders(source[1]).join() !== placeholders(target[1]).join()) {
          wrong.push(m[1]);
        }
      }
      expect(wrong).to.deep.equal([]);
    });
  }
});
