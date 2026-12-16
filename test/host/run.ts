// Starts the installed VS Code with an empty profile, a scratch repo and a fake
// `claude`, and runs suite.ts in it. Set VSCODE_APP to use another build.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const app = process.env.VSCODE_APP ?? '/Applications/Visual Studio Code.app/Contents/MacOS/Code';
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'ct-')));
const repo = join(tmp, 'repo');
const running = join(tmp, 'running');
for (const dir of [repo, running, join(tmp, 'user', 'User')]) mkdirSync(dir, { recursive: true });

// `claude --worktree <name>` makes the worktree, records its process and waits; `claude agents --json` lists the live ones.
const claude = join(tmp, 'claude');
writeFileSync(claude, `#!${process.execPath}
const fs = require('fs'), dir = ${JSON.stringify(running)};
if (process.argv[2] === 'agents') {
  const live = fs.readdirSync(dir).map((f) => JSON.parse(fs.readFileSync(dir + '/' + f, 'utf8')))
    .filter((s) => { try { process.kill(s.pid, 0); return true } catch { return false } });
  console.log(JSON.stringify(live));
} else {
  if (process.argv[2] === '--worktree') {
    const name = process.argv[3], path = process.cwd() + '/.claude/worktrees/' + name;
    require('child_process').execFileSync('git', ['worktree', 'add', '-q', '-b', 'worktree-' + name, path]);
    process.chdir(path);
  }
  const s = { pid: process.pid, cwd: process.cwd(), kind: 'interactive', startedAt: Date.now(), sessionId: 'fake-' + process.pid, status: 'busy' };
  fs.writeFileSync(dir + '/' + process.pid, JSON.stringify(s));
  setInterval(() => {}, 1000);
}
`);
chmodSync(claude, 0o755);
writeFileSync(join(tmp, 'user', 'User', 'settings.json'), JSON.stringify({
  'claudeTasks.claudePath': claude,
  'claudeTasks.refreshSeconds': 1,
  'security.workspace.trust.enabled': false,
}));

const git = (...args: string[]) =>
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args]);
git('init', '-q', '-b', 'main');
writeFileSync(join(repo, 'a.txt'), 'one\n');
git('add', '.');
git('commit', '-qm', 'base');
writeFileSync(join(repo, 'a.txt'), 'two\n');
writeFileSync(join(repo, 'new.txt'), 'new\n');

const env = { ...process.env };
for (const key of Object.keys(env)) if (/^(VSCODE_|ELECTRON_)/.test(key)) delete env[key];
const root = resolve(__dirname, '../../..');
const { status, signal, error, stdout, stderr } = spawnSync(app, [
  repo,
  `--extensionDevelopmentPath=${root}`,
  `--extensionTestsPath=${join(root, 'out/test/host/suite.js')}`,
  `--user-data-dir=${join(tmp, 'user')}`,
  `--extensions-dir=${join(tmp, 'ext')}`,
  '--disable-updates', '--skip-welcome', '--skip-release-notes', '--disable-workspace-trust',
], { encoding: 'utf8', env, timeout: 120_000, maxBuffer: 64 << 20 });
rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
if (status !== 0) console.error(stdout, stderr, error?.message ?? ''); // VS Code's own log is noisy
console.log(status === 0 ? 'host test passed' : `host test failed (${status ?? signal})`);
process.exit(status ?? 1);
