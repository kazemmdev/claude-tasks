// The Sessions view: one row per session.
import * as vscode from 'vscode';
import { contextText, describe, describeState, folderOf, freshTokens, labelOf, stateOf, type Session, type State, type Tokens } from './model';

const icons: Record<State, vscode.ThemeIcon> = {
  working: new vscode.ThemeIcon('loading~spin', new vscode.ThemeColor('charts.blue')),
  needsYou: new vscode.ThemeIcon('bell-dot', new vscode.ThemeColor('charts.yellow')),
  ready: new vscode.ThemeIcon('circle-outline'),
  done: new vscode.ThemeIcon('pass', new vscode.ThemeColor('charts.green')),
  failed: new vscode.ThemeIcon('error', new vscode.ThemeColor('charts.red')),
  stopped: new vscode.ThemeIcon('circle-slash'),
};

export class SessionsView implements vscode.TreeDataProvider<Session> {
  sessions: Session[] = [];
  private changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private shown = '';

  constructor(private readonly contextWindow: () => number) {}

  set(sessions: Session[]): void {
    this.sessions = sessions;
    // Redraw only on a real change: a redraw closes an open tooltip.
    const now = JSON.stringify([sessions, this.contextWindow()]);
    if (now === this.shown) return;
    this.shown = now;
    this.changed.fire();
  }

  getChildren(parent?: Session): Session[] {
    return parent ? [] : this.sessions;
  }

  getTreeItem(s: Session): vscode.TreeItem {
    const item = new vscode.TreeItem(labelOf(s));
    item.id = s.sessionId;
    item.description = describe(s, this.contextWindow());
    item.iconPath = icons[stateOf(s)];
    item.tooltip = this.tooltip(s);
    item.command = { command: 'claudeTasks.openSession', title: 'Open Terminal', arguments: [s] };
    return item;
  }

  private tooltip(s: Session): vscode.MarkdownString {
    const md = new vscode.MarkdownString();
    const n = (v: number) => v.toLocaleString('en-US');
    const row = (name: string, t: Tokens) =>
      `| ${name} | ${n(t.input + t.cacheWrite)} | ${n(t.output)} | ${n(t.cacheRead)} |\n`;
    md.appendText(`${s.name || labelOf(s)}\n`);
    md.appendText(`${describeState(s)}${s.kind === 'background' ? ' (background)' : ''}\n`);
    md.appendText(`${folderOf(s)}${s.usage?.branch ? ` (${s.usage.branch})` : ''}\n`);
    if (s.usage) {
      const u = s.usage;
      md.appendText(`${u.model ?? ''} · context ${n(u.context)}`);
      if (this.contextWindow() > 0) md.appendText(` (${contextText(u.context, this.contextWindow())})`);
      md.appendMarkdown('\n\n| Tokens | New input | Output | Cached input |\n|:--|--:|--:|--:|\n');
      md.appendMarkdown(row('Session', u.main) + row('Subagents', u.subagents));
      md.appendMarkdown(`\n${n(freshTokens(u.main) + freshTokens(u.subagents))} without cached input, as in the list.`);
    }
    return md;
  }
}
