# claude-tasks

VS Code extension: Claude Code sessions as cards, one terminal each, with state and token usage.
`README.md` says what it does and lists what is planned.

## Rules

- No runtime dependencies. Ask before adding a dev dependency.
- Local data only: no network calls, no model calls.
- The session log format is internal to Claude Code; only `src/usage.ts` may know it.
- `src/model.ts`, `src/usage.ts` and `src/system.ts` never import `vscode`, so `node --test` can run them.
- Run programs with `execFile` and an argument list. Text sent to a terminal is quoted or
  checked against a pattern first.
- `media/panel.js` sets text from sessions as text, never as HTML. It sends ids; the extension looks up the rest.

## Gotchas

- The logs repeat one response once per content block, with the same `message.id` and usage.
  Count each id once.
- A session's id changes on `/clear`, so a terminal is matched to its session by process
  ancestry, not by id.
- `@types/vscode` stays at the version in `engines.vscode`, or packaging fails.

## Verify

```bash
npm test && npm run test:host   # test:host opens a VS Code window briefly
```
