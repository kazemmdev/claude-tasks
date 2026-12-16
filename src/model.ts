// What a session is and how it reads in the panel. No vscode import, so it is
// tested with plain node.

export type State = 'working' | 'needsYou' | 'ready' | 'done' | 'failed' | 'stopped';

/** One entry of `claude agents --json`. */
export interface AgentEntry {
  sessionId: string;
  cwd: string;
  kind: string;
  startedAt: number;
  id?: string;
  pid?: number;
  name?: string;
  /** While the process is alive: busy, waiting, idle. */
  status?: string;
  /** Background sessions: working, blocked, done, failed, stopped. */
  state?: string;
  waitingFor?: string;
}

export interface Tokens {
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}

export interface Usage {
  main: Tokens;
  subagents: Tokens;
  /** Tokens in the context window at the last response. */
  context: number;
  model?: string;
  /** Where the session last worked; /task moves it into a worktree. */
  cwd?: string;
  branch?: string;
}

export interface Change {
  path: string;
  kind: 'added' | 'modified' | 'deleted';
}

export interface FileChange extends Change {
  added: number;
  removed: number;
}

export interface Commit {
  hash: string;
  subject: string;
}

/** What a session changed in its folder. */
export interface Git {
  branch?: string;
  upstream?: string;
  /** Commits not pushed to, or not pulled from, the upstream. */
  ahead: number;
  behind: number;
  /** Uncommitted changes. */
  files: FileChange[];
  /** Commits that the default branch does not have. */
  commits: Commit[];
  /** The pushed branch on GitHub. */
  github?: string;
}

export interface Session extends AgentEntry {
  usage?: Usage;
  git?: Git;
}

export const noTokens = (): Tokens => ({ input: 0, cacheWrite: 0, cacheRead: 0, output: 0 });

export function addTokens(a: Tokens, b: Tokens): Tokens {
  return {
    input: a.input + b.input,
    cacheWrite: a.cacheWrite + b.cacheWrite,
    cacheRead: a.cacheRead + b.cacheRead,
    output: a.output + b.output,
  };
}

/** Everything except cache reads, which cost far less and would drown the rest. */
export const freshTokens = (t: Tokens): number => t.input + t.cacheWrite + t.output;

export function parseAgents(json: string): AgentEntry[] {
  const data: unknown = JSON.parse(json);
  if (!Array.isArray(data)) throw new Error('`claude agents --json` did not return a list');
  return data
    .filter((e): e is AgentEntry => typeof e?.sessionId === 'string' && typeof e?.cwd === 'string')
    .sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0));
}

export function stateOf(s: AgentEntry): State {
  switch (s.status) {
    case 'busy':
      return 'working';
    case 'waiting':
      return 'needsYou';
  }
  switch (s.state) {
    case 'working':
      return 'working';
    case 'blocked':
      return 'needsYou';
    case 'done':
    case 'failed':
    case 'stopped':
      return s.state;
  }
  return 'ready';
}

const stateText: Record<State, string> = {
  working: 'working',
  needsYou: 'needs you',
  ready: 'ready',
  done: 'done',
  failed: 'failed',
  stopped: 'stopped',
};

export function describeState(s: AgentEntry): string {
  const state = stateOf(s);
  return state === 'needsYou' && s.waitingFor ? `needs you: ${s.waitingFor}` : stateText[state];
}

/** The folder name Claude Code can use for "Add billing": add-billing. */
export const worktreeName = (text: string): string =>
  text.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 50).replace(/^-|-$/g, '');

/**
 * The branch for a worktree name, as <type>/<summary>: feat/add-billing, fix/login for "fix-login".
 * It depends on the name alone, so a worktree's own branch can be told from its folder.
 */
export function branchName(name: string): string {
  const typed = /^(feat|feature|fix|bugfix|hotfix|refactor|perf|docs?|test|ci|build|chore|style|revert)-(.+)$/.exec(name);
  return typed ? `${typed[1]}/${typed[2]}` : `feat/${name}`;
}

/**
 * "#12 add-billing" on an issue branch (feat/12-add-billing), "add-billing" on
 * the branch of its own worktree (feat/add-billing in the folder add-billing, or
 * worktree-add-billing), else the session's name.
 */
export function labelOf(s: Session): string {
  const branch = s.usage?.branch ?? '';
  const issue = /^(?:[a-z]+\/|worktree-)(\d+)-(.+)$/.exec(branch);
  if (issue) return `#${issue[1]} ${issue[2]}`;
  if (branch.startsWith('worktree-')) return branch.slice('worktree-'.length);
  const folder = /\/\.claude\/worktrees\/([^/]+)/.exec(folderOf(s))?.[1];
  if (folder && branch === branchName(folder)) return branch.slice(branch.indexOf('/') + 1);
  return s.name || s.sessionId.slice(0, 8);
}

export const folderOf = (s: Session): string => s.usage?.cwd ?? s.cwd;

export function short(n: number): string {
  if (n < 1000) return String(n);
  if (n < 999_500) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

export function contextText(tokens: number, contextWindow: number): string {
  return contextWindow > 0 ? `${Math.round((tokens / contextWindow) * 100)}%` : short(tokens);
}

/** Is dir the folder root, or inside it? */
export function inside(dir: string, root: string): boolean {
  return dir === root || dir.startsWith(root.endsWith('/') ? root : root + '/');
}

/** What the panel draws for one session. media/panel.js reads it. */
export interface Card {
  id: string;
  title: string;
  state: State;
  stateText: string;
  background: boolean;
  folder: string;
  model?: string;
  context?: { text: string; percent?: number };
  tokens?: { total: string; rows: { name: string; input: string; output: string; cached: string }[] };
  git?: Omit<Git, 'github' | 'upstream'> & { fileCount: number; added: number; removed: number; onGithub: boolean };
}

const maxFiles = 200; // in the details; the diff shows them all

export function cardOf(s: Session, contextWindow: number): Card {
  const n = (v: number) => v.toLocaleString('en-US');
  const row = (name: string, t: Tokens) => ({
    name, input: n(t.input + t.cacheWrite), output: n(t.output), cached: n(t.cacheRead),
  });
  const card: Card = {
    id: s.sessionId,
    title: labelOf(s),
    state: stateOf(s),
    stateText: describeState(s),
    background: s.kind === 'background',
    folder: folderOf(s),
    model: s.usage?.model,
  };
  if (s.usage) {
    const { main, subagents, context } = s.usage;
    if (context > 0) {
      const percent = contextWindow > 0 ? Math.min(100, Math.round((context / contextWindow) * 100)) : undefined;
      card.context = { text: contextText(context, contextWindow), percent };
    }
    card.tokens = {
      total: short(freshTokens(addTokens(main, subagents))),
      rows: [row('Session', main), row('Subagents', subagents)],
    };
  }
  if (s.git) {
    const { github, upstream, files, ...git } = s.git;
    const sum = (key: 'added' | 'removed') => files.reduce((total, f) => total + f[key], 0);
    card.git = {
      ...git, files: files.slice(0, maxFiles), fileCount: files.length,
      added: sum('added'), removed: sum('removed'), onGithub: !!github,
    };
  }
  return card;
}

/** Sessions that wait for you come first; the rest keep their order. */
export const cardsOf = (sessions: Session[], contextWindow: number): Card[] =>
  sessions
    .map((s) => cardOf(s, contextWindow))
    .sort((a, b) => Number(b.state === 'needsYou') - Number(a.state === 'needsYou'));
