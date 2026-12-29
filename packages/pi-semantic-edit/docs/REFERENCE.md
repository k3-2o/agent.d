# Reference

## Input

The tool is `edit` and uses Pi's built-in field set:

| Field | Type | Description |
|---|---|---|
| `path` | `string` | File to edit (relative or absolute; resolved against the session working directory) |
| `edits` | `array` | One or more targeted replacements (below) |

Each edit:

| Field | Type | Description |
|---|---|---|
| `oldText` | `string` | Text to find. Unique in the file unless `replaceAll` is set; no overlap with other `oldText`s in the same call. An empty string seeds an empty file (inserts `newText` at the start) |
| `newText` | `string` | Replacement text |
| `replaceAll` | `boolean` (optional, default `false`) | Replace every occurrence instead of failing on ambiguity |

Multiple edits in one call match against the **original** file, not incrementally.

### Legacy edit shapes

`patch` (aider SEARCH/REPLACE string, pre-0.3.0 sessions), `edits` as a JSON string or single edit object, and top-level `oldText`/`newText` all normalize into `edits[]` before matching.

## Matcher tiers

Tiers run in order; the first hit wins. Every tier returns only text verified to exist in the file.

| Tier | Matches when | Tolerates |
|---|---|---|
| `exact` | `oldText` appears as-is | nothing |
| `normalized` | lines compare equal after trimming, whitespace collapse, escape unescaping, or Unicode folding (NFKC, smart quotes, dashes, NBSP, ligatures, Cyrillic/Greek homoglyphs) | whitespace, indentation, escape, and Unicode drift |
| `fuzzy` | the best window scores ≥ 0.85 similarity with ≥ 3 matched lines, and the winner is unique | changed or paraphrased lines inside blocks of 3+ lines |

Fuzzy rules: windows span the query's line count ±2; at equal similarity the larger window wins; tied best windows refuse. Blocks shorter than 3 lines never go fuzzy.

## Safety behaviors

| Behavior | What it does |
|---|---|
| Uniqueness check | Multi-occurrence (without `replaceAll`) fails with 1-indexed line positions instead of guessing |
| Auto-expand | On ambiguity, grows context until exactly one occurrence is uniquely identifiable; refused if that context still contains a sibling occurrence |
| replaceAll | Skips the ambiguity check; replaces every occurrence; the summary reports the count |
| Actual-substring return | Replacement targets the real file text, not the query; original formatting survives |
| Closest-candidate feedback | No-match reports the nearest real text with a similarity percentage and the differing lines (from the diff for multi-line queries, per-line character ratio for single lines) |
| Coherence warnings | Non-blocking warnings for unbalanced braces and indentation jumps |
| Stale-read guard | Content-absorbing matches on a file changed since the model saw it are refused with changed lines; verbatim and formatting-class matches never are |

## Staleness handling

The tool tracks the file version the model last saw, refreshed by `read` results, its own successful writes, and the `write` tool. An edit is refused only when **all three** hold:

1. The match absorbed **real content drift**, not formatting: a fuzzy-tier match, or an exact match that lands mid-token (e.g. `bbb` inside `bbb-x`).
2. The file's content **changed since the model last saw it** (snapshot mismatch; files too large to snapshot fall back to mtime+size).
3. The changed lines **overlap the matched span**.

Nothing else refuses: byte-exact matches, formatting-class drift, and edits with no snapshot always apply. The refusal quotes the changed lines' current content, so the model can retry without re-reading.

## Error behavior

| Condition | Result |
|---|---|
| No edits in the call, or edit without a path | Validation error |
| File not found / not writable | File error with code |
| Text matches multiple locations (no `replaceAll`) | Ambiguous error with line positions + replaceAll hint |
| Match absorbed content drift and the file changed since the model last read it | Stale-read error with changed lines, nothing written; re-read and retry |
| No match at all | Not-found error with closest candidate |
| Overlapping edits in one call | Overlap error, nothing written |
| Replacement identical to matched text | No-op error, nothing written |

Failed edits never modify the file.

## Install sources

```bash
pi install npm:pi-semantic-edit        # npm registry
pi install git:github.com/k3-2o/pi-semantic-edit@v0.7.0   # pinned git ref
pi install /path/to/checkout           # local directory
```
