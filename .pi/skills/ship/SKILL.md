---
name: ship
description: >-
  Push, PR, and release choreography for agent.d. Use when the user wants to
  push work, open a PR, or cut a release.
---

# ship

## Verify first

`just check` at root. Green or don't claim done. Commits pass the guard hook.

## PR flow

`main` rejects direct pushes (ruleset). So:

1. Branch from `main`, commit there
2. `git push -u origin <branch>`, open PR with `gh pr create`
3. All `check <package>` lanes must go green (~2 min), watch with `gh pr checks`
4. Merge. Delete the branch.

## Release flow

1. Bump the package's `version` in its `package.json`, commit
2. `git tag v<version>`, must match **exactly one** package version or CI refuses
3. `git push origin v<version>`
4. Watch: `gh run view $(gh run list -R k3-2o/agent.d -L 1 --json databaseId -q '.[0].databaseId')`
5. Green run = npm publish + GitHub Release. Done. Never `npm publish` by hand.

## Landmines

- **Adding a package:** after first merge, remind the user: set the trusted
  publisher on npmjs.com (package Settings) and add the `check <name>` lane to
  the branch ruleset. Renaming or deleting a package: its lane must be removed
  too, or merges block forever.
