interface LineChange {
	kind: 'insert' | 'delete' | 'replace';
	fileLineNumber: number;
	yourLine: string;
	fileLine: string;
}

export interface LineDiff {
	similarity: number;
	startLine: number;
	endLine: number;
	matchedLines: number;
	changedLines: LineChange[];
}

export interface BestLineDiff {
	best: LineDiff;
	isBestUnique: boolean;
}

const WINDOW_SLACK = 2;
const SIMILARITY_EPSILON = 1e-9;

export function diffLines(
	oldText: string,
	fileContent: string,
	opts?: { allowLongWindows?: boolean },
): BestLineDiff | null {
	if (oldText.length === 0) return null;
	const yourLines = oldText.split('\n');
	const fileLines = fileContent.split('\n');
	const minWindow = Math.max(1, yourLines.length - WINDOW_SLACK);
	if (fileLines.length < minWindow) return null;

	const yourFp = yourLines.map(tokenFingerprint);
	const fileFp = fileLines.map(tokenFingerprint);
	const yourSet = new Set(yourFp.filter((fp) => fp.length > 0));
	if (yourSet.size === 0) return null;

	const ctx: DiffContext = { yourFp, fileFp, yourLines, fileLines, yourLen: yourLines.length };
	const span = opts?.allowLongWindows ? anchorSpan(yourFp, fileFp, fileLines.length) : null;
	const slack = span
		? Math.max(WINDOW_SLACK, Math.min(span.end - span.start - yourLines.length, yourLines.length))
		: WINDOW_SLACK;

	const matchedPrefix = new Int32Array(fileFp.length + 1);
	for (let i = 0; i < fileFp.length; i++) {
		matchedPrefix[i + 1] = matchedPrefix[i] + (yourSet.has(fileFp[i]) ? 1 : 0);
	}

	let best: LineDiff | null = null;
	let tieCount = 0;
	for (let start = 0; start < fileLines.length; start++) {
		const maxWindow = Math.min(fileLines.length - start, yourLines.length + slack);
		for (let window = minWindow; window <= maxWindow; window++) {
			const upperBound = matchedPrefix[start + window] - matchedPrefix[start];
			const ubRatio = upperBound / Math.max(yourLines.length, window);
			if (best !== null && ubRatio < best.similarity) continue;
			if (best !== null && best.similarity === 0 && upperBound === 0) continue;
			const candidate = diffWindow(ctx, start, window);
			if (best === null || isBetterWindow(candidate, best)) {
				best = candidate;
				tieCount = 1;
			} else if (isTiedWindow(candidate, best)) {
				tieCount++;
			}
		}
	}
	if (best === null) return null;
	if (span && best && span.start <= best.startLine && span.end >= best.endLine) {
		best = diffWindow(ctx, span.start, span.end - span.start);
	}
	return { best, isBestUnique: tieCount === 1 };
}

interface DiffContext {
	yourFp: string[];
	fileFp: string[];
	yourLines: string[];
	fileLines: string[];
	yourLen: number;
}

function anchorSpan(yourFp: string[], fileFp: string[], fileLen: number): { start: number; end: number } | null {
	const index = new Map<string, number[]>();
	for (let f = 0; f < fileFp.length; f++) {
		const fp = fileFp[f];
		if (fp.length === 0) continue;
		const list = index.get(fp);
		if (list) list.push(f);
		else index.set(fp, [f]);
	}
	let minPhase = Infinity;
	let maxPhase = -Infinity;
	let count = 0;
	for (let i = 0; i < yourFp.length; i++) {
		const fp = yourFp[i];
		if (fp.length === 0) continue;
		const positions = index.get(fp);
		if (!positions) continue;
		for (const f of positions) {
			const phase = f - i;
			if (phase < minPhase) minPhase = phase;
			if (phase > maxPhase) maxPhase = phase;
			if (++count > 10000) return null;
		}
	}
	if (minPhase === Infinity) return null;
	const end = Math.min(maxPhase + yourFp.length, fileLen);
	if (end - minPhase <= yourFp.length + WINDOW_SLACK) return null;
	return { start: Math.max(0, minPhase), end };
}

function windowSize(diff: LineDiff): number {
	return diff.endLine - diff.startLine;
}

function isBetterWindow(candidate: LineDiff, best: LineDiff): boolean {
	if (candidate.similarity > best.similarity + SIMILARITY_EPSILON) return true;
	if (Math.abs(candidate.similarity - best.similarity) > SIMILARITY_EPSILON) return false;
	return windowSize(candidate) > windowSize(best);
}

function isTiedWindow(candidate: LineDiff, best: LineDiff): boolean {
	if (Math.abs(candidate.similarity - best.similarity) > SIMILARITY_EPSILON) return false;
	return windowSize(candidate) === windowSize(best);
}

function diffWindow(ctx: DiffContext, start: number, window: number): LineDiff {
	const fileWindow = ctx.fileFp.slice(start, start + window);
	const ops = diffOps(ctx.yourFp, fileWindow);
	const changedLines = collectChanges(ops, ctx.yourLines, ctx.fileLines.slice(start, start + window), start);
	const matched = ops.filter((op) => op.kind === 'equal').length;
	const similarity = matched / Math.max(ctx.yourLen, window);
	return { similarity, startLine: start, endLine: start + window, matchedLines: matched, changedLines };
}

interface DiffOp {
	kind: 'equal' | 'insert' | 'delete';
	yourIndex: number;
	fileIndex: number;
}

export function tokenFingerprint(line: string): string {
	return line
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/\/\/.*$/g, '')
		.replace(/(["'`])(?:\\.|(?!\1)[^\\\n])*\1/g, '<s>')
		.replace(/\s+/g, ' ')
		.trim();
}

function sameLine(a: string, b: string): boolean {
	return a === b;
}

function diffOps(yourFp: string[], fileWindowFp: string[]): DiffOp[] {
	const n = yourFp.length;
	const m = fileWindowFp.length;
	const maxDistance = n + m;
	if (maxDistance === 0) return [];
	const offset = maxDistance;
	const trace: Int32Array[] = [];
	const v = new Int32Array(2 * maxDistance + 1);
	for (let d = 0; d <= maxDistance; d++) {
		trace.push(v.slice());
		for (let k = -d; k <= d; k += 2) {
			let x: number;
			if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) {
				x = v[offset + k + 1];
			} else {
				x = v[offset + k - 1] + 1;
			}
			let y = x - k;
			while (x < n && y < m && sameLine(yourFp[x], fileWindowFp[y])) {
				x++;
				y++;
			}
			v[offset + k] = x;
			if (x >= n && y >= m) {
				return backtrack(trace, offset, yourFp, fileWindowFp);
			}
		}
	}
	throw new Error('myers diff failed to terminate');
}

function backtrack(trace: Int32Array[], offset: number, yourFp: string[], fileWindowFp: string[]): DiffOp[] {
	let x = yourFp.length;
	let y = fileWindowFp.length;
	const ops: DiffOp[] = [];
	for (let d = trace.length - 1; d >= 0; d--) {
		const v = trace[d];
		const k = x - y;
		let prevK: number;
		if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) {
			prevK = k + 1;
		} else {
			prevK = k - 1;
		}
		const prevX = v[offset + prevK];
		const prevY = prevX - prevK;
		while (x > prevX && y > prevY) {
			x--;
			y--;
			ops.unshift({ kind: 'equal', yourIndex: x, fileIndex: y });
		}
		if (d > 0) {
			if (x === prevX) {
				y--;
				ops.unshift({ kind: 'insert', yourIndex: x, fileIndex: y });
			} else {
				x--;
				ops.unshift({ kind: 'delete', yourIndex: x, fileIndex: y });
			}
		}
	}
	return ops;
}

function collectChanges(ops: DiffOp[], yourLines: string[], fileWindow: string[], start: number): LineChange[] {
	const changes: LineChange[] = [];
	let i = 0;
	while (i < ops.length) {
		const op = ops[i];
		if (op.kind === 'equal') {
			i++;
			continue;
		}
		if (op.kind === 'delete') {
			const next = ops[i + 1];
			if (next && next.kind === 'insert') {
				changes.push({
					kind: 'replace',
					fileLineNumber: start + next.fileIndex,
					yourLine: yourLines[op.yourIndex],
					fileLine: fileWindow[next.fileIndex],
				});
				i += 2;
				continue;
			}
			changes.push({
				kind: 'delete',
				fileLineNumber: start + op.fileIndex,
				yourLine: yourLines[op.yourIndex],
				fileLine: '',
			});
			i++;
			continue;
		}
		changes.push({
			kind: 'insert',
			fileLineNumber: start + op.fileIndex,
			yourLine: '',
			fileLine: fileWindow[op.fileIndex],
		});
		i++;
	}
	return changes;
}
