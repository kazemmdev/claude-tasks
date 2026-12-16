# Claude Tasks

A VS Code panel for running several Claude Code sessions side by side: one terminal each, with
live state and token usage.

```
● #10 create-order   working · ctx 76k · 210k tokens
◐ #12 add-billing    needs you: input needed · ctx 122k · 340k tokens
○ Fix login          ready · ctx 44k · 95k tokens
```

Unofficial: not affiliated with or endorsed by Anthropic.

Needs VS Code 1.90+, Claude Code on your `PATH`, and macOS or Linux.

## Use

Open the **Claude Tasks** icon in the activity bar.

| Action | What it does |
|---|---|
| **+** | Asks for a name, then starts Claude in a new terminal with its own folder and branch |
| Click a row | Goes to that session's terminal; for a background session, attaches to it |
| Diff icon | Shows the session's uncommitted changes in one diff |
| Folder icon | Opens the folder it works in, for example its worktree |
| Right-click → Stop Session | Asks first, then closes the terminal; files and conversation are kept |
| Filter icon | Switches between this project and all projects |

A notification appears when a session starts waiting for you. On a branch like
`feat/12-add-billing` the row shows `#12 add-billing`; otherwise it shows the session's name.

## Isolated sessions

Each new session gets its own [git worktree](https://code.claude.com/docs/en/worktrees): the folder
`.claude/worktrees/<name>` on the branch `worktree-<name>`. An edit in one session never shows up in
another, and each row's diff shows only that session's changes.

- A worktree starts from your remote's default branch, so uncommitted or unpushed work is not in it.
- It is a fresh checkout: install dependencies there, and list ignored files to copy, such as
  `.env`, in `.worktreeinclude`.
- Closing the terminal keeps the folder and branch. Use the same name again to go back to them.
- Merge the branch, or open a pull request from it, when the work is ready.
- The file explorer keeps showing the folder you opened. Use a row's folder icon to open its
  worktree in a new window.
- Add `.claude/worktrees/` to your `.gitignore`.

Sessions you start yourself with plain `claude` still share the folder they run in. So do new
sessions when `claudeTasks.isolate` is off, or when the project is not a git repository with a commit.

## The numbers

- **ctx**: tokens in the context window at the last response. Set `claudeTasks.contextWindow`
  (for example `200000`) to see a percentage.
- **tokens**: new input plus output, for the session and its subagents. Cached input is left
  out because it costs far less; hover a row for the full split.
- `/clear` starts a new session, so its numbers start from zero.

Everything is read from this computer (`claude agents --json` and the logs in
`~/.claude/projects`). The panel sends nothing and uses no tokens.

## Settings

| Setting | Default | |
|---|---|---|
| `claudeTasks.claudePath` | `claude` | Command or full path |
| `claudeTasks.isolate` | `true` | Own worktree and branch for each new session |
| `claudeTasks.terminalLocation` | `editor` | `editor` tab or terminal `panel` |
| `claudeTasks.contextWindow` | `0` | Tokens; `0` shows a count instead of a percentage |
| `claudeTasks.notify` | `true` | Notify when a session needs you |
| `claudeTasks.refreshSeconds` | `2` | How often to read the state |

## Develop

```bash
npm install
npm test            # unit tests
npm run test:host   # opens a real VS Code briefly, with an empty profile and a fake claude
npm run package     # claude-tasks-<version>.vsix
code --install-extension claude-tasks-1.0.0.vsix
```

Press F5 in VS Code to run it from source.

## Next

- 5-hour and weekly plan limits (only the status line receives them).
- Tokens per subagent (`builder`, `reviewer`, …).
- A warning when a session passes a token limit you set.

## License

[MIT](LICENSE)
