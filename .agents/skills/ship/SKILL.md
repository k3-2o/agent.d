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

1. MUST Bump the package's `version` in its `package.json` inside the release PR
2. `git tag v<version>`, must match **exactly one** package version or CI refuses
3. `git push origin v<version>`
4. Watch: `gh run view $(gh run list -R k3-2o/agent.d -L 1 --json databaseId -q '.[0].databaseId')`
5. Green run = npm publish + GitHub Release. Done. Never `npm publish` by hand.

## Landmines

- **Adding a package:** after first merge, remind the user: set the trusted
  publisher on npmjs.com (package Settings) and add the `check <name>` lane to
  the branch ruleset. Renaming or deleting a package: its lane must be removed
  too, or merges block forever.

Tags follow their own sequence, not package versions.
