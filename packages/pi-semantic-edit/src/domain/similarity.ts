export function similarity(a: string, b: string): number {
	if (a.length === 0 && b.length === 0) return 1.0;
	if (a.length === 0 || b.length === 0) return 0.0;
	return (2.0 * lcsLength(a, b)) / (a.length + b.length);
}

function lcsLength(a: string, b: string): number {
	const m = a.length;
	const n = b.length;

	let prev = Array.from({ length: n + 1 }, () => 0);
	let curr = Array.from({ length: n + 1 }, () => 0);

	for (let i = 1; i <= m; i++) {
		for (let j = 1; j <= n; j++) {
			if (a.charCodeAt(i - 1) === b.charCodeAt(j - 1)) {
				curr[j] = prev[j - 1] + 1;
			} else {
				curr[j] = Math.max(curr[j - 1], prev[j]);
			}
		}
		const tmp = prev;
		prev = curr;
		curr = tmp;
		curr.fill(0);
	}
	return prev[n];
}
