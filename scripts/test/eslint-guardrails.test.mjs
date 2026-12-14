import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import {ESLint} from 'eslint';
import {root} from '../tooling.mjs';

const eslint = new ESLint({
  cwd: root,
  overrideConfigFile: path.join(root, 'eslint.config.mjs'),
});

async function lintSnippet(relPath, code) {
  const [result] = await eslint.lintText(code, {filePath: path.join(root, relPath)});
  return result.messages;
}

const hasMessage = (messages, ruleId, pattern) =>
  messages.some(m => m.ruleId === ruleId && pattern.test(m.message));

test('ESLint enforces exifr centralization outside ExifrReader.ts', async () => {
  const bad = await lintSnippet('src/backend/model/fileaccess/MetadataLoader.ts', `import * as exifr from 'exifr';\nexport const x = exifr;\n`);
  assert.ok(hasMessage(bad, '@typescript-eslint/no-restricted-imports', /ExifrReader/), `expected exifr restriction, got: ${JSON.stringify(bad)}`);

  const ok = await lintSnippet('src/backend/model/fileaccess/ExifrReader.ts', `import * as exifr from 'exifr';\nexport const x = exifr;\n`);
  assert.ok(!hasMessage(ok, '@typescript-eslint/no-restricted-imports', /ExifrReader/), `unexpected exifr error in ExifrReader.ts: ${JSON.stringify(ok)}`);
});

test('ESLint forbids attaching raw error causes in ExtensionConfigWrapper.ts', async () => {
  const bad = await lintSnippet(
    'src/backend/model/extension/ExtensionConfigWrapper.ts',
    `export function fail(e: unknown): never {\n  throw new Error('sanitized', {cause: e});\n}\n`
  );
  assert.ok(hasMessage(bad, 'no-restricted-syntax', /raw error causes/), `expected error-cause guard, got: ${JSON.stringify(bad)}`);

  const ok = await lintSnippet(
    'src/backend/model/extension/ExtensionConfigWrapper.ts',
    `export function fail(): never {\n  throw new Error('sanitized');\n}\n`
  );
  assert.ok(!hasMessage(ok, 'no-restricted-syntax', /raw error causes/), `unexpected error-cause error: ${JSON.stringify(ok)}`);
});

test('ESLint forbids bypassing ExtensionConfigWrapper in backend modules', async () => {
  const badOriginalSync = await lintSnippet(
    'src/backend/middlewares/admin/SettingsMWs.ts',
    `import {ExtensionConfigWrapper} from '../../model/extension/ExtensionConfigWrapper';\nexport const c = ExtensionConfigWrapper.originalSync();\n`
  );
  assert.ok(hasMessage(badOriginalSync, 'no-restricted-syntax', /originalSync/), `expected originalSync restriction, got: ${JSON.stringify(badOriginalSync)}`);

  const badConfigSave = await lintSnippet(
    'src/backend/middlewares/admin/SettingsMWs.ts',
    `import {Config} from '../../../common/config/private/Config';\nexport async function f(): Promise<void> {\n  await Config.save();\n}\n`
  );
  assert.ok(hasMessage(badConfigSave, 'no-restricted-syntax', /withStrictPair/), `expected Config.save restriction, got: ${JSON.stringify(badConfigSave)}`);

  const badClone = await lintSnippet(
    'src/backend/middlewares/admin/SettingsMWs.ts',
    `export function f(original: {clone(): unknown}): unknown {\n  return original.clone();\n}\n`
  );
  assert.ok(hasMessage(badClone, 'no-restricted-syntax', /clone\(\)/), `expected original.clone restriction, got: ${JSON.stringify(badClone)}`);
});

test('ESLint requires AbortSignal on outbound fetch() calls in backend code', async () => {
  const noInit = await lintSnippet(
    'src/backend/model/extension/ExtensionRepository.ts',
    `export async function f(url: string): Promise<Response> {\n  return await fetch(url);\n}\n`
  );
  assert.ok(hasMessage(noInit, 'no-restricted-syntax', /AbortSignal/), `expected fetch init guard, got: ${JSON.stringify(noInit)}`);

  const noSignal = await lintSnippet(
    'src/backend/model/extension/ExtensionRepository.ts',
    `export async function f(url: string): Promise<Response> {\n  return await fetch(url, {method: 'GET'});\n}\n`
  );
  assert.ok(hasMessage(noSignal, 'no-restricted-syntax', /signal/), `expected fetch signal guard, got: ${JSON.stringify(noSignal)}`);

  const withSignal = await lintSnippet(
    'src/backend/model/extension/ExtensionRepository.ts',
    `export async function f(url: string, signal: AbortSignal): Promise<Response> {\n  return await fetch(url, {signal});\n}\n`
  );
  assert.ok(!hasMessage(withSignal, 'no-restricted-syntax', /fetch|signal/i), `unexpected fetch error: ${JSON.stringify(withSignal)}`);
});

test('ESLint preserves shared SQLite LOWER and BearerAuth rules across specialized backend blocks', async () => {
  for (const file of [
    'src/backend/model/extension/ExtensionConfigWrapper.ts',
    'src/backend/middlewares/CSRFProtection.ts',
    'src/backend/middlewares/admin/SettingsMWs.ts',
  ]) {
    const lower = await lintSnippet(file, `export const sql = 'SELECT LOWER(name) FROM media';\n`);
    assert.ok(hasMessage(lower, 'no-restricted-syntax', /LOWER\(\)/), `${file} dropped sqlLowerSelectors: ${JSON.stringify(lower)}`);

    const bearer = await lintSnippet(file, `export function f(req: {headers: {authorization?: string}}): string | undefined {\n  return req.headers.authorization;\n}\n`);
    assert.ok(hasMessage(bearer, 'no-restricted-syntax', /BearerAuth/), `${file} dropped bearerAuthSelectors: ${JSON.stringify(bearer)}`);
  }

  const bearerLower = await lintSnippet('src/backend/middlewares/user/BearerAuth.ts', `export const sql = 'SELECT LOWER(name) FROM media';\n`);
  assert.ok(hasMessage(bearerLower, 'no-restricted-syntax', /LOWER\(\)/), `BearerAuth.ts dropped sqlLowerSelectors: ${JSON.stringify(bearerLower)}`);
});
