// Runs inside a real VS Code, started by run.ts, against a fake `claude`.
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { Api } from '../../src/extension';

async function until(what: string, ok: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (await ok()) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`timed out waiting for: ${what}`);
}

export async function run(): Promise<void> {
  const ext = vscode.extensions.getExtension<Api>('kazemmdev.claude-tasks');
  assert.ok(ext, 'extension is installed');
  const api = await ext.activate();
  await vscode.commands.executeCommand('claudeTasks.sessions.focus');
  assert.deepEqual(api.sessions(), []);
  await until('the panel script', () => api.panelReady());

  // Two sessions, each in its own terminal and worktree.
  await vscode.commands.executeCommand('claudeTasks.newSession', 'First task');
  await until('the first session', () => api.sessions().length === 1);
  const first = vscode.window.activeTerminal;
  await vscode.commands.executeCommand('claudeTasks.newSession', 'second');
  await until('the second session', () => api.sessions().length === 2);
  const second = vscode.window.activeTerminal;
  assert.ok(first && second && first !== second);

  // The overview counts them.
  assert.equal((await api.overview()).states.find((s) => s.state === 'working')?.count, 2);

  // Opening a session goes to its terminal.
  const [a, b] = api.sessions();
  assert.ok(a && b);
  assert.match(a.cwd, /\.claude\/worktrees\/first-task$/);
  assert.match(b.cwd, /\.claude\/worktrees\/second$/);
  const branchOf = (id: string) => api.cards().find((c) => c.id === id)?.git?.branch;
  await until('the branch names', () => branchOf(a.sessionId) === 'feat/first-task' && branchOf(b.sessionId) === 'feat/second');
  await vscode.commands.executeCommand('claudeTasks.openSession', a);
  await until('the first terminal', () => vscode.window.activeTerminal === first);
  await vscode.commands.executeCommand('claudeTasks.openSession', b);
  await until('the second terminal', () => vscode.window.activeTerminal === second);

  // A worktree in use is not shared with another session.
  const open = vscode.window.terminals.length;
  await vscode.commands.executeCommand('claudeTasks.newSession', 'second');
  assert.equal(vscode.window.terminals.length, open);

  // Its changes open as one diff.
  writeFileSync(join(a.cwd, 'a.txt'), 'three\n');
  await until('the changes on its card', () => api.cards().find((c) => c.id === a.sessionId)?.git?.files[0]?.path === 'a.txt');
  assert.equal(api.cards().find((c) => c.id === b.sessionId)?.git?.fileCount, 0);
  await vscode.commands.executeCommand('claudeTasks.showChanges', a);
  await until('the changes tab', () =>
    vscode.window.tabGroups.all.some((g) => g.tabs.some((t) => t.label.includes('changes'))));

  // Stopping a session asks first, then discards its worktree, also from Source Control.
  const git = (await vscode.extensions.getExtension('vscode.git')!.activate()).getAPI(1);
  const roots = (): string[] => git.repositories.map((r: { rootUri: vscode.Uri }) => r.rootUri.fsPath);
  await until('the worktree in Source Control', () => roots().includes(a.cwd));
  const others = roots().filter((root) => root !== a.cwd);
  const ask = vscode.window.showWarningMessage;
  const answer = (pick?: string) => Object.assign(vscode.window, { showWarningMessage: async () => pick });
  try {
    answer(undefined);
    await vscode.commands.executeCommand('claudeTasks.stopSession', a);
    assert.equal(api.sessions().length, 2);
    answer('Stop and Discard');
    await vscode.commands.executeCommand('claudeTasks.stopSession', a);
  } finally {
    Object.assign(vscode.window, { showWarningMessage: ask });
  }
  await until('the first session to go', () => api.sessions().length === 1);
  assert.equal(existsSync(a.cwd), false);
  assert.equal(roots().includes(a.cwd), false);
  for (const root of others) assert.ok(roots().includes(root), `${root} stays open`);
  assert.equal(existsSync(b.cwd), true);

  // A closed terminal leaves the list, and its worktree stays.
  second.dispose();
  await until('the second session to go', () => api.sessions().length === 0);
  assert.equal(existsSync(b.cwd), true);
}
