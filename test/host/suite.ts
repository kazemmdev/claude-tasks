// Runs inside a real VS Code, started by run.ts, against a fake `claude`.
import assert from 'node:assert/strict';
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

  // Two sessions, each in its own terminal.
  await vscode.commands.executeCommand('claudeTasks.newSession');
  await until('the first session', () => api.sessions().length === 1);
  const first = vscode.window.activeTerminal;
  await vscode.commands.executeCommand('claudeTasks.newSession');
  await until('the second session', () => api.sessions().length === 2);
  const second = vscode.window.activeTerminal;
  assert.ok(first && second && first !== second);

  // Opening a session goes to its terminal.
  const [a, b] = api.sessions();
  await vscode.commands.executeCommand('claudeTasks.openSession', a);
  await until('the first terminal', () => vscode.window.activeTerminal === first);
  await vscode.commands.executeCommand('claudeTasks.openSession', b);
  await until('the second terminal', () => vscode.window.activeTerminal === second);

  // Its changes open as one diff.
  await vscode.commands.executeCommand('claudeTasks.showChanges', a);
  await until('the changes tab', () =>
    vscode.window.tabGroups.all.some((g) => g.tabs.some((t) => t.label.includes('changes'))));

  // A closed terminal leaves the list.
  first.dispose();
  await until('the first session to go', () => api.sessions().length === 1);
  second.dispose();
  await until('the second session to go', () => api.sessions().length === 0);
}
