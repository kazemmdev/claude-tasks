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

export interface Session extends AgentEntry {
  usage?: Usage;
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

/** The folder and branch name Claude Code can use for "Add billing": add-billing. */
export const worktreeName = (text: string): string =>
  text.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 50).replace(/^-|-$/g, '');

/**
 * "#12 add-billing" on an issue branch (feat/12-add-billing), "add-billing" on
 * the branch of its own worktree (worktree-add-billing), else the session's name.
 */
export function labelOf(s: Session): string {
  const branch = s.usage?.branch ?? '';
  const issue = /^(?:[a-z]+\/|worktree-)(\d+)-(.+)$/.exec(branch);
  if (issue) return `#${issue[1]} ${issue[2]}`;
  if (branch.startsWith('worktree-')) return branch.slice('worktree-'.length);
  return s.name || s.sessionId.slice(0, 8);
}

export const folderOf = (s: Session): string => s.usage?.cwd ?? s.cwd;

export function short(n: number): string {
  if (n < 1000) return String(n);
  if (n < 999_500) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

/** The grey text after the label. */
export function describe(s: Session, contextWindow: number): string {
  const parts = [describeState(s)];
  if (s.usage) {
    if (s.usage.context > 0) parts.push(`ctx ${contextText(s.usage.context, contextWindow)}`);
    parts.push(`${short(freshTokens(addTokens(s.usage.main, s.usage.subagents)))} tokens`);
  }
  return parts.join(' · ');
}

export function contextText(tokens: number, contextWindow: number): string {
  return contextWindow > 0 ? `${Math.round((tokens / contextWindow) * 100)}%` : short(tokens);
}

/** Is dir the folder root, or inside it? */
export function inside(dir: string, root: string): boolean {
  return dir === root || dir.startsWith(root.endsWith('/') ? root : root + '/');
}
