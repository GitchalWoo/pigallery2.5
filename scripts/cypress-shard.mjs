// `node scripts/cypress-shard.mjs <shard> <total>` prints the Cypress specs of one CI shard,
// comma-separated, for `cypress run --spec`. Every spec lands in exactly one shard, so a new spec
// runs without a workflow change. Shards are balanced by file size, a rough proxy for duration.
import {readdirSync, statSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {root} from './tooling.mjs';

const specDir = 'test/cypress/e2e';

export function shardSpecs(specs, shard, total) {
  if (!Number.isInteger(shard) || !Number.isInteger(total) || shard < 1 || shard > total) {
    throw new Error(`invalid shard ${shard}/${total}`);
  }
  const bins = Array.from({length: total}, () => ({size: 0, specs: []}));
  const bySize = [...specs].sort((a, b) => b.size - a.size || a.file.localeCompare(b.file));
  for (const spec of bySize) {
    const lightest = bins.reduce((min, bin) => (bin.size < min.size ? bin : min));
    lightest.size += spec.size;
    lightest.specs.push(spec.file);
  }
  return bins[shard - 1].specs.sort();
}

export function listSpecs(dir = path.join(root, specDir)) {
  return readdirSync(dir)
    .filter(name => name.endsWith('.cy.ts'))
    .map(name => ({file: `${specDir}/${name}`, size: statSync(path.join(dir, name)).size}));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(shardSpecs(listSpecs(), Number(process.argv[2]), Number(process.argv[3])).join(','));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
