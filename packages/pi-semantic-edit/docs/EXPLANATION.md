# Explanation

## The contract

An LLM editing a file describes a change; software applies it. Failures come from two sources: the model emits a malformed or wrong edit, or a well-formed edit does not land (whitespace drift, tabs vs. spaces, a stale view of the file).

A better format fixes only the first; a better matcher fixes the second, and does most of the work in practice.

The tool's input is **Pi's built-in `edits[]` contract**, plus one optional per-edit `replaceAll` field:

- The built-in's prompt guidelines already steer the model to `edits[]`; zero new format to learn. The tool shadows the built-in so completely that the model notices nothing until its edit drifts and tolerance kicks in.
- `replaceAll` is the escape hatch for rename-everywhere edits, with OpenDev (`replace_all`) and OpenCode (`replaceAll`) precedent.
- The aider SEARCH/REPLACE block format is legacy, designed before standardized tool calls. Still accepted (deprecated) so old sessions keep working; not the contract.

## The matcher: three tiers around one diff

The first version ported [OpenDev](https://github.com/opendev-to/opendev)'s ten-pass matcher ([arXiv:2603.05344](https://arxiv.org/abs/2603.05344), Appendix D): ten ordered heuristics, each a hand-tuned approximation of "find the most similar region". They duplicated each other's work, were order-sensitive, and accepted or rejected matches no one could explain after the fact.

The current matcher keeps the port's safety invariant — **every tier returns only text verified to exist in the file; a failed edit is a retry, a wrong edit is a bug** — and replaces the heuristics with three tiers:

1. `exact`: the query appears as-is.
2. `normalized`: lines compare equal after trimming, whitespace collapse, escape unescaping, or Unicode folding (NFKC plus punctuation and Cyrillic/Greek confusable maps — OpenDev had no Unicode handling).
3. `fuzzy`: a line-level Myers diff over candidate windows. The diff that decides acceptance also produces the refusal hints (the differing lines), so the engine has one job, not two.

The fuzzy bar is `similarity ≥ 0.85` with `≥ 3` matched lines, following aider's measurements: that standard absorbs real drift while short blocks — where a wrong match is likeliest — stay strict. Ties refuse: two equally good windows is genuine ambiguity, not a coin flip.

### Our additions

- **Auto-expand.** On ambiguity, grows context until exactly one occurrence is uniquely identifiable; simultaneous uniqueness means genuine ambiguity. If the unique context still contains a sibling occurrence, the uniqueness came from the file edge, not meaning; refuse instead of guessing.
- **replaceAll.** Replaces every occurrence in one edit, skipping the ambiguity error.
- **Coherence warnings.** Non-blocking checks (brace balance, indentation jumps) for edits that applied but structurally broke the file.
- **Stale-read guard.** Refuses only a content-absorbing match (fuzzy tier, or an exact match landing mid-token) whose changed lines overlap the matched span, on a file whose content changed since the model saw it. Unrelated changes and verbatim or formatting-class matches never refuse.

## The failure contract

Every failed edit leaves the file untouched and states **what was found** and **what to do next**: ambiguous gives line positions plus the `replaceAll` hint; not-found gives the closest real text, its similarity, and the differing lines; stale-read gives the changed lines. The goal: the model never drops to a python script or `sed` to apply an edit out of frustration.

## What was deliberately rejected

| Approach | Why not |
|---|---|
| Unified-diff format | `@@` line-number headers are the biggest failure point; models miscount lines |
| Blended scores across candidates | A blended score hides what matched; the winner must be unique and its tier reportable |
| Token fingerprint (identifier-based disambiguation) | Speculative; auto-expand + ambiguity errors cover the narrow case without wrong-location risk |
| AST-scoped anchoring | The model already disambiguates by including a signature line; per-language parsers add fragility for no measured gain |
| Whole-file rewrite format | A second model-facing format reintroduces the format-choice problem; models already have `write` |
| Incremental multi-edit | More failure-prone; the built-in promises non-incremental matching |
| LSP diagnostics feedback | Violates the zero-dependency constraint; heavier than coherence warnings |
| Blanket mtime stale guard | Tried and removed 2026-08-04: forced re-read loops whenever a formatter or git touched a file. Reinstated 0.7.0, evidence-gated (see Stale-read guard above) |

## Sources

- Bui, N. D. Q., "Building Effective AI Coding Agents for the Terminal," arXiv:2603.05344. Lineage of the matcher; §3.4 on absorbing LLM imprecision.
- [opendev-to/opendev](https://github.com/opendev-to/opendev): the Rust reference the first version ported.
- [sst/opencode](https://github.com/sst/opencode): `replaceAll` precedent.
- Pi's built-in `edit` (`packages/coding-agent/src/core/tools/edit.ts`): the `edits[]` contract, legacy coercion, rendering parity.
