# pi-semantic-edit

Drop-in replacement for Pi's built-in `edit`.

Install: `pi install npm:pi-semantic-edit`

- Exact tier: `oldText` matches as-is.
- Normalized tier: tolerates whitespace, escape, and Unicode drift (quotes, dashes, NBSP, ligatures, homoglyphs).
- Fuzzy tier: Myers line-diff over the file; accepts only a unique window at ≥ 0.85 similarity with ≥ 3 matched lines.
- Nothing replaces text that isn't in the file.
- `replaceAll: true` replaces every occurrence in one edit.
- No-match errors quote the closest real text and name the differing lines.
- A match that absorbed content drift on a file changed since the model last saw it is refused with the changed lines.

Aider `patch` blocks still work for old sessions; deprecated.

Docs: [Reference](https://github.com/k3-2o/pi-semantic-edit/blob/main/docs/REFERENCE.md) (contract, tiers, errors) · [Explanation](https://github.com/k3-2o/pi-semantic-edit/blob/main/docs/EXPLANATION.md) (design rationale)

MIT, see [LICENSE](LICENSE).
