<img src="media/icon.png" alt="" width="96">

# Claude Tasks

Run several Claude Code sessions side by side in VS Code: one terminal each, with live state and
token usage in a single panel.

```
┃ #12 add-billing
┃ ● needs you: input needed
┃ ⎇ feat/12-add-billing ↑2
┃ 3 files changed +200 −47 · 2 commits
┃ Context 122k   Tokens 340k
┃ [ Terminal ]  [ Changes ]  [ i ]
```

- **See who is waiting.** Each card is colored by state, and sessions that need you come first. You get a notification, a badge and a status bar count when a session
  needs you.
- **Jump to it.** Click a card to go to that session's terminal.
- **Review its work.** Each card shows the branch, changed files, lines and commits. Open the changes as
  one diff.
- **Watch the tokens.** Each card shows context size and tokens used, subagents included.
- **Stay local.** The panel makes no network or model calls, so it uses no tokens itself.

Unofficial: not affiliated with or endorsed by Anthropic.

## Install

You need:

- VS Code 1.90 or later
- [Claude Code](https://code.claude.com/docs), with `claude` on your `PATH`
- macOS, Linux or Windows
- Git, for diffs and worktrees

Install **Claude Tasks** from the Extensions view, or run:

```bash
code --install-extension kazemmdev.claude-tasks
```

Or build and install from source:

```bash
git clone https://github.com/kazemmdev/claude-tasks.git
cd claude-tasks
npm install
npm run package
code --install-extension claude-tasks-*.vsix
```

## Get started

1. Open your project folder. The extension stays off until you trust the workspace.
2. Click the **Claude Tasks** icon in the activity bar.
3. Click **New session** to start Claude in a new terminal. Repeat for each task.

Sessions you started yourself with `claude` show up too.

## Use

| Action | What it does |
|---|---|
| **New session** | Starts Claude in the project's main checkout, even if you have a worktree open |
| **Overview** (the chart button next to it) | Opens an overlay with how many sessions need you, work or are ready, and your token usage. See [The numbers](#the-numbers) |
| Click a card, or **Terminal** | Goes to the session's terminal, or attaches to a background session |
| **Changes** | Shows uncommitted changes, untracked files included, in one diff |
| **Details** (the **i** button) | Opens an overlay with the changed files, commits, token split and the actions below |
| Details → a file | Shows that file's diff |
| Details → **Folder** | Opens the folder the session works in, for example its worktree |
| Details → **GitHub** | Opens the branch on github.com in your browser, once it is pushed |
| Details → **Stop** | Asks first, then stops it and discards its changes, or keeps them if you choose so. See [Isolated sessions](#isolated-sessions) |
| Filter icon | Switches between this project and all projects |

A session running in a terminal outside this VS Code window is listed, but you can only open or
stop it where it runs.

### States

| State                 | Meaning                                                     |
| --------------------- | ----------------------------------------------------------- |
| working               | Claude is busy                                              |
| needs you             | Waiting for you, with the reason when Claude Code gives one |
| ready                 | Idle, ready for your next message                           |
| done, failed, stopped | How a background session ended                              |

### Card names

On a branch like `feat/12-add-billing` the card shows `#12 add-billing`. Otherwise it shows the
session's name.

## Isolated sessions

Each new session gets its own [git worktree](https://code.claude.com/docs/en/worktrees): the folder
`.claude/worktrees/<name>` on a branch named `<type>/<name>`. An edit in one session never shows up in
another, and each card's diff shows only that session's changes.

- The type comes from the first word of the name you give, and is `feat` without one:

  | You type | Branch |
  |---|---|
  | `add billing` | `feat/add-billing` |
  | `fix login redirect` or `fix: login redirect` | `fix/login-redirect` |
  | `docs/install steps` | `docs/install-steps` |

  Also: `feature`, `bugfix`, `hotfix`, `refactor`, `perf`, `doc`, `test`, `ci`, `build`, `chore`, `style`, `revert`.
- Claude Code creates the branch as `worktree-<name>`; it is renamed when the session starts. If you leave the
  name empty, Claude Code picks one and the branch keeps that form.
- A worktree starts from your remote's default branch, so uncommitted or unpushed work is not in it.
- It is a fresh checkout: install dependencies there, and list ignored files to copy, such as
  `.env`, in `.worktreeinclude`.
- **Stop and Discard** deletes the folder and its own branch, uncommitted changes and
  commits included. Any other branch, and what you pushed, stays.
- **Stop and Keep Changes**, or closing the terminal, keeps the folder and branch. Use the same name again to go back to them.
- Merge the branch, or open a pull request from it, when the work is ready.
- The file explorer keeps showing the folder you opened. Use **Details → Folder** to open its
  worktree in a new window.
- Add `.claude/worktrees/` to your `.gitignore`.

Sessions you start yourself with plain `claude` still share the folder they run in. So do new
sessions when `claudeTasks.isolate` is off, or when the project is not a git repository with a commit. Stopping
one of these leaves the files as they are, because its changes cannot be told apart from yours.

## The numbers

- **ctx**: tokens in the context window at the last response. Set `claudeTasks.contextWindow` to
  see a percentage.
- **tokens**: new input plus output, for the session and its subagents. Cached input is left out
  because it costs far less. Open the details for the full split.

- **files and lines**: uncommitted changes, untracked files included.
- **commits**: commits that the remote's default branch does not have. `↑` and `↓` count commits to push
  and to pull, as of the last fetch.

- **Overview**: all projects on this computer, ended sessions and subagents included. Totals for today, 7 and 30
  days, a bar for each of the last 7 days, and the split by model. It counts what is still in the logs, and Claude
  Code deletes old ones. Your plan's limits are not in it.

`/clear` starts a new session, so its token numbers start from zero. Changes are read every few seconds
while the panel is open.

## Settings

| Setting                        | Default  | What it does                                                                              |
| ------------------------------ | -------- | ----------------------------------------------------------------------------------------- |
| `claudeTasks.claudePath`       | `claude` | The Claude Code command, or its full path                                                 |
| `claudeTasks.isolate`          | `true`   | Gives each new session its own git worktree and branch                                    |
| `claudeTasks.terminalLocation` | `editor` | Opens sessions in an `editor` tab or the terminal `panel`                                 |
| `claudeTasks.contextWindow`    | `0`      | Context window in tokens, for example `200000`; `0` shows a count instead of a percentage |
| `claudeTasks.notify`           | `true`   | Notifies you when a session needs you                                                     |
| `claudeTasks.refreshSeconds`   | `2`      | Seconds between updates, at least 1                                                       |

## Troubleshooting

- **"Claude Code was not found"**: set `claudeTasks.claudePath` to the output of `which claude`. On Windows, set it
  to the full path of `claude.exe`; an npm install is found by itself.
- **A session is missing**: click the filter icon to show all projects.
- **No token counts**: they appear once the session has a log. The log format is internal to Claude
  Code, so a new release can break them; if so, please
  [open an issue](https://github.com/kazemmdev/claude-tasks/issues).
- **The diff does not open**: turn on VS Code's built-in Git extension.

## Privacy

Everything is read from your computer: session state from `claude agents --json`, changes
from `git`, and token usage from the logs in `~/.claude/projects` (or under `CLAUDE_CONFIG_DIR`, if set). The panel sends
nothing. The GitHub button only opens a page in your browser.

## Develop

Press F5 in VS Code to run the extension from source.

```bash
npm test            # unit tests
npm run test:host   # opens a real VS Code briefly, with an empty profile and a fake claude
npm run package     # builds claude-tasks-<version>.vsix
```

## Planned

- 5-hour and weekly plan limits (only the status line receives them).
- Tokens per subagent (`builder`, `reviewer`, …).
- A warning when a session passes a token limit you set.

See the [changelog](CHANGELOG.md) for what has shipped.

## License

[MIT](LICENSE)
