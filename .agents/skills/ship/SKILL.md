---
name: ship
description: >-
  Push, PR, and release choreography for agent.d. Use when the user wants to
  push work, open a PR, or cut a release.
---

# ship

Restricted by the branch ruleset: main rejects direct pushes. Obey it and PR.

## Verify first

`just check`, bare, from the package dir and repo root.

## PR flow

Never push to main. Branch, commit, PR, then stop:

1. MUST Branch from `main`
2. `git push -u origin <branch>`, open PR with `gh pr create`
3. `gh pr checks` must go green, then stop. repo author merges.
4. Once merge is confirmed: delete the branch.

## Release flow

1. `bun scripts/release.mjs` — dry run: per package, changes since its last tag, proposed version, collisions. You approve every suggestion; fix blocked entries before moving on.
2. `bun scripts/release.mjs --apply` — writes the bumps onto a `release/<date>` branch. PR it like any change; never push main.
3. The author merges. On the user's go, on main: `bun scripts/release.mjs --tag [name=version...]` — verifies the queue, then pushes one tag at a time, watching each CI run. It halts on failure; you diagnose before the next attempt. No args = every untagged version.
4. Green run = npm publish + GitHub Release. Check the version went live before the next tag. Never `npm publish` by hand.

## Landmines

- **Adding a package:** after first merge, remind the user: set the trusted
  publisher on npmjs.com (package Settings) and add the `check <name>` lane to
  the branch ruleset. Renaming or deleting a package: its lane must be removed
  too, or merges block forever.

Tags follow their own sequence, not package versions.
