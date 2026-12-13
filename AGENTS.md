# AGENTS.md
- Verify with `just check`
- Release: bump the package version inside the release PR. After merge, `git tag v<version>`, `git push origin v<version>`. The tag must match exactly one package's version, on main, or CI refuses. Never run `npm publish` by hand.
- Commit hook (`scripts/pre-commit`) gates fmt, private keys & lint.
- Responses and writeups SHOULD be terse, clear, straight to the point. No preamble, no meta, no padding.
