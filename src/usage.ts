// Token usage, read from the session logs in ~/.claude/projects.
//
// The log format is internal to Claude Code and can change in any release.
// Everything that knows about it is in this file.
import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { addTokens, noTokens, type Response, type Tokens, type Usage } from './model';

export const logsRoot = (): string => join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects');

/** Follows one log file, reading only what was appended since the last call. */
export class LogReader {
  tokens = noTokens();
  context = 0;
  model?: string;
  cwd?: string;
  branch?: string;

  private offset = 0;
  private rest = Buffer.alloc(0);
  private seen = new Map<string, Response>();

  constructor(private readonly path: string) {}

  /** Every response in the log, by message id. */
  get responses(): ReadonlyMap<string, Response> {
    return this.seen;
  }

  async update(): Promise<void> {
    const file = await fs.open(this.path, 'r');
    try {
      const { size } = await file.stat();
      if (size < this.offset) this.reset(); // rewritten from the start
      const chunk = Buffer.alloc(Math.min(1 << 20, Math.max(0, size - this.offset)));
      while (this.offset < size) {
        const { bytesRead } = await file.read(chunk, 0, Math.min(chunk.length, size - this.offset), this.offset);
        if (bytesRead === 0) break;
        this.offset += bytesRead;
        this.push(chunk.subarray(0, bytesRead));
      }
    } finally {
      await file.close();
    }
  }

  private reset(): void {
    this.tokens = noTokens();
    this.context = 0;
    this.offset = 0;
    this.rest = Buffer.alloc(0);
    this.seen.clear();
  }

  private push(chunk: Buffer): void {
    // Split on the newline byte, so a character cut between two reads survives.
    const data = Buffer.concat([this.rest, chunk]);
    let start = 0;
    for (let end = data.indexOf(10); end !== -1; end = data.indexOf(10, start)) {
      this.line(data.toString('utf8', start, end));
      start = end + 1;
    }
    this.rest = Buffer.from(data.subarray(start));
  }

  private line(text: string): void {
    let entry: any;
    try {
      entry = JSON.parse(text);
    } catch {
      return; // not a log entry we know
    }
    if (typeof entry?.cwd === 'string') this.cwd = entry.cwd;
    if (typeof entry?.gitBranch === 'string') this.branch = entry.gitBranch;

    const message = entry?.message;
    const usage = message?.usage;
    if (entry?.type !== 'assistant' || !usage || typeof message.id !== 'string') return;
    if (message.model === '<synthetic>') return; // written by Claude Code, not a response

    // One response is logged once per content block, with the same id and usage.
    const now: Tokens = {
      input: usage.input_tokens ?? 0,
      cacheWrite: usage.cache_creation_input_tokens ?? 0,
      cacheRead: usage.cache_read_input_tokens ?? 0,
      output: usage.output_tokens ?? 0,
    };
    const before = this.seen.get(message.id)?.tokens ?? noTokens();
    this.seen.set(message.id, { time: Date.parse(entry.timestamp) || 0, model: message.model ?? 'unknown', tokens: now });
    this.tokens = {
      input: this.tokens.input - before.input + now.input,
      cacheWrite: this.tokens.cacheWrite - before.cacheWrite + now.cacheWrite,
      cacheRead: this.tokens.cacheRead - before.cacheRead + now.cacheRead,
      output: this.tokens.output - before.output + now.output,
    };
    this.model = message.model;
    this.context = now.input + now.cacheWrite + now.cacheRead + now.output;
  }
}

/** Usage per session: its own log plus one log per subagent. */
export class UsageStore {
  private readers = new Map<string, LogReader>();

  constructor(private readonly root = logsRoot()) {}

  async read(sessionId: string): Promise<Usage | undefined> {
    const log = await this.find(sessionId);
    if (!log) return undefined;
    const main = await this.follow(log);
    if (!main) return undefined;

    let subagents = noTokens();
    const dir = join(log.slice(0, -'.jsonl'.length), 'subagents');
    for (const name of await fs.readdir(dir).catch(() => [] as string[])) {
      if (!name.endsWith('.jsonl')) continue;
      const reader = await this.follow(join(dir, name));
      if (reader) subagents = addTokens(subagents, reader.tokens);
    }
    const { tokens, context, model, cwd, branch } = main;
    return { main: tokens, subagents, context, model, cwd, branch };
  }

  /** Forget sessions that are gone. */
  keep(sessionIds: string[]): void {
    for (const path of this.readers.keys()) {
      if (!sessionIds.some((id) => path.includes(id))) this.readers.delete(path);
    }
  }

  private async follow(path: string): Promise<LogReader | undefined> {
    const reader = this.readers.get(path) ?? new LogReader(path);
    try {
      await reader.update();
    } catch {
      return undefined;
    }
    this.readers.set(path, reader);
    return reader;
  }

  // The folder is named after the directory the session runs in, which can
  // change, so look in all of them and take the newest.
  private async find(sessionId: string): Promise<string | undefined> {
    const dirs = await fs.readdir(this.root).catch(() => [] as string[]);
    let newest: { path: string; time: number } | undefined;
    await Promise.all(
      dirs.map(async (dir) => {
        const path = join(this.root, dir, `${sessionId}.jsonl`);
        const stat = await fs.stat(path).catch(() => undefined);
        if (stat && (!newest || stat.mtimeMs > newest.time)) newest = { path, time: stat.mtimeMs };
      }),
    );
    return newest?.path;
  }
}

/** Every response on this computer, ended sessions and subagents included. */
export class History {
  private readers = new Map<string, LogReader>();
  private running?: Promise<Response[]>;

  constructor(private readonly root = logsRoot()) {}

  /** The responses since a time. Calls made during a read share it. */
  read(since: number): Promise<Response[]> {
    this.running ??= this.readAll(since).finally(() => (this.running = undefined));
    return this.running;
  }

  private async readAll(since: number): Promise<Response[]> {
    const names = await fs.readdir(this.root, { recursive: true }).catch(() => [] as string[]);
    const readers = new Map<string, LogReader>();
    // A resumed session can repeat responses of the one before it, so ids are unique across logs.
    const responses = new Map<string, Response>();
    // One file at a time, so a first read of many logs does not block the other extensions.
    for (const name of names) {
      if (!name.endsWith('.jsonl')) continue;
      const path = join(this.root, name);
      try {
        if ((await fs.stat(path)).mtimeMs < since) continue;
        const reader = this.readers.get(path) ?? new LogReader(path);
        await reader.update();
        readers.set(path, reader);
        for (const [id, response] of reader.responses) if (response.time >= since) responses.set(id, response);
      } catch {
        // deleted or unreadable: leave it out
      }
    }
    this.readers = readers;
    return [...responses.values()];
  }
}
