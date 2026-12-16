import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describe, inside, labelOf, parseAgents, short, stateOf, worktreeName, type Session } from '../src/model';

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
  assert.equal(labelOf(session({})), 'abcdef12');
});

test('description leaves cached tokens out of the total', () => {
  const s = session({ status: 'waiting', waitingFor: 'input needed', usage: { main: tokens, subagents: tokens, context: 50_000 } });
  assert.equal(describe(s, 0), 'needs you: input needed · ctx 50k · 20k tokens');
  assert.equal(describe(s, 200_000), 'needs you: input needed · ctx 25% · 20k tokens');
  assert.equal(describe(session({ status: 'busy' }), 0), 'working');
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

test('worktreeName is safe to send to a terminal', () => {
  assert.equal(worktreeName(' #12 Add billing! '), '12-add-billing');
  assert.equal(worktreeName('x; rm -rf ~'), 'x-rm-rf');
  assert.equal(worktreeName('--help'), 'help');
  assert.equal(worktreeName('!?'), '');
  assert.equal(worktreeName('a'.repeat(49) + ' b'), 'a'.repeat(49));
});
