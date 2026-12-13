import { describe, expect, test, beforeAll, afterAll, afterEach } from 'bun:test';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { resolveTarget, type TargetContext } from '../src/cd/executor.ts';
import { writePreviousCwd } from '../src/fs/oldpwd.ts';

let root: string;
let cwd: string;
let agentDir: string;
let previousAgentDir: string | undefined;

function makeCtx(overrides: Partial<TargetContext> = {}): TargetContext & { notified: Array<[string, string]> } {
	const notified: Array<[string, string]> = [];
	return {
		cwd,
		confirmCreate: async () => true,
		notify: (m, l) => notified.push([m, l]),
		...overrides,
		notified,
	};
}

beforeAll(() => {
	root = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-move-exec-'));
	cwd = path.join(root, 'cwd');
	fs.mkdirSync(cwd);
	agentDir = path.join(root, 'agent');
	previousAgentDir = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = agentDir;
});

afterAll(() => {
	fs.rmSync(root, { recursive: true, force: true });
	if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
});

afterEach(() => {
	fs.rmSync(agentDir, { recursive: true, force: true });
});

describe('resolveTarget', () => {
	test('existing directory resolves and needs no prompt', async () => {
		fs.mkdirSync(path.join(cwd, 'here'));
		let prompted = false;
		const ctx = makeCtx({ confirmCreate: async () => ((prompted = true), true) });
		const target = await resolveTarget('here', ctx);
		expect(target).toBe(path.join(cwd, 'here'));
		expect(prompted).toBe(false);
	});

	test('missing dir with existing parent prompts and creates', async () => {
		const ctx = makeCtx();
		const target = await resolveTarget('brand-new', ctx);
		expect(target).toBe(path.join(cwd, 'brand-new'));
		expect(fs.statSync(target!).isDirectory()).toBe(true);
	});

	test('declined prompt leaves nothing behind', async () => {
		const ctx = makeCtx({ confirmCreate: async () => false });
		const target = await resolveTarget('nope-nope', ctx);
		expect(target).toBeNull();
		expect(fs.existsSync(path.join(cwd, 'nope-nope'))).toBe(false);
	});

	test('deeply nested missing path prompts once and creates the whole chain (mkdir -p)', async () => {
		let promptCount = 0;
		const ctx = makeCtx({ confirmCreate: async () => ((promptCount += 1), true) });
		const target = await resolveTarget('bogus/deep', ctx);
		expect(target).toBe(path.join(cwd, 'bogus', 'deep'));
		expect(fs.statSync(target!).isDirectory()).toBe(true);
		expect(fs.statSync(path.join(cwd, 'bogus')).isDirectory()).toBe(true);
		expect(promptCount).toBe(1);
	});

	test("file target → 'not a directory' error", async () => {
		fs.writeFileSync(path.join(cwd, 'afile'), 'x');
		const ctx = makeCtx();
		const target = await resolveTarget('afile', ctx);
		expect(target).toBeNull();
		expect(ctx.notified.some(([m]) => m.includes('not a directory'))).toBe(true);
	});

	test('absolute path input works', async () => {
		const abs = path.join(root, 'abs-target');
		const ctx = makeCtx();
		const target = await resolveTarget(abs, ctx);
		expect(target).toBe(abs);
		expect(fs.statSync(abs).isDirectory()).toBe(true);
	});

	describe('shell-style targets', () => {
		test("'..' resolves to the parent directory", async () => {
			const ctx = makeCtx();
			const target = await resolveTarget('..', ctx);
			expect(target).toBe(path.dirname(cwd));
		});

		test("'..' at the filesystem root resolves to the root", async () => {
			const ctx = makeCtx({ cwd: path.parse(cwd).root });
			const target = await resolveTarget('..', ctx);
			expect(target).toBe(path.parse(cwd).root);
		});

		test("'-' without a recorded previous directory errors and resolves nowhere", async () => {
			const ctx = makeCtx();
			const target = await resolveTarget('-', ctx);
			expect(target).toBeNull();
			expect(ctx.notified.some(([m]) => m.includes('No previous directory'))).toBe(true);
		});

		test("'-' resolves to the recorded previous directory", async () => {
			fs.mkdirSync(agentDir, { recursive: true });
			const elsewhere = path.join(root, 'elsewhere');
			fs.mkdirSync(elsewhere);
			writePreviousCwd(elsewhere);
			const ctx = makeCtx();
			const target = await resolveTarget('-', ctx);
			expect(target).toBe(elsewhere);
		});

		test("'-' with a deleted previous directory errors and resolves nowhere", async () => {
			fs.mkdirSync(agentDir, { recursive: true });
			writePreviousCwd(path.join(root, 'gone'));
			const ctx = makeCtx();
			const target = await resolveTarget('-', ctx);
			expect(target).toBeNull();
			expect(ctx.notified.some(([m]) => m.includes('no longer exists'))).toBe(true);
		});
	});
});
