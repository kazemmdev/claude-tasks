import assert from 'node:assert/strict';
import { test } from 'node:test';
import { branchName, cardOf, cardsOf, inside, labelOf, overviewOf, parseAgents, short, stateOf, worktreeName, type Session } from '../src/model';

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
  assert.equal(inside('/a', '/a'), true);
  assert.equal(inside('/a', '/a/b'), false);
  assert.equal(inside('/a/..b', '/a'), true);
  if (process.platform === 'win32') {
    assert.equal(inside('C:\\a\\b', 'c:\\a'), true);
    assert.equal(inside('D:\\a', 'C:\\a'), false);
  }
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

test('overview adds up periods, days and models', () => {
  const now = new Date(2026, 0, 31, 12).getTime();
  const at = (day: number, hour: number, model: string, output: number) =>
    ({ time: new Date(2026, 0, day, hour).getTime(), model, tokens: { ...none, output, cacheRead: 5000 } });
  const o = overviewOf(
    [session({ status: 'busy' }), session({ status: 'waiting' }), session({ status: 'busy' })],
    [at(31, 0, 'a', 100), at(30, 23, 'claude-b', 400), at(25, 0, 'a', 200), at(24, 23, 'a', 50), at(2, 0, 'claude-b', 10), at(1, 23, 'b', 999)],
    now,
  );
  assert.deepEqual(o.states.map((s) => [s.text, s.count]), [['needs you', 1], ['working', 2]]);
  assert.deepEqual(o.periods.map((p) => [p.name, p.total]), [['Today', '100'], ['7 days', '700'], ['30 days', '760']]);
  assert.deepEqual(o.days.map((d) => d.total), ['200', '0', '0', '0', '0', '400', '100']);
  assert.deepEqual(o.days.map((d) => d.percent), [50, 0, 0, 0, 0, 100, 25]);
  assert.deepEqual(o.models.map((m) => [m.name, m.total]), [['b', '410'], ['a', '350']]);
  assert.deepEqual(overviewOf([], [], now).models, []);
});
