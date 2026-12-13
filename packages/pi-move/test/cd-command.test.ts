import { afterEach, describe, expect, test } from 'bun:test';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { SessionManager, type ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { readPreviousCwd } from '../src/fs/oldpwd.ts';
import { registerCdCommand } from '../src/cd/command.ts';

let root: string | undefined;
let previousAgentDir: string | undefined;

afterEach(() => {
	if (root) fs.rmSync(root, { recursive: true, force: true });
	root = undefined;
	if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
	previousAgentDir = undefined;
});

interface InvokeOptions {
	switchOutcome: 'success' | 'cancel' | 'fail';
	args?: string;
}

async function invokeCd(options: InvokeOptions) {
	if (!root) {
		root = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-move-cd-command-'));
		previousAgentDir = process.env.PI_CODING_AGENT_DIR;
		process.env.PI_CODING_AGENT_DIR = path.join(root, 'agent');
	}
	const sourceCwd = path.join(root, 'source');
	const targetCwd = path.join(root, 'target');
	fs.mkdirSync(sourceCwd, { recursive: true });
	fs.mkdirSync(targetCwd, { recursive: true });
	const args = options.args ?? targetCwd;

	let switchedTo: string | undefined;
	let switchedCwd: string | undefined;
	let command: { handler(args: string, ctx: unknown): Promise<void> } | undefined;
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- partial test double of the pi API
	const pi = {
		registerCommand: (_name: string, definition: typeof command) => {
			command = definition;
		},
	} as unknown as ExtensionAPI;
	registerCdCommand(pi);
	if (!command) throw new Error('cd command was not registered');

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

	await command.handler(args, ctx);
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
