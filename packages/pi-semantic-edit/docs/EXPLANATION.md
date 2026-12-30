# Explanation

The tool takes Pi's built-in `edits[]` contract (plus `replaceAll`) and applies it with a matcher that tolerates what the built-in refuses.

## Matcher

Three tiers; first hit wins; every tier returns only text verified to exist in the file.

1. **exact** — `oldText` as-is.
2. **normalized** — lines equal after trimming, whitespace collapse, escape unescaping (incl. `\X` diff artifacts), Unicode folding.
3. **fuzzy** — line-level Myers over windows (±2 lines); accepts a unique window ≥ 0.85 similar with ≥ 3 matched lines; ties refuse.

Fuzzy details:

- **Structural equality.** `tokenFingerprint` strips string/comment contents, keeps code tokens, so string-only drift is free and structure drift is not.
- **Counting filter.** Prefix sums give each window's max possible matches in O(1); windows that can't beat the best skip Myers (Ukkonen 1992). 90s → 9ms on a 2k-line miss.
- **Diff is the hint.** The alignment names the differing lines; refusals extend to the anchor-defined region when the block grew.

## Safety

Verbatim returns only; uniqueness + auto-expand before apply; stale-read guard refuses content-absorbing matches on files changed since the model's read (never formatting-class or verbatim).

## Measured

llm-patch corpus, 337 real diffs: 24 success (7.1%) vs aider-family 8 (2.4%); success/apply 14.6% vs 3.0%. Their higher apply rate is force-apply — nearly all of it fails their own verification; the two clean exceptions were fabricated-context diffs we refuse by design.

## Rejected

Unified diffs (`@@` headers), char-level matching (bitap/dmp: 4.9%), affine metric (no corpus evidence), Damerau (would accept reordering), AST anchoring / tree-sitter (zero-dep), MinHash / suffix trees / q-gram pre-index (redundant), whole-file rewrite, incremental multi-edit, LSP feedback (zero-dep), blanket mtime guard (removed: re-read loops).

## Sources

Myers O(ND) diff; Ukkonen q-gram counting filter; aider Exercism thresholds; llm-patch corpus; git diffcore-delta (chunk identity); Pi's built-in edit (contract).