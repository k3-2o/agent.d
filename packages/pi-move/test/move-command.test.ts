import { afterEach, describe, expect, test } from 'bun:test';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { SessionManager, type ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { readPreviousCwd } from '../src/fs/oldpwd.ts';
import { registerMoveCommand } from '../src/move-session/command.ts';

function str(v: string | undefined): string {
	if (v === undefined) throw new Error('expected a string');
	return v;
}

let root: string | undefined;
let previousAgentDir: string | undefined;

afterEach(() => {
	if (root) fs.rmSync(root, { recursive: true, force: true });
	root = undefined;
	if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
	previousAgentDir = undefined;
});

async function invokeMove(switchBehavior: 'success' | 'cancel' | 'fail') {
	root = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-move-command-'));
	previousAgentDir = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = path.join(root, 'agent');
	const sourceCwd = path.join(root, 'source');
	const sourceBucket = path.join(root, 'source-sessions');
	const targetCwd = path.join(root, 'target');
	fs.mkdirSync(sourceCwd);
	fs.mkdirSync(sourceBucket);
	fs.mkdirSync(targetCwd);

	const manager = SessionManager.create(sourceCwd, sourceBucket);
	const header = manager.getHeader();
	const sourceFile = manager.getSessionFile();
	if (!header || !sourceFile) throw new Error('Failed to allocate source session');
	fs.writeFileSync(sourceFile, `${JSON.stringify(header)}\nsource contents\n`);
	const destinationDir = path.dirname(str(SessionManager.create(targetCwd).getSessionFile()));
	fs.mkdirSync(destinationDir, { recursive: true });

	let destinationFile: string | undefined;
	let destinationExistedWhileWaiting: boolean | undefined;
	const notifications: string[] = [];
	let command: { handler(args: string, ctx: unknown): Promise<void> } | undefined;
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- partial test double of the pi API
	const pi = {
		registerCommand: (_name: string, definition: typeof command) => {
			command = definition;
		},
	} as unknown as ExtensionAPI;
	registerMoveCommand(pi);
	if (!command) throw new Error('Move command was not registered');

	const ui = { notify: (message: string) => notifications.push(message), confirm: async () => true };
	const ctx = {
		cwd: sourceCwd,
		sessionManager: {
			constructor: SessionManager,
			getSessionFile: () => sourceFile,
			getHeader: () => header,
			getLeafId: () => 'leaf-id',
			getEntries: () => [{ type: 'message', message: { role: 'user' } }],
		},
		ui,
		isIdle: () => false,
		waitForIdle: async () => {
			destinationExistedWhileWaiting = fs.readdirSync(destinationDir).some((name) => name.includes(header.id));
			fs.appendFileSync(sourceFile, 'final streaming contents\n');
		},
		switchSession: async (file: string, options: { withSession(ctx: { ui: typeof ui }): Promise<void> }) => {
			destinationFile = file;
			if (switchBehavior === 'fail') throw new Error('switch failed');
			if (switchBehavior === 'cancel') return { cancelled: true };
			await options.withSession({ ui });
			return { cancelled: false };
		},
	};

	await command.handler(targetCwd, ctx);
	return { destinationExistedWhileWaiting, destinationFile, notifications, sourceFile, sourceCwd };
}

describe('/move', () => {
	test('waits before creating a destination copy and moves final session contents', async () => {
		const result = await invokeMove('success');
		expect(result.destinationExistedWhileWaiting).toBe(false);
		expect(fs.readFileSync(str(result.destinationFile), 'utf8')).toContain('final streaming contents');
		expect(fs.existsSync(result.sourceFile)).toBe(false);
	});

	test('a successful /move records the directory it came from', async () => {
		const result = await invokeMove('success');
		expect(readPreviousCwd()).toBe(result.sourceCwd);
	});

	test('keeps the source and removes the destination when switching is cancelled', async () => {
		const result = await invokeMove('cancel');
		expect(fs.existsSync(result.sourceFile)).toBe(true);
		expect(fs.existsSync(str(result.destinationFile))).toBe(false);
		expect(result.notifications).toContain('Move cancelled');
	});

	test('keeps the source and removes the destination when switching fails', async () => {
		const result = await invokeMove('fail');
		expect(fs.existsSync(result.sourceFile)).toBe(true);
		expect(fs.existsSync(str(result.destinationFile))).toBe(false);
		expect(result.notifications.some((message) => message.includes('Move failed: switch failed'))).toBe(true);
	});
});
