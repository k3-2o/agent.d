# pi-ask-user-question

A pi extension that pauses the agent and interviews the user in the terminal.

## What you get

- Batched questions in one tool call, answered one at a time (`Tab`/`→` next, `←` previous, `↑`/`↓` move, `Enter` select) — navigation loops, so Tab from the last face wraps to the first
- Radio selection with per-option descriptions, a `(Recommended)` badge, and a `Type your own answer` escape hatch that is always appended — scroll onto it and just type; the row itself becomes the input (Enter still works to focus it)
- Multi-select mode (`multi: true` / `multiSelect: true`): `Space` toggles options, shown with checkboxes
- Notes (`n`) attached to a specific choice; submitting the note row and pressing `Enter` on an empty note deletes it
- One canonical `questions[]` contract, answers correlated by `id`
- The answer is painted in place: after the ask completes, the transcript row redraws as the menu with the picked option radio-filled (`◉`) and no separate answer line. Cancelled and skipped asks get a single dim footnote. HTML export renders each renderer once, so exported sessions keep the call-plus-answer layout
- Batched asks finish on a Submit review page listing every question with its chosen answer; `←` from it re-opens any question to reselect before committing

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
  ]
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
