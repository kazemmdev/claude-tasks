# Changelog

## Unreleased

- Works on Windows: finds a Claude Code installed with npm, matches sessions to projects and terminals.

## 1.0.0

- Sessions view with live state, context size and tokens per session, subagents included.
- Start a session in its own terminal, switch to it with a click, stop it.
- Show a session's uncommitted changes as one diff; open its folder.
- Notification, badge and status bar count when a session needs you.
- Overview: a button next to **New session** shows your sessions by state and the tokens of all projects, by period,
  day and model.
- A named session's branch is called `feat/add-billing` or `fix/login` instead of `worktree-add-billing`.
- Stopping a session that has its own worktree can discard its changes: the folder and its branch are deleted,
  and it leaves the Source Control view.
- Sessions are cards now, colored by state, with larger buttons. Those that need you come first.
- Each card shows its branch, changed files, added and removed lines, commits, and commits to push or pull.
- A details overlay lists the changed files, commits and token split. Click a file for its diff.
- Open a session's pushed branch on GitHub.
- Expanded README: install and first steps, what each state means, troubleshooting and privacy.
