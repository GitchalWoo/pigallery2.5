import {readdir} from 'node:fs/promises';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {root, runTool} from './tooling.mjs';

const {values, positionals} = parseArgs({allowPositionals: true, options: {
  languages: {type: 'string'},
}});
const [task, language] = positionals;
if (task === 'merge') {
  throw new Error(
    'merge was removed because xlf-google-translate overwrites existing translations. ' +
    'Run: npm run extract-locale && node scripts/import-upstream-translations.mjs <ref> --sync locale.source.xlf'
  );
}
if (!['extract', 'update', 'add'].includes(task)) {
  throw new Error('Choose extract, update, or add <language>.');
}
const files = await readdir(path.join(root, 'src/frontend/translate'));
const existing = files.filter(file => /^messages\.[a-z]+(?:-[a-z]+)?\.xlf$/i.test(file)).map(file => file.split('.')[1]);
let languages = values.languages ? values.languages.split(',').map(value => value.trim()) : existing;
if (task === 'add') {
  if (!language || !/^[a-z]+(?:-[a-z]+)?$/i.test(language)) throw new Error('Provide a language code, e.g. npm run add-translation -- fi');
  if (existing.includes(language)) throw new Error(`Translation already exists: ${language}`);
  languages = [language];
}
await runTool('@angular/cli/bin/ng.js', ['extract-i18n', '--out-file=locale.source.xlf', '--format=xlf']);
if (task !== 'extract') {
  const args = [
    '--source-lang=en', '--source-file=./locale.source.xlf', '--destination-filename=messages',
    '--destination-folder=./src/frontend/translate', `--destination-languages=${JSON.stringify(languages)}`,
  ];
  await runTool('xlf-google-translate/dist/cli.js', args);
}
