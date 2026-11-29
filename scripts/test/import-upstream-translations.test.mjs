import assert from 'node:assert/strict';
import test from 'node:test';
import {importTranslations, placeholders, sameSource} from '../import-upstream-translations.mjs';

const unit = (id, source, target, targetTag = '<target>') =>
  `      <trans-unit id="${id}" datatype="html">\n        <source>${source}</source>\n` +
  `        <context-group purpose="location"/>\n        ${targetTag}${target}</target>\n      </trans-unit>\n`;
const file = (...units) => `<xliff version="1.2">\n  <file>\n    <body>\n${units.join('')}    </body>\n  </file>\n</xliff>\n`;
const X = (id, equiv = '{{n}}') => `<x id="${id}" equiv-text="${equiv}"/>`;

test('copies an upstream translation only where the fork still shows English', () => {
  const fork = file(
    unit('1', 'Host', 'Host'),
    unit('2', 'Port', 'Portik', '<target state="translated">'),
    unit('3', 'Fork only', 'Fork only'),
    unit('4', 'Reworded', 'Reworded'),
    unit('5', 'Still English', 'Still English'),
    unit('6', 'Save', 'Save', '<target state="new">'),
  );
  const upstream = file(
    unit('1', 'Host', 'Serwer'),
    unit('2', 'Port', 'Port upstream'),
    unit('4', 'Reworded upstream', 'Inaczej'),
    unit('5', 'Still English', 'Still English'),
    unit('6', 'Save', 'Zapisz'),
  );
  const {text, counts} = importTranslations(fork, upstream);
  assert.deepEqual(counts, {copied: 2, kept: 1, english: 1, changed: 1, forkOnly: 1, badPlaceholders: 0});
  assert.equal(text, file(
    unit('1', 'Host', 'Serwer'),
    unit('2', 'Port', 'Portik', '<target state="translated">'),
    unit('3', 'Fork only', 'Fork only'),
    unit('4', 'Reworded', 'Reworded'),
    unit('5', 'Still English', 'Still English'),
    unit('6', 'Save', 'Zapisz', '<target state="new">'),
  ));
  assert.equal(importTranslations(text, upstream).counts.copied, 0);
});

test('refuses a translation whose placeholders differ from the source', () => {
  const source = `Found ${X('INTERPOLATION')} photos`;
  const fork = file(unit('1', source, source));
  const lost = importTranslations(fork, file(unit('1', source, 'Znaleziono zdjęcia')));
  assert.equal(lost.counts.badPlaceholders, 1);
  assert.equal(lost.text, fork);
  const kept = importTranslations(fork, file(unit('1', source, `Znaleziono ${X('INTERPOLATION')} zdjęć`)));
  assert.equal(kept.counts.copied, 1);
});

test('compares sources by words and placeholders, not their layout', () => {
  const code = X('START_TAG_CODE', '&lt;code>');
  const close = X('CLOSE_TAG_CODE', '&lt;/code>');
  // the fork's file kept some sources with every <code> tag moved to the end
  assert.ok(sameSource(`\n  Run docker ps -a now.\n  ${code}\n  ${close}\n`,
    `Run ${X('START_TAG_CODE', '&lt;code&gt;')}docker ps -a${X('CLOSE_TAG_CODE', '&lt;/code&gt;')} now.`));
  assert.ok(sameSource(`${X('INTERPOLATION', '{{count}}')} pairs`, `${X('INTERPOLATION', '{{count()}}')} pairs`));
  assert.ok(!sameSource('Run docker ps now.', 'Run docker ps -a now.'));
  assert.ok(!sameSource(`${X('INTERPOLATION')} pairs`, `${X('INTERPOLATION_1')} pairs`));
});

test('lists x placeholders and ICU variables', () => {
  assert.deepEqual(placeholders(`{VAR_PLURAL, plural, =1 {one} other {${X('INTERPOLATION')}}}`),
    ['icu:VAR_PLURAL', 'x:INTERPOLATION']);
  assert.deepEqual(placeholders('plain'), []);
});
