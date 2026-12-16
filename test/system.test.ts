import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import {
  canIsolate, changes, findClaude, githubUrl, isDescendant, parseBranch, parseNumstat, parseParents, parseStatus, processParents, readGit, removeWorktree, renameBranch, sessionWorktree,
  takenBranch, terminalCommand, waitForExit, worktreePath,
} from '../src/system';

test('parseStatus', () => {
  assert.deepEqual(parseStatus(' M a b.go\0?? new.go\0D  old.go\0AM x.go\0'), [
    { path: 'a b.go', kind: 'modified' },
    { path: 'new.go', kind: 'added' },
    { path: 'old.go', kind: 'deleted' },
    { path: 'x.go', kind: 'added' },
  ]);
});

test('parseBranch', () => {
  assert.deepEqual(parseBranch('## feat/x...origin/feat/x [ahead 1, behind 12]'), { branch: 'feat/x', upstream: 'origin/feat/x', ahead: 1, behind: 12 });
  assert.deepEqual(parseBranch('## v1.2'), { branch: 'v1.2', upstream: undefined, ahead: 0, behind: 0 });
  assert.equal(parseBranch('## x...origin/x [gone]').upstream, undefined);
  assert.equal(parseBranch('## No commits yet on main').branch, 'main');
  assert.equal(parseBranch('## HEAD (no branch)').branch, undefined);
});

test('parseNumstat', () => {
  assert.deepEqual([...parseNumstat('3\t1\ta b.go\0-\t-\tx.png\0')], [
    ['a b.go', { added: 3, removed: 1 }],
    ['x.png', { added: 0, removed: 0 }],
  ]);
});

test('githubUrl', () => {
  const url = 'https://github.com/o/r.js/tree/feat/a%23b';
  for (const remote of ['git@github.com:o/r.js.git\n', 'https://github.com/o/r.js', 'https://user:token@github.com/o/r.js.git', 'ssh://git@github.com/o/r.js.git']) {
    assert.equal(githubUrl(remote, 'feat/a#b'), url);
  }
  assert.equal(githubUrl('https://gitlab.com/o/r.git', 'x'), undefined);
  assert.equal(githubUrl('https://evil.example/github.com/o/r', 'x'), undefined);
});

test('isDescendant', () => {
  const parents = parseParents('  10     1\n  20    10\n  30    20\n');
  assert.equal(isDescendant(30, 10, parents), true);
  assert.equal(isDescendant(10, 30, parents), false);
});

test('processParents', async () => {
  assert.equal(isDescendant(process.pid, process.ppid, await processParents()), true);
});

test('findClaude', { skip: process.platform !== 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'ct-'));
  try {
    const env = { PATH: `C:\\nowhere;${dir}`, USERPROFILE: 'C:\\nowhere' };
    assert.equal(findClaude('claude', env), 'claude');
    const exe = join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
    mkdirSync(dirname(exe), { recursive: true });
    for (const file of [exe, join(dir, 'claude.cmd')]) writeFileSync(file, '');
    assert.equal(findClaude('claude', env), exe);
    assert.equal(findClaude(join(dir, 'claude.cmd'), {}), exe);
    assert.equal(findClaude(exe, {}), exe);
    writeFileSync(join(dir, 'claude.exe'), ''); // the native installer
    assert.equal(findClaude('claude', env), join(dir, 'claude.exe'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('terminalCommand', () => {
  assert.equal(terminalCommand('claude', 'win32'), 'claude');
  assert.equal(terminalCommand('C:\\a\\claude.exe', 'win32'), 'C:\\a\\claude.exe');
  assert.equal(terminalCommand("C:\\it's me\\claude.exe", 'win32'), "& 'C:\\it''s me\\claude.exe'");
  assert.equal(terminalCommand('/opt/claude', 'linux'), '/opt/claude');
  assert.equal(terminalCommand("/it's me/claude", 'linux'), "'/it'\\''s me/claude'");
});

test('worktrees keep their changes apart', async () => {
  const repo = realpathSync.native(mkdtempSync(join(tmpdir(), 'ct-')));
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
    git('branch', '-M', 'main');
    git('worktree', 'add', '-q', '-b', 'worktree-a', a);
    git('worktree', 'add', '-q', '-b', 'worktree-b', b);
    writeFileSync(join(a, 'a.txt'), 'two');
    assert.deepEqual((await changes(a)).files, [{ path: 'a.txt', kind: 'modified' }]);
    assert.deepEqual((await changes(b)).files, []);
    assert.deepEqual((await changes(repo)).files, []);

    // What the card shows: lines, untracked files and the branch's own commits.
    git('-C', a, 'commit', '-qam', 'second');
    writeFileSync(join(a, 'a.txt'), 'two\nthree\n');
    writeFileSync(join(a, 'new.txt'), '1\n2');
    assert.deepEqual(await readGit(a).then((g) => ({ ...g, commits: g?.commits.map((c) => c.subject) })), {
      branch: 'worktree-a', upstream: undefined, ahead: 0, behind: 0, github: undefined, commits: ['second'],
      files: [{ path: 'a.txt', kind: 'modified', added: 2, removed: 1 }, { path: 'new.txt', kind: 'added', added: 2, removed: 0 }],
    });
    assert.equal(await readGit(tmpdir()), undefined);

    // A new worktree's branch gets a proper name. A leftover one blocks the name only if it holds work.
    await renameBranch(repo, 'b');
    const current = () => git('-C', b, 'branch', '--show-current').toString().trim();
    assert.equal(current(), 'feat/b');
    assert.equal((await sessionWorktree(b))?.branch, 'feat/b');
    assert.equal(await takenBranch(repo, 'b'), undefined); // reopens
    assert.equal(await takenBranch(repo, 'feat-b'), 'feat/b'); // checked out in b
    git('worktree', 'remove', b);
    assert.equal(await takenBranch(repo, 'b'), undefined); // empty
    git('worktree', 'add', '-q', '-b', 'worktree-b', b);
    await renameBranch(repo, 'b');
    assert.equal(current(), 'feat/b');
    git('-C', b, 'commit', '-q', '--allow-empty', '-m', 'work');
    git('worktree', 'remove', b);
    assert.equal(await takenBranch(repo, 'b'), 'feat/b');
    git('worktree', 'add', '-q', '-b', 'worktree-b', b);
    await assert.rejects(renameBranch(repo, 'b'), /in use/);
    assert.equal(current(), 'worktree-b');
    assert.equal(await takenBranch(repo, 'c'), undefined);

    // Discarding a session removes its worktree, locked or not, and its branch. Nothing else.
    const own = await sessionWorktree(a);
    assert.deepEqual(own, { checkout: repo, path: a, branch: 'worktree-a', files: 2, commits: 1 });
    assert.equal(await sessionWorktree(repo), undefined);
    assert.equal(await sessionWorktree(tmpdir()), undefined);
    git('worktree', 'lock', a);
    writeFileSync(join(repo, 'mine.txt'), 'mine');
    await removeWorktree(own!);
    assert.equal(existsSync(a), false);
    assert.equal(git('branch', '--list', 'worktree-a').toString(), '');
    assert.equal(existsSync(join(repo, 'mine.txt')), true);

    // A branch the session did not get with its worktree outlives it.
    const c = worktreePath(repo, 'c');
    git('worktree', 'add', '-q', '-b', 'feat/other', c);
    const other = await sessionWorktree(c);
    assert.deepEqual(other, { checkout: repo, path: c, branch: undefined, files: 0, commits: 0 });
    await removeWorktree(other!);
    assert.equal(existsSync(c), false);
    assert.match(git('branch', '--list', 'feat/other').toString(), /feat\/other/);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('waitForExit', async () => {
  assert.equal(await waitForExit(process.pid, 0), false);
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 200)']);
  assert.equal(await waitForExit(child.pid!), true);
});
