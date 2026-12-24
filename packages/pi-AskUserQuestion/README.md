# pi-ask-user-question

A pi extension that pauses the agent and interviews the user in the terminal.

## What you get

- One `AskUserQuestion` call batches questions; the dialog answers them one at a time. Options are radio buttons with descriptions, the recommended one is marked, and you can always type your own answer. `multi: true` for checkboxes
- Batched asks end on a review page; `←` re-opens a question to change it

## Install

```bash
pi install .
```

## Development

```bash
just check   # tests, typecheck, lint, fmt
```