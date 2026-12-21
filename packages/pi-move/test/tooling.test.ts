import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';

// Tools are built into Bun 1.5 (fmt/lint/check); knip is provided at the
// workspace root. These tests assert the contract.

function runTool(bin: string, args: string[]): { status: number | null; stdout: string } {
	const r = spawnSync('bun', [bin, ...args], { encoding: 'utf8' });
	return { status: r.status, stdout: r.stdout };
}

describe('root toolchain reachable via bun', () => {
	test('bun fmt runs', () => {
		const r = runTool('fmt', ['--version']);
		expect(r.status).toBe(0);
	});

	test('bun lint runs', () => {
		const r = runTool('lint', ['--version']);
		expect(r.status).toBe(0);
	});

	test('no vendor copy remains', () => {
		expect(fs.existsSync('vendor')).toBe(false);
	});

	test('no per-package tool devDeps remain', () => {
		const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
		const dev = pkg.devDependencies ?? {};
		for (const tool of ['oxfmt', 'oxlint', 'typescript', 'knip', 'tsrs']) {
			expect(dev[tool]).toBeUndefined();
		}
	});
});
