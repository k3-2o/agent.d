import { describe, expect, test, beforeAll, afterAll, jest } from 'bun:test';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { prefetchDirectory, probeDirectory } from '../src/fs/cache.ts';

let root: string;

beforeAll(() => {
	root = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-move-cache-'));
});

afterAll(() => {
	fs.rmSync(root, { recursive: true, force: true });
});

describe('probeDirectory', () => {
	test('reports dir, file, and missing states', () => {
		const dir = path.join(root, 'states-dir');
		const file = path.join(root, 'states-file');
		fs.mkdirSync(dir);
		fs.writeFileSync(file, '');
		expect(probeDirectory(dir)).toBe('dir');
		expect(probeDirectory(file)).toBe('not-dir');
		expect(probeDirectory(path.join(root, 'states-nope'))).toBe('missing');
	});

	test('finds a directory created after the parent listing was cached', () => {
		const parent = path.join(root, 'fresh-parent');
		fs.mkdirSync(parent);
		prefetchDirectory(parent);
		const fresh = path.join(parent, 'fresh-child');
		fs.mkdirSync(fresh);
		expect(probeDirectory(fresh)).toBe('dir');
	});

	test('does not trust a stale parent listing', () => {
		jest.useFakeTimers();
		try {
			jest.setSystemTime(new Date(0));
			const parent = path.join(root, 'stale-parent');
			const gone = path.join(parent, 'gone-child');
			fs.mkdirSync(gone, { recursive: true });
			prefetchDirectory(parent);
			fs.rmSync(gone, { recursive: true, force: true });
			jest.advanceTimersByTime(501);
			expect(probeDirectory(gone)).toBe('missing');
		} finally {
			jest.useRealTimers();
		}
	});
});
