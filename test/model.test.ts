import assert from 'node:assert/strict';
import { test } from 'node:test';
import { branchName, cardOf, cardsOf, inside, labelOf, parseAgents, short, stateOf, worktreeName, type Session } from '../src/model';

const session = (s: Partial<Session>): Session => ({ sessionId: 'abcdef123456', cwd: '/p', kind: 'interactive', startedAt: 1, ...s });
const tokens = { input: 1000, cacheWrite: 2000, cacheRead: 900_000, output: 7000 };
const none = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };

test('states', () => {
  assert.equal(stateOf(session({ status: 'busy' })), 'working');
  assert.equal(stateOf(session({ status: 'waiting' })), 'needsYou');
  assert.equal(stateOf(session({ status: 'idle' })), 'ready');
  assert.equal(stateOf(session({ kind: 'background', state: 'blocked' })), 'needsYou');
  assert.equal(stateOf(session({ kind: 'background', state: 'failed' })), 'failed');
  assert.equal(stateOf(session({ status: 'something new' })), 'ready');
});

test('label is the issue on an issue branch, else the name', () => {
  const usage = { main: none, subagents: none, context: 0 };
  assert.equal(labelOf(session({ name: 'x', usage: { ...usage, branch: 'feat/12-add-billing' } })), '#12 add-billing');
  assert.equal(labelOf(session({ name: 'Fix login', usage: { ...usage, branch: 'main' } })), 'Fix login');
  assert.equal(labelOf(session({ name: 'x', usage: { ...usage, branch: 'worktree-add-billing' } })), 'add-billing');
  assert.equal(labelOf(session({ name: 'x', usage: { ...usage, branch: 'worktree-12-add-billing' } })), '#12 add-billing');
  const cwd = '/p/.claude/worktrees/fix-login';
  assert.equal(labelOf(session({ name: 'x', cwd, usage: { ...usage, branch: 'fix/login' } })), 'login');
  assert.equal(labelOf(session({ name: 'x', cwd, usage: { ...usage, branch: 'feat/other' } })), 'x');
  assert.equal(labelOf(session({})), 'abcdef12');
});

test('card numbers leave cached tokens out of the total', () => {
  const s = session({ status: 'waiting', waitingFor: 'input needed', usage: { main: tokens, subagents: tokens, context: 50_000 } });
  const card = cardOf(s, 0);
  assert.equal(card.stateText, 'needs you: input needed');
  assert.deepEqual(card.context, { text: '50k', percent: undefined });
  assert.equal(card.tokens?.total, '20k');
  assert.deepEqual(cardOf(s, 200_000).context, { text: '25%', percent: 25 });
  assert.equal(cardOf(session({}), 0).tokens, undefined);
});

test('card adds up the changes and lists at most 200 files', () => {
  const files = Array.from({ length: 250 }, (_, i) => ({ path: `f${i}`, kind: 'modified' as const, added: 2, removed: 1 }));
  const git = cardOf(session({ git: { branch: 'x', ahead: 1, behind: 0, files, commits: [], github: 'https://github.com/o/r/tree/x' } }), 0).git;
  assert.deepEqual([git?.files.length, git?.fileCount, git?.added, git?.removed, git?.onGithub], [200, 250, 500, 250, true]);
});

test('sessions that need you come first', () => {
  const list = cardsOf([session({ sessionId: 'a' }), session({ sessionId: 'b', status: 'busy' }), session({ sessionId: 'c', status: 'waiting' })], 0);
  assert.deepEqual(list.map((c) => c.id), ['c', 'a', 'b']);
});

test('parseAgents sorts by start and drops what it cannot use', () => {
  const list = parseAgents('[{"sessionId":"b","cwd":"/","startedAt":2},{"sessionId":"a","cwd":"/","startedAt":1},{"x":1},null]');
  assert.deepEqual(list.map((s) => s.sessionId), ['a', 'b']);
  assert.throws(() => parseAgents('{}'));
});

test('short and inside', () => {
  assert.deepEqual([999, 1500, 999_600, 4_250_000].map(short), ['999', '2k', '1.0M', '4.3M']);
  assert.equal(inside('/a/b', '/a'), true);
  assert.equal(inside('/ab', '/a'), false);
});

test('branchName', () => {
  const branch = (text: string) => branchName(worktreeName(text));
  assert.equal(branch('Add billing'), 'feat/add-billing');
  assert.equal(branch('#12 Add billing'), 'feat/12-add-billing');
  assert.equal(branch('fix stop session'), 'fix/stop-session');
  assert.equal(branch('docs: README'), 'docs/readme');
  assert.equal(branch('feat/add-billing'), 'feat/add-billing');
  assert.equal(branch('fixture cleanup'), 'feat/fixture-cleanup');
  assert.equal(branch('fix'), 'feat/fix');
});

test('worktreeName is safe to send to a terminal', () => {
  assert.equal(worktreeName(' #12 Add billing! '), '12-add-billing');
  assert.equal(worktreeName('x; rm -rf ~'), 'x-rm-rf');
  assert.equal(worktreeName('--help'), 'help');
  assert.equal(worktreeName('!?'), '');
  assert.equal(worktreeName('a'.repeat(49) + ' b'), 'a'.repeat(49));
});
