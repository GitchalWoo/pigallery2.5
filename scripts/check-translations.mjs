#!/usr/bin/env node
/**
 * Guards src/frontend/translate/messages.*.xlf against accidental regressions
 * (e.g. tools that overwrite existing non-English translations with English or
 * reorder untouched <trans-unit> blocks).
 *
 * Usage:
 *   node scripts/check-translations.mjs [--base <git-ref>] [--require-base]
 */
import {execFileSync} from 'node:child_process';
import {readdirSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {parseUnits, sameSource} from './import-upstream-translations.mjs';
import {root} from './tooling.mjs';

const TRANSLATE_DIR = 'src/frontend/translate';
const LOCALE_FILE = /^messages\.([a-z]+(?:-[a-z]+)?)\.xlf$/i;

/**
 * Compares a single locale's current .xlf against its base .xlf.
 * Returns a list of human-readable violation strings (empty when clean).
 */
export function checkTranslationDiff(baseXlf, currentXlf, locale) {
  const baseUnits = parseUnits(baseXlf);
  const currentUnits = parseUnits(currentXlf);
  const issues = [];

  if (locale !== 'en') {
    for (const [id, baseUnit] of baseUnits) {
      const currentUnit = currentUnits.get(id);
      if (!currentUnit) {
        continue;
      }
      if (
        baseUnit.source !== null &&
        currentUnit.source !== null &&
        sameSource(baseUnit.source, currentUnit.source) &&
        baseUnit.target !== null &&
        baseUnit.target !== baseUnit.source &&
        (currentUnit.target === null || currentUnit.target === currentUnit.source)
      ) {
        issues.push(`${locale}: unit "${id}" had its non-English translation replaced by English while its <source> did not change`);
      }
    }
  }

  const baseOrder = [...baseUnits.keys()].filter(id => currentUnits.has(id));
  const currentOrder = [...currentUnits.keys()].filter(id => baseUnits.has(id));
  let movedCount = 0;
  let firstMoved = null;
  for (let i = 0; i < baseOrder.length; i++) {
    if (baseOrder[i] !== currentOrder[i]) {
      movedCount++;
      if (!firstMoved) {
        firstMoved = {expected: baseOrder[i], actual: currentOrder[i]};
      }
    }
  }
  if (movedCount > 0) {
    issues.push(
      `${locale}: ${movedCount} untouched trans-unit position(s) reordered ` +
      `(first mismatch: expected "${firstMoved.expected}", found "${firstMoved.actual}")`
    );
  }

  return issues;
}

function git(args, cwd = root) {
  return execFileSync('git', args, {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']});
}

function resolveBaseRef(requestedBase, cwd = root) {
  try {
    return git(['merge-base', requestedBase, 'HEAD'], cwd).trim();
  } catch {
    try {
      return git(['rev-parse', '--verify', `${requestedBase}^{commit}`], cwd).trim();
    } catch {
      return null;
    }
  }
}

export function checkWorkspaceTranslations({
  baseRef = process.env.GITHUB_BASE_REF ? `origin/${process.env.GITHUB_BASE_REF}` : 'origin/master',
  requireBase = false,
  cwd = root,
} = {}) {
  const resolved = resolveBaseRef(baseRef, cwd);
  if (!resolved) {
    if (requireBase) {
      throw new Error(`Could not resolve base ref "${baseRef}" for translation check.`);
    }
    return {skipped: true, baseRef, issues: []};
  }

  const translatePath = path.join(cwd, TRANSLATE_DIR);
  const files = readdirSync(translatePath)
    .filter(file => LOCALE_FILE.test(file))
    .sort();

  const issues = [];
  for (const file of files) {
    const locale = file.match(LOCALE_FILE)[1];
    const relPath = `${TRANSLATE_DIR}/${file}`;
    let baseXlf;
    try {
      baseXlf = git(['show', `${resolved}:${relPath}`], cwd);
    } catch {
      // Newly added locale file has no base version to regress from.
      continue;
    }
    const currentXlf = readFileSync(path.join(translatePath, file), 'utf8');
    issues.push(...checkTranslationDiff(baseXlf, currentXlf, locale));
  }
  return {skipped: false, baseRef: resolved, issues};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const {values} = parseArgs({
    options: {
      base: {type: 'string'},
      'require-base': {type: 'boolean', default: false},
    },
  });
  const result = checkWorkspaceTranslations({
    ...(values.base ? {baseRef: values.base} : {}),
    requireBase: values['require-base'],
  });
  if (result.skipped) {
    console.warn(`check-translations: base ref "${result.baseRef}" not found; skipping diff check.`);
    process.exit(0);
  }
  if (result.issues.length > 0) {
    console.error(`Translation regression check failed against ${result.baseRef} (${result.issues.length} issue(s)):`);
    for (const issue of result.issues) {
      console.error(`  - ${issue}`);
    }
    process.exit(1);
  }
  console.log(`check-translations passed against ${result.baseRef}`);
}
