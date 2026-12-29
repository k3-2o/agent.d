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

export function diffLines(oldText: string, fileContent: string): BestLineDiff | null {
	if (oldText.length === 0) return null;
	const yourLines = oldText.split('\n');
	const fileLines = fileContent.split('\n');
	const minWindow = Math.max(1, yourLines.length - WINDOW_SLACK);
	if (fileLines.length < minWindow) return null;

	let best: LineDiff | null = null;
	let tieCount = 0;
	for (let start = 0; start < fileLines.length; start++) {
		const maxWindow = Math.min(fileLines.length - start, yourLines.length + WINDOW_SLACK);
		for (let window = minWindow; window <= maxWindow; window++) {
			const candidate = diffWindow(yourLines, fileLines, start, window);
			if (best === null || isBetterWindow(candidate, best)) {
				best = candidate;
				tieCount = 1;
			} else if (isTiedWindow(candidate, best)) {
				tieCount++;
			}
		}
	}
	if (best === null) return null;
	return { best, isBestUnique: tieCount === 1 };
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

function diffWindow(yourLines: string[], fileLines: string[], start: number, window: number): LineDiff {
	const fileWindow = fileLines.slice(start, start + window);
	const ops = diffOps(yourLines, fileWindow);
	const changedLines = collectChanges(ops, yourLines, fileWindow, start);
	const matched = ops.filter((op) => op.kind === 'equal').length;
	const similarity = matched / Math.max(yourLines.length, window);
	return { similarity, startLine: start, endLine: start + window, matchedLines: matched, changedLines };
}

interface DiffOp {
	kind: 'equal' | 'insert' | 'delete';
	yourIndex: number;
	fileIndex: number;
}

function sameLine(a: string, b: string): boolean {
	return a.trim() === b.trim();
}

function diffOps(yourLines: string[], fileWindow: string[]): DiffOp[] {
	const n = yourLines.length;
	const m = fileWindow.length;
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
			while (x < n && y < m && sameLine(yourLines[x], fileWindow[y])) {
				x++;
				y++;
			}
			v[offset + k] = x;
			if (x >= n && y >= m) {
				return backtrack(trace, offset, yourLines, fileWindow);
			}
		}
	}
	throw new Error('myers diff failed to terminate');
}

function backtrack(trace: Int32Array[], offset: number, yourLines: string[], fileWindow: string[]): DiffOp[] {
	let x = yourLines.length;
	let y = fileWindow.length;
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
