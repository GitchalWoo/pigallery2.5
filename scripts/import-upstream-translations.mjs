#!/usr/bin/env node
/**
 * Copies upstream bpatrik/pigallery2 translations into the fork's .xlf files (Fork-Packs U2).
 *
 * A translation is copied only into a trans-unit whose ID and English source (see sameSource)
 * are the same in both files and whose fork target is still the English source. Fork translations and
 * fork-only units are never touched, and a copied target must use the same placeholders
 * (<x id=…/>, ICU variables) as its source. The files are edited as text, so their layout
 * and order stay as they are.
 *
 * With --sync <extracted.xlf> (from `npm run extract-locale`, written to locale.source.xlf)
 * it also brings every file, English included, in line with the messages of the code: a
 * message missing from a file is added at the end with the upstream translation as above, or
 * else the English source; a trans-unit the code no longer has is removed.
 *
 * Usage:
 *   node scripts/import-upstream-translations.mjs <git ref> [--sync locale.source.xlf]
 *     [--locales pl,de] [--dry-run]
 */
import {execFileSync} from 'node:child_process';
import {readdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';

const TRANSLATE_DIR = 'src/frontend/translate';
const UNIT = /<trans-unit\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/trans-unit>/g;

/**
 * Reads every trans-unit: its ID, source and target, where the target text sits, and its whole
 * text from the start of its line to the end of its line (raw, rawStart, rawEnd).
 */
export function parseUnits(xlf) {
  const units = new Map();
  for (const m of xlf.matchAll(UNIT)) {
    const rawStart = xlf.lastIndexOf('\n', m.index) + 1;
    const end = m.index + m[0].length;
    const rawEnd = xlf[end] === '\n' ? end + 1 : end;
    const body = m[2];
    const bodyStart = m.index + m[0].indexOf(body);
    const source = body.match(/<source>([\s\S]*?)<\/source>/);
    const target = body.match(/(<target\b[^>]*>)([\s\S]*?)<\/target>/);
    units.set(m[1], {
      source: source ? source[1] : null,
      target: target ? target[2] : null,
      targetStart: target ? bodyStart + target.index + target[1].length : -1,
      targetEnd: target ? bodyStart + target.index + target[1].length + target[2].length : -1,
      raw: xlf.slice(rawStart, rawEnd),
      rawStart,
      rawEnd,
    });
  }
  return units;
}

/** The placeholders of a message, sorted: <x id="…"> tags and ICU variables such as VAR_PLURAL. */
export function placeholders(text) {
  return [
    ...[...text.matchAll(/<x\b[^>]*\bid="([^"]+)"/g)].map(m => 'x:' + m[1]),
    ...[...text.matchAll(/\{(VAR_[A-Z_]+)\s*,/g)].map(m => 'icu:' + m[1]),
  ].sort();
}

const samePlaceholders = (a, b) => {
  const pa = placeholders(a);
  const pb = placeholders(b);
  return pa.length === pb.length && pa.every((p, i) => p === pb[i]);
};

const words = (text) => text.replace(/<x\b[\s\S]*?\/>/g, '').replace(/\s+/g, ' ').trim();

/**
 * Whether two English sources are the same message: the same words and placeholders.
 * Whitespace, where a placeholder sits and its equiv-text hint (`{{count}}` or `{{count()}}`)
 * are ignored; the fork's file kept some sources with all <code> tags moved to the end.
 */
export function sameSource(a, b) {
  return words(a) === words(b) && samePlaceholders(a, b);
}

/** Why an upstream unit's translation cannot be used for a source, or null if it can. */
function refusal(up, source) {
  if (!up) {
    return 'forkOnly';
  }
  if (up.source === null || !sameSource(up.source, source)) {
    return 'changed';
  }
  if (up.target === null || up.target === up.source) {
    return 'english';
  }
  return samePlaceholders(up.target, source) ? null : 'badPlaceholders';
}

/**
 * Returns the fork's file with the upstream targets copied in, and counts:
 * copied, kept (already translated), english (still English upstream too), changed (the
 * English source differs), forkOnly (no such ID upstream) and badPlaceholders (refused).
 */
export function importTranslations(forkXlf, upstreamXlf) {
  const fork = parseUnits(forkXlf);
  const upstream = parseUnits(upstreamXlf);
  const counts = {copied: 0, kept: 0, english: 0, changed: 0, forkOnly: 0, badPlaceholders: 0};
  const edits = [];
  for (const [id, unit] of fork) {
    const up = upstream.get(id);
    if (unit.source === null || unit.target === null) {
      continue;
    }
    const why = unit.target !== unit.source ? 'kept' : refusal(up, unit.source);
    if (why) {
      counts[why]++;
    } else {
      counts.copied++;
      edits.push({start: unit.targetStart, end: unit.targetEnd, text: up.target});
    }
  }
  let text = forkXlf;
  for (const e of edits.sort((a, b) => b.start - a.start)) {
    text = text.slice(0, e.start) + e.text + text.slice(e.end);
  }
  return {text, counts};
}

/**
 * Brings a translation file in line with the extracted messages of the code: removes the
 * trans-units the code no longer has and adds the missing ones before </body>, each with the
 * upstream translation when it can be used (see importTranslations), else the English source.
 * Counts: added, translated (of the added) and removed.
 */
export function syncUnits(forkXlf, extractedXlf, upstreamXlf) {
  const fork = parseUnits(forkXlf);
  const extracted = parseUnits(extractedXlf);
  const upstream = parseUnits(upstreamXlf);
  const removed = [...fork.entries()].filter(([id]) => !extracted.has(id)).map(([, u]) => u);
  const counts = {added: 0, translated: 0, removed: removed.length};
  let text = forkXlf;
  for (const u of removed.sort((a, b) => b.rawStart - a.rawStart)) {
    text = text.slice(0, u.rawStart) + text.slice(u.rawEnd);
  }
  let added = '';
  for (const [id, unit] of extracted) {
    if (fork.has(id) || unit.source === null) {
      continue;
    }
    const up = upstream.get(id);
    const translated = refusal(up, unit.source) === null;
    const target = translated ? up.target : unit.source;
    counts.added++;
    counts.translated += translated ? 1 : 0;
    const raw = unit.raw.endsWith('\n') ? unit.raw : unit.raw + '\n';
    added += raw.replace(/\n([ \t]*)<\/trans-unit>\n$/, (_m, indent) =>
      `\n${indent}  <target>${target}</target>\n${indent}</trans-unit>\n`);
  }
  const at = text.lastIndexOf('\n', text.lastIndexOf('</body>')) + 1;
  return {text: text.slice(0, at) + added + text.slice(at), counts};
}

function main() {
  const {values, positionals} = parseArgs({allowPositionals: true, options: {
    locales: {type: 'string'},
    sync: {type: 'string'},
    'dry-run': {type: 'boolean', default: false},
  }});
  const [ref] = positionals;
  if (!ref) {
    throw new Error('Give the upstream git ref, e.g. node scripts/import-upstream-translations.mjs e5e9f4cf');
  }
  const locales = values.locales ? values.locales.split(',').map(l => l.trim()) :
    readdirSync(TRANSLATE_DIR).map(f => f.match(/^messages\.([a-z]+(?:-[a-z]+)?)\.xlf$/i)?.[1])
      .filter(l => l && (values.sync || l !== 'en'));
  const extracted = values.sync ? readFileSync(values.sync, 'utf8') : null;
  for (const locale of locales) {
    const file = path.join(TRANSLATE_DIR, `messages.${locale}.xlf`);
    let upstreamXlf;
    try {
      upstreamXlf = execFileSync('git', ['show', `${ref}:${file}`], {encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe']});
    } catch {
      console.log(`${locale}: no such file in ${ref}, skipped`);
      continue;
    }
    const before = readFileSync(file, 'utf8');
    const imported = importTranslations(before, upstreamXlf);
    const synced = extracted ? syncUnits(imported.text, extracted, upstreamXlf) : null;
    const text = synced ? synced.text : imported.text;
    if (!values['dry-run'] && text !== before) {
      writeFileSync(file, text);
    }
    const counts = {...imported.counts, ...synced?.counts};
    console.log(`${locale}: ` + Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', '));
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
