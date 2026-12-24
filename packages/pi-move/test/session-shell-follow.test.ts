import { afterEach, describe, expect, test } from 'bun:test';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { registerShellFollow } from '../src/session/shell-follow.ts';
import { removeTempAgentDir, useTempAgentDir } from './helpers/agent-dir.ts';

type Handler = (event: { reason: string }, ctx: { cwd: string }) => void;

let root: string;

afterEach(() => {
	fs.rmSync(root, { recursive: true, force: true });
	removeTempAgentDir();
});

function useTempRoot(): string {
	const agentDir = useTempAgentDir('pi-move-shell-follow-');
	root = path.dirname(agentDir);
	return agentDir;
}

function exitCwdPath(agentDir: string): string {
	return path.join(agentDir, 'exit-cwd');
}

function registeredHandlers(): Map<string, Handler> {
	const handlers = new Map<string, Handler>();
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- partial test double of the pi API
	const pi = {
		on: (name: string, handler: Handler) => handlers.set(name, handler),
	} as unknown as ExtensionAPI;
	registerShellFollow(pi);
	return handlers;
}

const OTHER_REASONS = ['reload', 'new', 'resume', 'fork'] as const;

describe('registerShellFollow', () => {
	test('quit writes the session directory', () => {
		const agentDir = useTempRoot();
		const cwd = path.join(root, 'work');
		fs.mkdirSync(cwd);
		const handlers = registeredHandlers();
		handlers.get('session_shutdown')?.({ reason: 'quit' }, { cwd });
		expect(fs.readFileSync(exitCwdPath(agentDir), 'utf-8').trim()).toBe(cwd);
	});

	test('other shutdown reasons do not write', () => {
		const agentDir = useTempRoot();
		const handlers = registeredHandlers();
		for (const reason of OTHER_REASONS) {
			handlers.get('session_shutdown')?.({ reason }, { cwd: path.join(root, 'work') });
		}
		expect(fs.existsSync(exitCwdPath(agentDir))).toBe(false);
	});

	test('startup deletes a stale exit-cwd', () => {
		const agentDir = useTempRoot();
		fs.mkdirSync(agentDir, { recursive: true });
		fs.writeFileSync(exitCwdPath(agentDir), '/somewhere/old');
		const handlers = registeredHandlers();
		handlers.get('session_start')?.({ reason: 'startup' }, { cwd: root });
		expect(fs.existsSync(exitCwdPath(agentDir))).toBe(false);
	});

	test('other start reasons keep the file', () => {
		const agentDir = useTempRoot();
		fs.mkdirSync(agentDir, { recursive: true });
		fs.writeFileSync(exitCwdPath(agentDir), '/somewhere/old');
		const handlers = registeredHandlers();
		for (const reason of OTHER_REASONS) {
			handlers.get('session_start')?.({ reason }, { cwd: root });
			expect(fs.readFileSync(exitCwdPath(agentDir), 'utf-8')).toBe('/somewhere/old');
		}
	});
});
