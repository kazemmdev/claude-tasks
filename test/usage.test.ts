import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { History, UsageStore } from '../src/usage';

const line = (id: string, output: number, extra = {}) =>
  JSON.stringify({
    type: 'assistant', cwd: '/p', gitBranch: 'main',
    message: { id, model: 'm', usage: { input_tokens: 1, cache_creation_input_tokens: 10, cache_read_input_tokens: 100, output_tokens: output } },
    ...extra,
  }) + '\n';

test('counts a response once, follows appends, adds subagents', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'claude-tasks-'));
  t.after(() => rmSync(root, { recursive: true }));
  const dir = join(root, '-p');
  const log = join(dir, 's1.jsonl');
  mkdirSync(join(dir, 's1', 'subagents'), { recursive: true });
  writeFileSync(log, line('a', 5) + line('a', 5) + 'not json\n' + line('b', 7));
  writeFileSync(join(dir, 's1', 'subagents', 'agent-1.jsonl'), line('c', 20));

  const store = new UsageStore(root);
  let u = await store.read('s1');
  assert.deepEqual(u?.main, { input: 2, cacheWrite: 20, cacheRead: 200, output: 12 });
  assert.equal(u?.subagents.output, 20);
  assert.equal(u?.context, 118);

  // A line that arrives in two halves, cut inside a character, is read once complete.
  const next = Buffer.from(line('d', 3, { cwd: '/p/é', gitBranch: 'feat/12-x' }));
  const cut = next.indexOf(0xc3) + 1;
  appendFileSync(log, next.subarray(0, cut));
  u = await store.read('s1');
  assert.equal(u?.main.output, 12);
  appendFileSync(log, next.subarray(cut));
  u = await store.read('s1');
  assert.deepEqual([u?.main.output, u?.cwd, u?.branch], [15, '/p/é', 'feat/12-x']);

  // Rewritten shorter: start over.
  writeFileSync(log, line('z', 1));
  u = await store.read('s1');
  assert.equal(u?.main.output, 1);
  assert.equal(await store.read('unknown'), undefined);
});

test('history counts a response once across logs, subagents included, and follows appends', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'claude-tasks-'));
  t.after(() => rmSync(root, { recursive: true }));
  const at = (timestamp: string) => ({ timestamp });
  const since = Date.parse('2026-01-10T00:00:00Z');
  mkdirSync(join(root, '-p', 's1', 'subagents'), { recursive: true });
  mkdirSync(join(root, '-q'));
  const log = join(root, '-p', 's1.jsonl');
  writeFileSync(log, line('old', 1, at('2026-01-09T10:00:00Z')) + line('a', 5, at('2026-01-10T10:00:00Z')));
  writeFileSync(join(root, '-q', 's2.jsonl'), line('a', 5, at('2026-01-10T10:00:00Z')) + line('b', 7, at('2026-01-11T10:00:00Z')));
  writeFileSync(join(root, '-p', 's1', 'subagents', 'agent-1.jsonl'), line('c', 20, at('2026-01-11T10:00:00Z')));

  const history = new History(root);
  const outputs = async () => (await history.read(since)).map((r) => r.tokens.output).sort((a, b) => a - b);
  assert.deepEqual(await outputs(), [5, 7, 20]);
  appendFileSync(log, line('d', 30, at('2026-01-12T10:00:00Z')));
  assert.deepEqual(await outputs(), [5, 7, 20, 30]);
  assert.deepEqual(await new History(join(root, 'missing')).read(since), []);
});
