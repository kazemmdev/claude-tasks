import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { canIsolate, changes, isDescendant, parseParents, parseStatus, worktreePath, wouldOverwrite } from '../src/system';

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

test('worktrees keep their changes apart', async () => {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), 'ct-')));
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { stdio: 'pipe' });
  try {
    assert.equal(await canIsolate(repo), false);
    git('init', '-q');
    assert.equal(await canIsolate(repo), false);
    writeFileSync(join(repo, 'a.txt'), 'one');
    git('add', '.');
    git('commit', '-qm', 'base');
    assert.equal(await canIsolate(repo), true);

    const [a, b] = [worktreePath(repo, 'a'), worktreePath(repo, 'b')];
    git('worktree', 'add', '-q', '-b', 'worktree-a', a);
    git('worktree', 'add', '-q', '-b', 'worktree-b', b);
    writeFileSync(join(a, 'a.txt'), 'two');
    assert.deepEqual((await changes(a)).files, [{ path: 'a.txt', kind: 'modified' }]);
    assert.deepEqual((await changes(b)).files, []);
    assert.deepEqual((await changes(repo)).files, []);

    assert.equal(await wouldOverwrite(repo, 'b'), false);
    git('worktree', 'remove', b);
    assert.equal(await wouldOverwrite(repo, 'b'), true);
    assert.equal(await wouldOverwrite(repo, 'c'), false);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});
