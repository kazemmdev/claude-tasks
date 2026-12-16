# Changelog

## Unreleased

- Each new session gets its own git worktree and branch, so sessions no longer share uncommitted
  changes. Turn it off with `claudeTasks.isolate`.
- Worktrees inside the main checkout are no longer listed among its changes.

## 1.0.0

- Sessions view with live state, context size and tokens per session, subagents included.
- Start a session in its own terminal, switch to it with a click, stop it.
- Show a session's uncommitted changes as one diff; open its folder.
- Notification, badge and status bar count when a session needs you.
