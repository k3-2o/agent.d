# AGENTS.md

- Verify with `just check`; root for all packages, `packages/<name>/` for one. Green or don't claim done.
- Bun workspace: `bun install`, not npm.
- Release: bump the package version, commit, `git tag v<version>`, `git push --tags`. The tag must match exactly one package's version. CI re-runs `just check`, publishes to npm with provenance, cuts the GitHub Release. Never run `npm publish` by hand.
- Commit hook (`scripts/pre-commit`) gates fmt, private keys, workflow lint.
- Edit files with edit tools, never bash.
