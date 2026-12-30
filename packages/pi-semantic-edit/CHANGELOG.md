# Changelog

## [0.8.0] - 2026-12-30

**Breaking:**

- Removed aider `patch` input (SEARCH/REPLACE blocks). `patch` arguments now fail as validation errors; wrap ahead of time or use `edits[]`.

**Added:**

- Replaced the 10-pass matcher with a three-tier matcher: exact, normalized, and a fuzzy Myers line-diff tier (≥ 0.85 similarity, ≥ 3 matched lines, unique window).
- Fuzzy matching now treats string and comment *contents* as inert (token fingerprints), so string/comment-only drift applies instead of refusing.
- Added `replaceAll` per edit: replaces every occurrence in one edit.
- No-op edits in a batch are skipped instead of failing the whole call.

**Changed:**

- Not-found refusals now name the whole target region when the block grew beyond the query (anchor-derived hints).

**Fixed:**

- Fuzzy misses on large files no longer take tens of seconds (per-window counting filter; 2k-line miss ~9ms).
- Whitespace-only drift crossing a token boundary on a stale file is no longer wrongly refused by the stale-read guard.