import { afterEach, describe, expect, test } from 'bun:test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { readPreviousCwd } from '../src/fs/oldpwd.ts';
import { registerCdCommand } from '../src/cd/command.ts';
import { removeTempAgentDir, useTempAgentDir } from './helpers/agent-dir.ts';
import { commandRegisteringStub } from './helpers/pi-stub.ts';

let root: string | undefined;

afterEach(() => {
	if (root) fs.rmSync(root, { recursive: true, force: true });
	root = undefined;
	removeTempAgentDir();
});

interface InvokeOptions {
	switchOutcome: 'success' | 'cancel' | 'fail';
	args?: string;
}

async function invokeCd(options: InvokeOptions) {
	if (!root) {
		root = path.dirname(useTempAgentDir('pi-move-cd-command-'));
	}
	const sourceCwd = path.join(root, 'source');
	const targetCwd = path.join(root, 'target');
	fs.mkdirSync(sourceCwd, { recursive: true });
	fs.mkdirSync(targetCwd, { recursive: true });
	const args = options.args ?? targetCwd;

	let switchedTo: string | undefined;
	let switchedCwd: string | undefined;
	const { pi, command } = commandRegisteringStub<{ handler(args: string, ctx: unknown): Promise<void> }>();
	registerCdCommand(pi);
	const handler = command();
	if (!handler) throw new Error('cd command was not registered');

	const ui = { notify: () => {}, confirm: async () => true };
	const ctx = {
		cwd: sourceCwd,
		sessionManager: { constructor: SessionManager, getSessionFile: () => undefined },
		ui,
		isIdle: () => true,
		waitForIdle: async () => {},
		switchSession: async (file: string, opts: { withSession(ctx: { cwd: string }): Promise<void> }) => {
			switchedTo = file;
			if (options.switchOutcome === 'fail') throw new Error('switch failed');
			if (options.switchOutcome === 'cancel') return { cancelled: true };
			switchedCwd = JSON.parse(fs.readFileSync(file, 'utf8').split('\n')[0]!).cwd;
			await opts.withSession({ cwd: targetCwd });
			return { cancelled: false };
		},
	};

	await handler.handler(args, ctx);
	return { switchedTo, switchedCwd, sourceCwd, targetCwd };
}

describe('/cd shell-style recording', () => {
	test('a successful /cd records the directory it came from', async () => {
		const result = await invokeCd({ switchOutcome: 'success' });
		expect(readPreviousCwd()).toBe(result.sourceCwd);
	});

	test('a cancelled /cd records nothing', async () => {
		await invokeCd({ switchOutcome: 'cancel' });
		expect(readPreviousCwd()).toBeUndefined();
	});

	test('a failed /cd records nothing', async () => {
		await invokeCd({ switchOutcome: 'fail' });
		expect(readPreviousCwd()).toBeUndefined();
	});

	test("'/cd -' jumps back to the recorded directory and toggles", async () => {
		const first = await invokeCd({ switchOutcome: 'success' });
		const back = await invokeCd({ switchOutcome: 'success', args: '-' });
		expect(back.switchedCwd).toBe(first.sourceCwd);
	});
});
