import { diffLines, type LineDiff } from './diff';
import { REPLACER_CHAIN } from './passes';
import type { ClosestCandidate, MatchResult } from './types';
import { normalizeNewlines } from './utils';

const MIN_MATCH_SIMILARITY = 0.85;
const MIN_MATCHED_LINES = 3;
const MIN_HINT_SIMILARITY = 0.15;

export function findMatch(original: string, oldContent: string): MatchResult | null {
	const orig = normalizeNewlines(original);
	const old = normalizeNewlines(oldContent);

	for (const { name, find } of REPLACER_CHAIN) {
		const actual = find(orig, old);
		if (actual !== null) {
			return { actual, passName: name };
		}
	}
	return fuzzyMatch(orig, old);
}

function fuzzyMatch(orig: string, old: string): MatchResult | null {
	const outcome = diffLines(old, orig);
	if (outcome === null) return null;
	const { best } = outcome;
	if (best.similarity < MIN_MATCH_SIMILARITY) return null;
	if (best.matchedLines < MIN_MATCHED_LINES) return null;
	if (!outcome.isBestUnique) return null;
	const actual = orig.split('\n').slice(best.startLine, best.endLine).join('\n');
	if (!orig.includes(actual)) return null;
	return { actual, passName: 'fuzzy' };
}

export function explainMiss(original: string, oldContent: string): ClosestCandidate | null {
	const expected = normalizeNewlines(oldContent);
	const content = normalizeNewlines(original);
	const outcome = diffLines(expected, content, { allowLongWindows: true });
	if (outcome !== null && outcome.best.similarity >= MIN_HINT_SIMILARITY) {
		return windowHint(content, outcome.best);
	}
	return lineHint(content, expected);
}

function windowHint(content: string, best: LineDiff): ClosestCandidate {
	const lines = content.split('\n');
	return {
		passName: 'closest-candidate',
		similarity: best.similarity,
		candidate: lines.slice(best.startLine, best.endLine).join('\n'),
		startLine: best.startLine + 1,
		endLine: best.endLine,
		lineDiffs: best.changedLines.map((c) => ({
			lineNumber: c.fileLineNumber + 1,
			yours: c.yourLine,
			file: c.fileLine,
		})),
	};
}

function lineHint(content: string, oldContent: string): ClosestCandidate | null {
	const oldLine = oldContent
		.split('\n')
		.find((l) => l.trim().length > 0)
		?.trim();
	if (oldLine === undefined) return null;

	let best: { line: string; number: number; ratio: number } | null = null;
	const lines = content.split('\n');
	for (const [i, line] of lines.entries()) {
		const ratio = charRatio(line.trim(), oldLine);
		if (best === null || ratio > best.ratio) best = { line, number: i, ratio };
	}
	if (best === null || best.ratio < MIN_HINT_SIMILARITY) return null;
	return {
		passName: 'closest-candidate',
		similarity: best.ratio,
		candidate: best.line,
		startLine: best.number + 1,
		endLine: best.number + 1,
		lineDiffs: [{ lineNumber: best.number + 1, yours: oldLine, file: best.line }],
	};
}

function charRatio(a: string, b: string): number {
	if (a.length === 0 && b.length === 0) return 1;
	if (a.length === 0 || b.length === 0) return 0;
	let prev = new Uint32Array(b.length + 1);
	let curr = new Uint32Array(b.length + 1);
	for (let j = 0; j <= b.length; j++) prev[j] = j;
	for (let i = 1; i <= a.length; i++) {
		curr[0] = i;
		for (let j = 1; j <= b.length; j++) {
			curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
		}
		[prev, curr] = [curr, prev];
	}
	return 1 - prev[b.length] / Math.max(a.length, b.length);
}

function findOccurrencePositions(haystack: string, needle: string): number[] {
	const positions: number[] = [];
	let searchPos = 0;
	while (searchPos <= haystack.length) {
		const idx = haystack.indexOf(needle, searchPos);
		if (idx === -1) break;
		positions.push(haystack.slice(0, idx).split('\n').length);
		searchPos = idx + 1;
	}
	return positions;
}

export function reportOccurrences(
	content: string,
	actual: string,
): { count: number; positions: number[]; ambiguous: boolean } {
	const positions = findOccurrencePositions(content, actual);
	return { count: positions.length, positions, ambiguous: positions.length > 1 };
}

export function formatLinePositions(positions: number[]): string {
	return positions.map((n) => `line ${n}`).join(', ');
}
