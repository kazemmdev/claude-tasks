// The commands the extension runs: claude, git and ps. Always execFile, never a shell.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { parseAgents, type AgentEntry } from './model';

const exec = promisify(execFile);
const options = { timeout: 10_000, maxBuffer: 16 << 20 };

export async function listAgents(claude: string): Promise<AgentEntry[]> {
  const { stdout } = await exec(claude, ['agents', '--json'], options);
  return parseAgents(stdout);
}

export async function stopBackground(claude: string, id: string): Promise<void> {
  await exec(claude, ['stop', id], options);
}

/** The repo's main checkout, also when dir is one of its worktrees. Not a repo: dir. */
export async function mainCheckout(dir: string): Promise<string> {
  try {
    const { stdout } = await exec('git', ['-C', dir, 'worktree', 'list', '--porcelain'], options);
    return /^worktree (.+)$/m.exec(stdout)?.[1] ?? dir;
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

/** A branch whose worktree was removed: Claude Code would overwrite it, commits included. */
export async function wouldOverwrite(checkout: string, name: string): Promise<boolean> {
  if (existsSync(worktreePath(checkout, name))) return false; // it reopens the worktree
  const { stdout } = await exec('git', ['-C', checkout, 'branch', '--list', `worktree-${name}`], options);
  return stdout.trim() !== '';
}

export interface Change {
  path: string;
  kind: 'added' | 'modified' | 'deleted';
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

/** Parses `ps -axo pid=,ppid=` into child -> parent. */
export function parseParents(out: string): Map<number, number> {
  const parents = new Map<number, number>();
  for (const line of out.split('\n')) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (pid && ppid !== undefined) parents.set(pid, ppid);
  }
  return parents;
}

export async function processParents(): Promise<Map<number, number>> {
  return parseParents((await exec('ps', ['-axo', 'pid=,ppid='], options)).stdout);
}

export function isDescendant(pid: number, ancestor: number, parents: Map<number, number>): boolean {
  for (let p: number | undefined = pid, i = 0; p && i < 64; p = parents.get(p), i++) {
    if (p === ancestor) return true;
  }
  return false;
}
