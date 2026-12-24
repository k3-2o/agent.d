import { expect } from 'bun:test';
import type { ThemeLike } from '../../src/ui/rows.ts';

export function makeTheme(): ThemeLike {
	return {
		fg: (color, s) => `\x1b[38;5;${color.length % 256}m${s}\x1b[0m`,
		bg: (color, s) => `\x1b[48;5;${color.length % 256}m${s}\x1b[0m`,
	};
}

export function stripAnsi(s: string): string {
	return (
		s
			// eslint-disable-next-line no-control-regex -- stripping ANSI codes in test output
			.replace(/\x1b\[[0-9;]*m/g, '')
			// eslint-disable-next-line no-control-regex -- stripping fake-theme tag opens
			.replace(/\x1b\[[a-z/][^\]]*\]/g, '')
			// eslint-disable-next-line no-control-regex -- stripping the OSC cursor marker
			.replace(/\x1b_[^\x07]*\x07/g, '')
			// eslint-disable-next-line no-control-regex -- stray ESC leaders
			.replace(/\x1b/g, '')
	);
}

const LEFT = /[\u256d\u2502\u2570]/;
const RIGHT = /[\u256e\u2502\u256f]/;

export function assertBordered(lines: string[], width: number): void {
	expect(lines.length).toBeGreaterThan(0);
	for (const [i, line] of lines.entries()) {
		expect(line, `line ${i} left edge`).toMatch(LEFT);
		expect(line, `line ${i} right edge`).toMatch(RIGHT);
		expect(stripAnsi(line).length, `line ${i} total width`).toBeLessThanOrEqual(width);
	}
}
