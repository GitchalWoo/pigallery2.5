import assert from 'node:assert/strict';
import test from 'node:test';
import {listSpecs, shardSpecs} from '../cypress-shard.mjs';

test('cypress shards cover every spec once and balance by size', () => {
  const specs = [
    {file: 'a.cy.ts', size: 10},
    {file: 'b.cy.ts', size: 6},
    {file: 'c.cy.ts', size: 5},
    {file: 'd.cy.ts', size: 4},
    {file: 'e.cy.ts', size: 1}
  ];
  assert.deepEqual(shardSpecs(specs, 1, 2), ['a.cy.ts', 'd.cy.ts']);
  assert.deepEqual(shardSpecs(specs, 2, 2), ['b.cy.ts', 'c.cy.ts', 'e.cy.ts']);
  assert.deepEqual(shardSpecs(specs, 1, 1), specs.map(s => s.file));
  assert.throws(() => shardSpecs(specs, 3, 2), /invalid shard 3\/2/);
  assert.throws(() => shardSpecs(specs, Number('x'), 2), /invalid shard/);
});

test('the real Cypress specs split into two non-empty shards', () => {
  const specs = listSpecs();
  const shards = [shardSpecs(specs, 1, 2), shardSpecs(specs, 2, 2)];
  assert.ok(shards.every(shard => shard.length > 0));
  assert.deepEqual([...shards[0], ...shards[1]].sort(), specs.map(s => s.file).sort());
});
