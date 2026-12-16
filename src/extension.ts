import { existsSync } from 'node:fs';
import * as vscode from 'vscode';
import { branchName, cardsOf, describeState, folderOf, inside, labelOf, overviewOf, overviewStart, stateOf, worktreeName, type AgentEntry, type Card, type Git, type Overview, type Session, type State } from './model';
import { SessionsView, type Action } from './panel';
import {
  canIsolate, changes, isDescendant, listAgents, mainCheckout, processParents, readGit, removeWorktree, renameBranch,
  sessionWorktree, stopBackground, takenBranch, terminalCommand, waitForExit, worktreePath, type Worktree,
} from './system';
import { History, UsageStore } from './usage';

const setting = <T>(key: string): T => vscode.workspace.getConfiguration('claudeTasks').get<T>(key)!;

/** For the tests in test/host. */
export interface Api {
  refresh(): Promise<void>;
  sessions(): Session[];
  cards(): Card[];
  overview(): Promise<Overview>;
  /** The panel's own script has started. */
  panelReady(): boolean;
}

export function activate(context: vscode.ExtensionContext): Api {
  const view = new SessionsView(context.extensionUri, onAction, () => void refreshGit());
  let sessions: Session[] = [];
  const gits = new Map<string, Git | undefined>(); // folder -> its changes
  let gitRunning = false;
  let gitTime = 0;
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left);
  status.command = 'claudeTasks.sessions.focus';
  const usage = new UsageStore();
  const history = new History();
  let everyone: AgentEntry[] = []; // the sessions of all projects
  const lastState = new Map<string, State>();
  const roots = new Map<string, string>(); // workspace folder -> main checkout
  const unnamed = new Map<string, { cwd: string; name: string }>(); // new worktrees whose branch needs its name
  let showAll = context.workspaceState.get('showAll', false);
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> | undefined;
  let disposed = false;

  async function projectRoots(): Promise<string[]> {
    const folders = (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === 'file');
    for (const f of folders) {
      if (!roots.has(f.uri.fsPath)) roots.set(f.uri.fsPath, await mainCheckout(f.uri.fsPath));
    }
    return folders.flatMap((f) => [f.uri.fsPath, roots.get(f.uri.fsPath)!]);
  }

  async function read(): Promise<void> {
    let found: Session[];
    try {
      found = await listAgents(setting('claudePath'));
    } catch (err) {
      // EINVAL: a .cmd file on Windows, which only a shell can run.
      const missing = ['ENOENT', 'EINVAL'].includes((err as NodeJS.ErrnoException).code ?? '');
      view.update({
        message: missing
          ? 'Claude Code was not found. Install it, or set "claudeTasks.claudePath" to the full path of ' +
            (process.platform === 'win32' ? 'claude.exe.' : 'claude.')
          : `Could not read the sessions: ${(err as Error).message}`,
      });
      return;
    }
    everyone = found;
    await nameBranches(found);
    if (!showAll) {
      const mine = await projectRoots();
      found = found.filter((s) => mine.some((root) => inside(s.cwd, root)));
    }
    const all = showAll;
    const next = await Promise.all(found.map(async (s) => ({ ...s, usage: await usage.read(s.sessionId) })));
    usage.keep(next.map((s) => s.sessionId));
    if (disposed) return;
    sessions = next;
    draw(all);
    if (Date.now() - gitTime > 4000) void refreshGit();

    const count = (state: State) => sessions.filter((s) => stateOf(s) === state).length;
    const [working, needsYou] = [count('working'), count('needsYou')];
    view.setBadge(needsYou ? { value: needsYou, tooltip: `${needsYou} session(s) need you` } : undefined);
    status.text = `$(comment-discussion) ${working} working${needsYou ? ` $(bell-dot) ${needsYou} need you` : ''}`;
    status.tooltip = 'Claude Tasks';
    if (sessions.length) status.show();
    else status.hide();
    await notify(sessions);
  }

  /** Claude Code calls a new branch worktree-<name>. Renames it once the session runs there. */
  async function nameBranches(live: Session[]): Promise<void> {
    for (const [path, { cwd, name }] of unnamed) {
      if (!live.some((s) => inside(s.cwd, path))) continue;
      unnamed.delete(path);
      await renameBranch(cwd, name).catch((err) => {
        void vscode.window.showWarningMessage(`Could not rename the branch worktree-${name} to ${branchName(name)}: ${(err as Error).message}`);
      });
    }
  }

  const cards = () => cardsOf(sessions, setting<number>('contextWindow'));

  function draw(all = showAll): void {
    sessions = sessions.map((s) => ({ ...s, git: gits.get(folderOf(s)) }));
    view.update({ cards: cards(), showAll: all, message: undefined });
  }

  /** All projects: sessions by state, and the tokens of the last 30 days. */
  async function overview(): Promise<Overview> {
    const now = Date.now();
    return overviewOf(everyone, await history.read(overviewStart(now)), now);
  }

  async function showOverview(): Promise<void> {
    const next = await overview();
    if (!disposed) view.update({ overview: next });
  }

  /** Reads the changes of each session's folder, only while the panel is on screen. */
  async function refreshGit(): Promise<void> {
    if (gitRunning || disposed || !view.visible) return;
    gitRunning = true;
    try {
      const folders = [...new Set(sessions.map(folderOf))];
      const found = await Promise.all(folders.map((f) => readGit(f).catch(() => gits.get(f))));
      gits.clear();
      folders.forEach((f, i) => gits.set(f, found[i]));
      if (!disposed) draw();
    } finally {
      gitRunning = false;
      gitTime = Date.now();
    }
  }

  async function notify(sessions: Session[]): Promise<void> {
    for (const s of sessions) {
      const before = lastState.get(s.sessionId);
      const now = stateOf(s);
      lastState.set(s.sessionId, now);
      if (now !== 'needsYou' || before === undefined || before === now || !setting<boolean>('notify')) continue;
      const terminal = await terminalOf(s);
      if (terminal && terminal === vscode.window.activeTerminal && vscode.window.state.focused) continue;
      void vscode.window.showInformationMessage(`${labelOf(s)} ${describeState(s)}`, 'Open').then((pick) => {
        if (pick) void openSession(s);
      });
    }
  }

  /** Reads now; calls made during a read share it. */
  function refresh(): Promise<void> {
    running ??= read()
      .catch((err) => console.error('[claude-tasks]', err))
      .finally(() => (running = undefined));
    return running;
  }

  async function loop(): Promise<void> {
    await refresh();
    if (!disposed) timer = setTimeout(loop, Math.max(1, setting<number>('refreshSeconds')) * 1000);
  }

  /** The terminal of this window the session runs in: its process is an ancestor. */
  async function terminalOf(s: Session): Promise<vscode.Terminal | undefined> {
    if (!s.pid) return undefined;
    const parents = await processParents();
    for (const terminal of vscode.window.terminals) {
      const pid = await terminal.processId;
      if (pid && isDescendant(s.pid, pid, parents)) return terminal;
    }
    return undefined;
  }

  function startTerminal(cwd: string, args: string): vscode.Terminal {
    const terminal = vscode.window.createTerminal({
      name: 'Claude',
      cwd,
      iconPath: new vscode.ThemeIcon('comment-discussion'),
      location:
        setting('terminalLocation') === 'panel' ? vscode.TerminalLocation.Panel : vscode.TerminalLocation.Editor,
    });
    terminal.sendText(terminalCommand(setting('claudePath')) + args);
    terminal.show();
    return terminal;
  }

  /** Why a new session cannot use this worktree name, if it cannot. */
  async function nameProblem(cwd: string, text: string): Promise<string | undefined> {
    if (!text.trim()) return undefined; // Claude Code picks a name
    const name = worktreeName(text);
    if (!name) return 'Use letters a-z or digits.';
    const path = worktreePath(cwd, name);
    const live = await listAgents(setting('claudePath'));
    if (live.some((s) => inside(s.cwd, path))) return `A session is already working in "${name}".`;
    const taken = await takenBranch(cwd, name);
    if (taken) return `The branch ${taken} already exists. Use another name.`;
    return undefined;
  }

  /** The arguments that give a session its own worktree; undefined when cancelled. */
  async function isolation(cwd: string, given?: string): Promise<string | undefined> {
    if (!setting<boolean>('isolate') || !(await canIsolate(cwd))) return '';
    const text = given ?? (await vscode.window.showInputBox({
      title: 'New session',
      prompt: 'What is it for? It gets its own folder and a branch like feat/add-billing. Start with fix, docs, chore... for another type. Leave empty for a random name.',
      placeHolder: 'add billing, or fix: login redirect',
    }));
    if (text === undefined) return undefined;
    const problem = await nameProblem(cwd, text);
    if (problem) {
      void vscode.window.showWarningMessage(problem);
      return undefined;
    }
    const name = worktreeName(text);
    if (!name) return ' --worktree';
    const path = worktreePath(cwd, name);
    if (!existsSync(path)) unnamed.set(path, { cwd, name }); // a reopened worktree keeps its branch
    return ` --worktree ${name}`;
  }

  async function newSession(name?: unknown): Promise<void> {
    const folders = (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === 'file');
    if (!folders.length) {
      void vscode.window.showWarningMessage('Open a folder first: a session needs a project to work in.');
      return;
    }
    const mains = [...new Set(await Promise.all(folders.map((f) => mainCheckout(f.uri.fsPath))))];
    const cwd = mains.length === 1 ? mains[0] : await vscode.window.showQuickPick(mains, { title: 'New session in' });
    if (!cwd) return;
    const args = await isolation(cwd, typeof name === 'string' ? name : undefined);
    if (args !== undefined) startTerminal(cwd, args);
  }

  async function openSession(s: Session): Promise<void> {
    const terminal = await terminalOf(s);
    if (terminal) return terminal.show();
    if (s.kind === 'background' && s.id && /^[\w-]+$/.test(s.id)) {
      startTerminal(s.cwd, ` attach ${s.id}`);
      return;
    }
    void vscode.window.showInformationMessage(`${labelOf(s)} runs in a terminal outside this window.`);
  }

  /** The API of VS Code's Git extension; undefined when it is turned off. */
  const gitApi = async () => (await vscode.extensions.getExtension('vscode.git')?.activate())?.getAPI(1);

  /** Takes a deleted folder out of the Source Control view, which keeps showing it otherwise. */
  async function closeRepository(path: string): Promise<void> {
    const uri = vscode.Uri.file(path);
    const root = (await gitApi())?.getRepository(uri)?.rootUri;
    // Only the folder itself: inside an open repository, this finds that one.
    if (root?.fsPath === uri.fsPath) await vscode.commands.executeCommand('git.close', root);
  }

  /** All uncommitted changes of a session, or those of one file. */
  async function showChanges(s: Session, path?: string): Promise<void> {
    const { root, files: every } = await changes(folderOf(s));
    const files = typeof path === 'string' ? every.filter((f) => f.path === path) : every;
    if (!files.length) {
      void vscode.window.showInformationMessage(`${labelOf(s)} has no uncommitted changes${typeof path === 'string' ? ` in ${path}` : ''}.`);
      return;
    }
    const api = await gitApi();
    if (!api) throw new Error("VS Code's Git extension is turned off");
    await api.openRepository(vscode.Uri.file(root)); // it serves the HEAD side of the diff
    const resources = files.map((f) => {
      const uri = vscode.Uri.joinPath(vscode.Uri.file(root), f.path);
      const head = f.kind === 'added' ? undefined : api.toGitUri(uri, 'HEAD');
      return [uri, head, f.kind === 'deleted' ? undefined : uri];
    });
    await vscode.commands.executeCommand('vscode.changes', `${labelOf(s)}: ${typeof path === 'string' ? `changes in ${path}` : 'changes'}`, resources);
  }

  async function openFolder(s: Session): Promise<void> {
    const uri = vscode.Uri.file(folderOf(s));
    const open = (vscode.workspace.workspaceFolders ?? []).some((f) => f.uri.fsPath === uri.fsPath);
    if (open) await vscode.commands.executeCommand('revealInExplorer', uri);
    else await vscode.commands.executeCommand('vscode.openFolder', uri, { forceNewWindow: true });
  }

  /** The worktree that only this session works in. */
  async function ownWorktree(s: Session): Promise<Worktree | undefined> {
    const worktree = (await sessionWorktree(s.cwd)) ?? (await sessionWorktree(folderOf(s)));
    if (!worktree) return undefined;
    const others = (await listAgents(setting('claudePath'))).filter((o) => o.sessionId !== s.sessionId && o.pid !== s.pid);
    return others.some((o) => inside(o.cwd, worktree.path)) ? undefined : worktree;
  }

  /** Stops a session and, when it has its own worktree, discards its changes. */
  async function stopSession(s: Session): Promise<void> {
    const terminal = await terminalOf(s);
    const background = s.kind === 'background' && s.id;
    if (!terminal && !background) {
      void vscode.window.showInformationMessage(`${labelOf(s)} runs outside this window. Stop it there.`);
      return;
    }
    const worktree = await ownWorktree(s);
    const [discard, keep] = ['Stop and Discard', 'Stop and Keep Changes'];
    const detail = worktree
      ? `Discard deletes its folder${worktree.branch ? ` and the branch ${worktree.branch}` : ''}, with ` +
        `${worktree.files} uncommitted file(s) and ${worktree.commits} commit(s) that no other branch has. ` +
        `This cannot be undone.\n\n${worktree.path}`
      : 'Its files stay as they are: it has no worktree of its own, so its changes cannot be told apart from others in the folder.';
    const pick = await vscode.window.showWarningMessage(
      `Stop ${labelOf(s)}?`, { modal: true, detail }, ...(worktree ? [discard, keep] : ['Stop']),
    );
    if (!pick) return;
    if (background) await stopBackground(setting('claudePath'), s.id!);
    else terminal!.dispose();
    if (worktree && pick === discard) {
      // A live session could still write to the folder.
      if (s.pid && !(await waitForExit(s.pid))) throw new Error(`${labelOf(s)} is still running, so its changes were kept in ${worktree.path}`);
      await removeWorktree(worktree);
      await closeRepository(worktree.path);
    }
    await refresh();
  }

  async function openGithub(s: Session): Promise<void> {
    if (s.git?.github) await vscode.env.openExternal(vscode.Uri.parse(s.git.github));
  }

  /** A button in the panel. It names a session; everything else is looked up here. */
  function onAction(action: Action): void {
    if (action.type === 'new') return void vscode.commands.executeCommand('claudeTasks.newSession');
    if (action.type === 'overview') {
      return void showOverview().catch((err) => console.error('[claude-tasks]', err));
    }
    const s = sessions.find((one) => one.sessionId === action.id);
    switch (action.type) {
      case 'open': return void onSession(openSession)(s);
      case 'changes': return void onSession((one) => showChanges(one, action.path))(s);
      case 'folder': return void onSession(openFolder)(s);
      case 'github': return void onSession(openGithub)(s);
      case 'stop': return void onSession(stopSession)(s);
    }
  }

  const onSession = (run: (s: Session) => Promise<void>) => async (s?: Session) => {
    if (!s) return;
    try {
      await run(s);
    } catch (err) {
      void vscode.window.showErrorMessage(`Claude Tasks: ${(err as Error).message}`);
    }
  };
  const command = vscode.commands.registerCommand;
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('claudeTasks.sessions', view),
    status,
    command('claudeTasks.newSession', newSession),
    command('claudeTasks.openSession', onSession(openSession)),
    command('claudeTasks.showChanges', onSession((s) => showChanges(s))),
    command('claudeTasks.openFolder', onSession(openFolder)),
    command('claudeTasks.stopSession', onSession(stopSession)),
    command('claudeTasks.toggleAll', async () => {
      showAll = !showAll;
      await context.workspaceState.update('showAll', showAll);
      await running;
      await refresh();
    }),
    { dispose: () => { disposed = true; clearTimeout(timer); } },
  );
  void loop();
  return { refresh, sessions: () => sessions, cards, overview, panelReady: () => view.ready };
}
