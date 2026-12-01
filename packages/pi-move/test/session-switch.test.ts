import { afterEach, describe, expect, test } from 'bun:test';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { SessionManager, type ExtensionCommandContext } from '@earendil-works/pi-coding-agent';
import { switchToFreshSession } from '../src/session/switch.ts';

let root: string | undefined;

afterEach(() => {
	if (root) fs.rmSync(root, { recursive: true, force: true });
	root = undefined;
});

async function switchFreshSession(outcome: 'success' | 'cancel' | 'fail') {
	root = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-move-switch-'));
	const targetDir = path.join(root, 'target');
	const sessionDir = path.join(root, 'sessions');
	fs.mkdirSync(targetDir);
	fs.mkdirSync(sessionDir);
	let switchedFile: string | undefined;
	let callbackCount = 0;
	const ctx = {
		sessionManager: { constructor: SessionManager },
		ui: { notify: () => {} },
		switchSession: async (file: string, options: { withSession(ctx: unknown): Promise<void> }) => {
			switchedFile = file;
			if (outcome === 'fail') throw new Error('switch failed');
			if (outcome === 'cancel') return { cancelled: true };
			await options.withSession({});
			return { cancelled: false };
		},
	} as unknown as ExtensionCommandContext;
	const result = await switchToFreshSession(targetDir, ctx, { sessionDir }, async () => {
		callbackCount++;
		if (outcome === 'success') throw new Error('notification failed');
	});
	return { callbackCount, result, switchedFile };
}

describe('switchToFreshSession', () => {
	test('a post-switch callback failure does not turn a committed switch into failure', async () => {
		const result = await switchFreshSession('success');
		expect(result.result).toBe('switched');
		expect(result.callbackCount).toBe(1);
		expect(fs.existsSync(result.switchedFile as string)).toBe(true);
	});

	test('cancellation abandons the created session', async () => {
		const result = await switchFreshSession('cancel');
		expect(result.result).toBe('cancelled');
		expect(fs.existsSync(result.switchedFile as string)).toBe(false);
	});

	test('switch failure abandons the created session', async () => {
		const result = await switchFreshSession('fail');
		expect(result.result).toBe('failed');
		expect(fs.existsSync(result.switchedFile as string)).toBe(false);
	});
});
