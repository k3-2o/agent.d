# pi-ask-user-question

A pi extension that pauses the agent and interviews the user in the terminal.

## What you get

- Batched questions in one tool call, answered one at a time (`Tab`/`→` next, `Shift+Tab`/`←` previous, `↑`/`↓` move, `Enter` select)
- Radio selection with per-option descriptions, a `(Recommended)` badge, and a `Type custom instruction...` escape hatch that is always appended
- Multi-select mode (`multi: true` / `multiSelect: true`): `Space` toggles options, shown with checkboxes
- Notes (`n`) attached to a specific choice; submitting the note row and pressing `Enter` on an empty note deletes it
- Optional inactivity `timeoutSeconds` that auto-selects the recommended option and flags the answer as not-a-user-choice. **Every question must declare `recommended` when a timeout is set** — otherwise the ask is rejected, because silently picking the first option would be a wrong answer
- One canonical `questions[]` contract, answers correlated by `id`
- The answer is painted in place: after the ask completes, the transcript row redraws as the menu with the picked option radio-filled (`◉`) and no separate answer line. Cancelled, skipped, and timeout get a single dim footnote. HTML export renders each renderer once, so exported sessions keep the call-plus-answer layout

## Install

```bash
pi install .
```

or point the extensions dir at this repo's `index.ts`. Loads as a pi package via the `pi.extensions` field.

## Tool use

```json
{
  "questions": [
    {
      "id": "storage",
      "question": "Which database should we use?",
      "header": "Architecture Decision",
      "options": [
        { "label": "SQLite", "description": "Zero-ops, single file" },
        { "label": "Postgres", "description": "Heavier but production-grade" }
      ],
      "recommended": 0
    }
  ],
  "timeoutSeconds": 60
}
```

Never include the custom-instruction option yourself; the dialog always appends it. Multi-select is opt-in via `multi: true` (or the Claude Code alias `multiSelect: true`); without it, one choice per question. Options are `{ label, description? }` only; a `Recommended` suffix in a label is rejected so the badge cannot be spoofed.

## Development

```bash
bun install
bun test            # behavior tests, stub-driven dialog
bun test --coverage # coverage report
bun run typecheck   # tsc --noEmit
bun run lint        # oxlint
bun run fmt         # oxfmt --write
bun run fmt:check   # oxfmt --check
bun run knip        # unused exports / dependencies
```
