import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isDescendant, parseParents, parseStatus } from '../src/system';

test('parseStatus', () => {
  assert.deepEqual(parseStatus(' M a b.go\0?? new.go\0D  old.go\0AM x.go\0'), [
    { path: 'a b.go', kind: 'modified' },
    { path: 'new.go', kind: 'added' },
    { path: 'old.go', kind: 'deleted' },
    { path: 'x.go', kind: 'added' },
  ]);
});

test('isDescendant', () => {
  const parents = parseParents('  10     1\n  20    10\n  30    20\n');
  assert.equal(isDescendant(30, 10, parents), true);
  assert.equal(isDescendant(10, 30, parents), false);
});
