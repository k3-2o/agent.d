import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { defaultRoot } from '../src/corpus';

let tmp: string;

beforeEach(() => {
	tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chrollo-corpus-'));
});

afterEach(() => {
	fs.rmSync(tmp, { recursive: true, force: true });
});

describe('defaultRoot', () => {
	it('points under ~/.pi/agent/sessions', () => {
		expect(defaultRoot()).toBe(path.join(os.homedir(), '.pi', 'agent', 'sessions'));
	});
});
