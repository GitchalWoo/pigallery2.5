import assert from 'node:assert/strict';
import test from 'node:test';
import {checkTranslationDiff} from '../check-translations.mjs';

const wrap = (units) => `<?xml version="1.0" encoding="UTF-8" ?>
<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">
  <file source-language="en" datatype="plaintext" original="ng2.template">
    <body>
${units.join('\n')}
    </body>
  </file>
</xliff>
`;

const unit = (id, source, target) => `      <trans-unit id="${id}" datatype="html">
        <source>${source}</source>
        <target>${target}</target>
      </trans-unit>`;

test('passes when existing translations stay intact, new units append, and unused units are removed', () => {
  const base = wrap([
    unit('a', 'Save', 'Zapisz'),
    unit('b', 'Cancel', 'Anuluj'),
    unit('c', 'Unused', 'Nieużywane'),
  ]);
  const current = wrap([
    unit('a', 'Save', 'Zapisz'),
    unit('b', 'Cancel', 'Anuluj'),
    unit('d', 'New label', 'New label'),
  ]);
  assert.deepEqual(checkTranslationDiff(base, current, 'pl'), []);
});

test('passes when a source changes and its target is reset to the new English source', () => {
  const base = wrap([unit('a', 'Save', 'Zapisz')]);
  const current = wrap([unit('a', 'Save changes', 'Save changes')]);
  assert.deepEqual(checkTranslationDiff(base, current, 'pl'), []);
});

test('fails when an unchanged non-English unit is overwritten with English', () => {
  const base = wrap([
    unit('a', 'Save', 'Zapisz'),
    unit('b', 'Cancel', 'Anuluj'),
  ]);
  const current = wrap([
    unit('a', 'Save', 'Save'),
    unit('b', 'Cancel', 'Anuluj'),
  ]);
  const issues = checkTranslationDiff(base, current, 'pl');
  assert.equal(issues.length, 1);
  assert.match(issues[0], /pl: unit "a".*replaced by English/);
});

test('fails when untouched units are reordered', () => {
  const base = wrap([
    unit('a', 'Save', 'Zapisz'),
    unit('b', 'Cancel', 'Anuluj'),
  ]);
  const current = wrap([
    unit('b', 'Cancel', 'Anuluj'),
    unit('a', 'Save', 'Zapisz'),
  ]);
  const issues = checkTranslationDiff(base, current, 'pl');
  assert.equal(issues.length, 1);
  assert.match(issues[0], /pl: 2 untouched trans-unit position\(s\) reordered/);
});

test('allows English targets to equal sources in messages.en.xlf while still catching reordering', () => {
  const base = wrap([
    unit('a', 'Save', 'Save'),
    unit('b', 'Cancel', 'Cancel'),
  ]);
  assert.deepEqual(checkTranslationDiff(base, base, 'en'), []);

  const reordered = wrap([
    unit('b', 'Cancel', 'Cancel'),
    unit('a', 'Save', 'Save'),
  ]);
  const issues = checkTranslationDiff(base, reordered, 'en');
  assert.equal(issues.length, 1);
  assert.match(issues[0], /en: 2 untouched trans-unit position\(s\) reordered/);
});
