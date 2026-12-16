// The commands the extension runs: claude, git and ps (PowerShell on Windows). Always execFile, never a shell.
import { execFile } from 'node:child_process';
import { existsSync, promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { branchName, parseAgents, type AgentEntry, type Change, type Commit, type FileChange, type Git } from './model';

const exec = promisify(execFile);
const options = {
  timeout: 10_000,
  maxBuffer: 16 << 20,
  // Reading in the background must not take index.lock: a commit in the session would fail.
  env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
};

/**
 * The program behind the claudePath setting. On Windows, npm puts a claude.cmd on the PATH, which execFile
 * cannot run: this finds the claude.exe it starts. Nothing found, or another system: the setting itself.
 */
export function findClaude(claude: string, env: NodeJS.ProcessEnv = process.env): string {
  if (process.platform !== 'win32' || /\.exe$/i.test(claude)) return claude;
  const name = basename(claude).replace(/\.(cmd|ps1)$/i, '');
  // The install folders come last, for a VS Code that started before they were on the PATH.
  const dirs = /[\\/]/.test(claude)
    ? [dirname(claude)]
    : [...(env.PATH ?? '').split(delimiter), env.APPDATA && join(env.APPDATA, 'npm'), join(env.USERPROFILE || homedir(), '.local', 'bin')];
  for (const dir of dirs) {
    if (!dir) continue;
    const exe = join(dir, `${name}.exe`);
    if (existsSync(exe)) return exe;
    const npm = join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
    if (existsSync(join(dir, `${name}.cmd`)) && existsSync(npm)) return npm;
  }
  return claude;
}

/** The claudePath setting as typed in a terminal. A quoted path needs & in PowerShell, the default on Windows. */
export function terminalCommand(claude: string, platform = process.platform): string {
  if (platform === 'win32') return /^[\w.:\\/-]+$/.test(claude) ? claude : `& '${claude.replaceAll("'", "''")}'`;
  return /^[\w./-]+$/.test(claude) ? claude : `'${claude.replaceAll("'", `'\\''`)}'`;
}

export async function listAgents(claude: string): Promise<AgentEntry[]> {
  const { stdout } = await exec(findClaude(claude), ['agents', '--json'], options);
  return parseAgents(stdout);
}

export async function stopBackground(claude: string, id: string): Promise<void> {
  await exec(findClaude(claude), ['stop', id], options);
}

/** The repo's main checkout, also when dir is one of its worktrees. Not a repo: dir. */
export async function mainCheckout(dir: string): Promise<string> {
  try {
    const { stdout } = await exec('git', ['-C', dir, 'worktree', 'list', '--porcelain'], options);
    const path = /^worktree (.+)$/m.exec(stdout)?.[1];
    return path ? resolve(path) : dir; // git writes C:/a on Windows, Node C:\a
  } catch {
    return dir;
  }
}

/** Can dir get a worktree? Only a repo with a commit can. */
export async function canIsolate(dir: string): Promise<boolean> {
  return exec('git', ['-C', dir, 'rev-parse', '--verify', '--quiet', 'HEAD'], options).then(() => true, () => false);
}

/** Where `claude --worktree <name>` works. */
export const worktreePath = (checkout: string, name: string): string => join(checkout, '.claude', 'worktrees', name);

/** Is the branch checked out, or does it have commits that no other branch has? Any other can be replaced. */
async function branchInUse(checkout: string, branch: string): Promise<boolean> {
  const git = async (...args: string[]) => (await exec('git', ['-C', checkout, ...args], options)).stdout.trim();
  const found = await git('for-each-ref', '--format=%(refname) %(worktreepath)', `refs/heads/${branch}`);
  if (!found) return false;
  if (found !== `refs/heads/${branch}`) return true; // checked out, or the parent of other branches
  return (await git('rev-list', '--count', found, '--not', `--exclude=${branch}`, '--branches', '--remotes')) !== '0';
}

/** The branch that keeps a new worktree from using this name, if any. */
export async function takenBranch(checkout: string, name: string): Promise<string | undefined> {
  if (existsSync(worktreePath(checkout, name))) return undefined; // Claude Code reopens the worktree
  // Claude Code starts on worktree-<name>, and overwrites it.
  for (const branch of [branchName(name), `worktree-${name}`]) if (await branchInUse(checkout, branch)) return branch;
  return undefined;
}

/** Gives a new worktree's branch its proper name: worktree-add-billing becomes feat/add-billing. */
export async function renameBranch(checkout: string, name: string): Promise<void> {
  const git = async (...args: string[]) => (await exec('git', ['-C', worktreePath(checkout, name), ...args], options)).stdout.trim();
  const [from, to] = [`worktree-${name}`, branchName(name)];
  if ((await git('branch', '--show-current')) !== from) return; // the session switched already
  if (await branchInUse(checkout, to)) throw new Error(`the branch ${to} is in use`);
  await git('branch', '-M', from, to);
}

/** A worktree under .claude/worktrees, and what is lost when it is removed. */
export interface Worktree {
  checkout: string;
  path: string;
  /** Its own branch, such as feat/<name> or worktree-<name>. Undefined on any other branch, which outlives the worktree. */
  branch?: string;
  files: number;
  /** Commits that no other branch has. */
  commits: number;
}

/** The session worktree that holds dir. Any other folder, the main checkout included: undefined. */
export async function sessionWorktree(dir: string): Promise<Worktree | undefined> {
  const git = async (...args: string[]) => (await exec('git', ['-C', dir, ...args], options)).stdout.trim();
  const top = await git('rev-parse', '--show-toplevel').catch(() => '');
  if (!top) return undefined;
  const path = resolve(top);
  const checkout = await mainCheckout(path);
  if (path === checkout || dirname(path) !== dirname(worktreePath(checkout, 'x'))) return undefined;
  const name = basename(path);
  const current = await git('branch', '--show-current'); // empty when detached
  const branch = [branchName(name), `worktree-${name}`].includes(current) ? current : undefined;
  const others = branch ? [`--exclude=${branch}`, '--branches'] : ['--branches'];
  const [{ files }, commits] = await Promise.all([
    changes(path),
    git('rev-list', '--count', 'HEAD', '--not', ...others, '--remotes'),
  ]);
  return { checkout, path, branch, files: files.length, commits: Number(commits) };
}

/** Deletes a session's worktree with everything in it, and its own branch. */
export async function removeWorktree({ checkout, path, branch }: Worktree): Promise<void> {
  const git = (...args: string[]) => exec('git', ['-C', checkout, ...args], { ...options, timeout: 120_000 }); // node_modules takes a while
  // Twice: Claude Code locks the worktrees it works in.
  await git('worktree', 'remove', '--force', '--force', path).catch((err) => {
    if (existsSync(path)) throw err; // else Claude Code removed it on its way out
  });
  if (branch && (await git('branch', '--list', branch)).stdout.trim()) await git('branch', '-D', branch);
}

/** Waits until a process is gone; false when it is still there after the timeout. */
export async function waitForExit(pid: number, timeout = 10_000): Promise<boolean> {
  for (const end = Date.now() + timeout; ; await new Promise((r) => setTimeout(r, 100))) {
    try {
      process.kill(pid, 0); // only checks
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ESRCH') return true;
    }
    if (Date.now() >= end) return false;
  }
}

/** Parses `git status --porcelain -z --no-renames -uall`. A path that ends in / is a nested worktree or repo. */
export function parseStatus(out: string): Change[] {
  return out
    .split('\0')
    .filter((line) => line.length > 3 && !line.endsWith('/'))
    .map((line) => {
      const code = line.slice(0, 2);
      const kind = code.includes('D') ? 'deleted' : code === '??' || code.includes('A') ? 'added' : 'modified';
      return { path: line.slice(3), kind };
    });
}

/** Uncommitted changes in the repo that holds dir, untracked files included. */
export async function changes(dir: string): Promise<{ root: string; files: Change[] }> {
  const root = (await exec('git', ['-C', dir, 'rev-parse', '--show-toplevel'], options)).stdout.trim();
  const { stdout } = await exec('git', ['-C', root, 'status', '--porcelain', '-z', '--no-renames', '-uall'], options);
  return { root, files: parseStatus(stdout) };
}

/** Parses the `## main...origin/main [ahead 1, behind 2]` line of `git status --branch`. */
export function parseBranch(line: string): Pick<Git, 'branch' | 'upstream' | 'ahead' | 'behind'> {
  const text = line.replace(/^## (No commits yet on )?/, '');
  if (text === 'HEAD (no branch)') return { ahead: 0, behind: 0 };
  const [, branch, upstream, track = ''] = /^(.+?)(?:\.\.\.(\S+))?(?: \[(.+)\])?$/.exec(text) ?? [];
  const count = (word: string) => Number(new RegExp(`${word} (\\d+)`).exec(track)?.[1] ?? 0);
  return { branch, upstream: track === 'gone' ? undefined : upstream, ahead: count('ahead'), behind: count('behind') };
}

/** Parses `git diff --numstat -z --no-renames` into path -> lines. Binary files count as 0. */
export function parseNumstat(out: string): Map<string, { added: number; removed: number }> {
  const lines = new Map<string, { added: number; removed: number }>();
  for (const entry of out.split('\0')) {
    const [, added, removed, path] = /^(\d+|-)\t(\d+|-)\t([^]+)$/.exec(entry) ?? [];
    if (path) lines.set(path, { added: Number(added) || 0, removed: Number(removed) || 0 });
  }
  return lines;
}

/** The page of a pushed branch, when the remote is on GitHub. */
export function githubUrl(remote: string, branch: string): string | undefined {
  const repo = /^(?:https:\/\/(?:[^@/]+@)?|ssh:\/\/git@|git@)github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(remote.trim());
  return repo ? `https://github.com/${repo[1]}/${repo[2]}/tree/${branch.split('/').map(encodeURIComponent).join('/')}` : undefined;
}

/** Lines in an untracked file, which `git diff` leaves out. Large and binary files count as 0. */
async function linesIn(path: string): Promise<number> {
  try {
    const stat = await fs.lstat(path);
    if (!stat.isFile() || stat.size > 1 << 20) return 0;
    const data = await fs.readFile(path);
    if (!data.length || data.includes(0)) return 0;
    let lines = data[data.length - 1] === 10 ? 0 : 1;
    for (const byte of data) if (byte === 10) lines++;
    return lines;
  } catch {
    return 0;
  }
}

/** Branch, uncommitted changes and own commits of the repo that holds dir. Not a repo: undefined. */
export async function readGit(dir: string): Promise<Git | undefined> {
  const git = async (at: string, ...args: string[]) => (await exec('git', ['-C', at, ...args], options)).stdout;
  const root = await git(dir, 'rev-parse', '--show-toplevel').then((out) => out.trim(), () => '');
  if (!root) return undefined;

  const [status, numstat] = await Promise.all([
    git(root, 'status', '--porcelain', '-z', '--branch', '--no-renames', '-uall'),
    git(root, 'diff', 'HEAD', '--numstat', '-z', '--no-renames', '--no-ext-diff').catch(() => ''), // no commit yet
  ]);
  const end = status.indexOf('\0');
  const branch = parseBranch(status.slice(0, end));
  const lines = parseNumstat(numstat);
  const files: FileChange[] = [];
  let counted = 0;
  for (const file of parseStatus(status.slice(end + 1))) {
    const known = lines.get(file.path);
    const added = known || counted++ >= 200 ? 0 : await linesIn(join(root, file.path));
    files.push({ ...file, ...(known ?? { added: file.kind === 'deleted' ? 0 : added, removed: 0 }) });
  }

  let commits: Commit[] = [];
  for (const base of ['origin/HEAD', 'main', 'master']) {
    const out = await git(root, 'log', '--format=%h%x09%s', '-n', '100', `${base}..HEAD`, '--').catch(() => undefined);
    if (out === undefined) continue; // no such branch
    commits = out.split('\n').filter(Boolean).map((line) => {
      const tab = line.indexOf('\t');
      return { hash: line.slice(0, tab), subject: line.slice(tab + 1) };
    });
    break;
  }

  let github: string | undefined;
  if (branch.upstream) {
    const slash = branch.upstream.indexOf('/');
    const remote = await git(root, 'remote', 'get-url', branch.upstream.slice(0, slash)).catch(() => '');
    github = githubUrl(remote, branch.upstream.slice(slash + 1));
  }
  return { ...branch, files, commits, github };
}

/** Parses lines of `pid ppid` into child -> parent. */
export function parseParents(out: string): Map<number, number> {
  const parents = new Map<number, number>();
  for (const line of out.split('\n')) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (pid && ppid !== undefined) parents.set(pid, ppid);
  }
  return parents;
}

export async function processParents(): Promise<Map<number, number>> {
  if (process.platform === 'win32') {
    const script = 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId)" }';
    const args = ['-NoProfile', '-NonInteractive', '-Command', script];
    return parseParents((await exec('powershell.exe', args, { ...options, timeout: 30_000, windowsHide: true })).stdout); // slow at first
  }
  return parseParents((await exec('ps', ['-axo', 'pid=,ppid='], options)).stdout);
}

export function isDescendant(pid: number, ancestor: number, parents: Map<number, number>): boolean {
  for (let p: number | undefined = pid, i = 0; p && i < 64; p = parents.get(p), i++) {
    if (p === ancestor) return true;
  }
  return false;
}
