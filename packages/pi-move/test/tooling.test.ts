import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';

// Tools are provided once at the workspace root (see root package.json pins);
// each package just invokes them via bunx. These tests assert the contract.

function runTool(bin: string, args: string[]): { status: number | null; stdout: string } {
	const r = spawnSync('bunx', [bin, ...args], { encoding: 'utf8' });
	return { status: r.status, stdout: r.stdout };
}

describe('root toolchain reachable via bunx', () => {
	test('oxfmt runs', () => {
		const r = runTool('oxfmt', ['--version']);
		expect(r.status).toBe(0);
		expect(r.stdout).toContain('0.');
	});

	test('oxlint runs', () => {
		const r = runTool('oxlint', ['--version']);
		expect(r.status).toBe(0);
		expect(r.stdout).toContain('1.');
	});

	test('no vendor copy remains', () => {
		expect(fs.existsSync('vendor')).toBe(false);
	});

	test('no per-package tool devDeps remain', () => {
		const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
		const dev = pkg.devDependencies ?? {};
		for (const tool of ['oxfmt', 'oxlint', 'typescript', 'knip']) {
			expect(dev[tool]).toBeUndefined();
		}
	});
});
