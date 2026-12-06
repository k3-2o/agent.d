# agent.d

Extensions for [pi](https://github.com/badlogic/pi-mono) (the coding agent), one package per directory. 

## Packages

| Package | What it does |
| --- | --- |
| [`pi-ask-user-question`](packages/pi-AskUserQuestion) | Pause and ask the user: options, custom input, timeout |
| [`pi-chrollo`](packages/pi-chrollo) | Search and read past pi sessions |
| [`pi-move`](packages/pi-move) | `/cd`, `/move` — change dirs, relocate sessions |
| [`pi-repl-py`](packages/pi-repl-py) | Persistent Python REPL (ipykernel) as a tool |
| [`pi-secrets`](packages/pi-secrets) | Obfuscates credentials before they reach the provider |
| [`pi-semantic-edit`](packages/pi-semantic-edit) | Fuzzy-match edit tool, replaces built-in edit |
| [`pi-shake`](packages/pi-shake) | Elides heavy context via `context_edit` overlays |
| [`pi-wsearch`](packages/pi-wsearch) | WebSearch + WebFetch tools |

## Use

```sh
pi install npm:<package>            # add to settings
pi -e npm:<package>                 # try once, no install
pi list                           # show installed
```

## Develop

Bun workspace. All checks per package: `just check` (fmt, lint, knip, types, test).

```sh
bun install
just check          # root: every package
cd packages/<name>  # or one package
```

Commits are gated by `scripts/pre-commit` (fmt, private keys, actionlint). Install it:

```sh
cp scripts/pre-commit .git/hooks/pre-commit && chmod +x .git/hooks/pre-commit
```

Releases: tag `v<version>` matching a package's version; CI re-checks and publishes with provenance. Dependency updates: Renovate, grouped weekly.

Monorepo merged with [frankenstein](https://github.com/k3-2o/frankenstein).
