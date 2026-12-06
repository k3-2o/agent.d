import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	getConfig,
	keyStatus,
	sanitizeError,
	parseEnvLine,
	parseEnvText,
	shellConfigFiles,
	resolveStoredValue,
	resetConfigCache,
	keyFilePath,
	keyOrigins,
	PROVIDERS,
	SPECS,
	disabledFlagPath,
} from '../src/config';
import { writeKey, removeKey } from '../src/keys';
import { websearchStatusLine } from '../src/login';
import { registerWebTools } from '../src/tools';

describe('config / secrets', () => {
	test('key presence reported as booleans; loaded keys match env without printing', () => {
		const st = keyStatus();
		expect(typeof st.serper).toBe('boolean');
		const cfg = getConfig();
		// identity check: if env has the key, the config must have loaded exactly it
		// (the pair list derives from the catalog so it cannot drift from SPECS)
		for (const [envName, field] of SPECS.map((s) => [s.envNames[0], s.key] as const)) {
			const env = process.env[envName];
			if (env && env.length > 4) expect((cfg as any)[field]).toBe(env);
		}
		// serialized output surfaces no key values
		const serialized = JSON.stringify(st);
		expect(serialized).not.toMatch(/[A-Za-z0-9]{20,}/);
	});
	test('parseEnvLine handles bash/zsh, fish, and nushell syntax', () => {
		expect(parseEnvLine('export TAVILY_API_KEY=abc123')).toEqual(['TAVILY_API_KEY', 'abc123']);
		expect(parseEnvLine('TAVILY_API_KEY="abc123"')).toEqual(['TAVILY_API_KEY', 'abc123']);
		expect(parseEnvLine("EXA_API_KEY='def456'")).toEqual(['EXA_API_KEY', 'def456']);
		expect(parseEnvLine('set -gx KAGI_API_KEY ghi789')).toEqual(['KAGI_API_KEY', 'ghi789']);
		expect(parseEnvLine('set -x BRAVE_API_KEY ghi789')).toEqual(['BRAVE_API_KEY', 'ghi789']); // fish without -g
		expect(parseEnvLine('$env.YDC_API_KEY = "jkl012"')).toEqual(['YDC_API_KEY', 'jkl012']);
		expect(parseEnvLine('# a comment')).toBeNull();
		expect(parseEnvLine('ls -la')).toBeNull();
	});
	test('parseEnvLine strips trailing comments but keeps # inside values/quotes', () => {
		expect(parseEnvLine('export TAVILY_API_KEY=abc12345 # my key')).toEqual(['TAVILY_API_KEY', 'abc12345']);
		expect(parseEnvLine("export SERPER_API_KEY='abc12345' # my key")).toEqual(['SERPER_API_KEY', 'abc12345']);
		expect(parseEnvLine('set -gx EXA_API_KEY def45678 # comment')).toEqual(['EXA_API_KEY', 'def45678']);
		expect(parseEnvLine('$env.KAGI_API_KEY = "ghi78901" # comment')).toEqual(['KAGI_API_KEY', 'ghi78901']);
		// a # inside a quoted value, or mid-token, is content, not a comment
		expect(parseEnvLine('export FOO="a#b"')).toEqual(['FOO', 'a#b']);
		expect(parseEnvLine('export BAR=abc#def')).toEqual(['BAR', 'abc#def']);
	});
	test('parseEnvText merges and keeps the first occurrence', () => {
		const map = parseEnvText(['A=1', 'A=2', 'export B="x y"', 'set -gx C z'].join('\n'));
		expect(map).toEqual({ A: '1', B: 'x y', C: 'z' });
	});
	test('shellConfigFiles detects the real shell, never hardcodes zsh', () => {
		expect(shellConfigFiles('/usr/bin/bash')).toEqual(['.bashrc', '.bash_profile', '.profile']);
		expect(shellConfigFiles('/opt/homebrew/bin/fish')).toEqual(['.config/fish/config.fish']);
		expect(shellConfigFiles('/usr/bin/zsh')).toEqual(['.zshrc', '.zprofile']);
		expect(shellConfigFiles('/usr/bin/nushell')).toEqual(['.config/nushell/env.nu']);
		expect(shellConfigFiles('/bin/nu')).toEqual(['.config/nushell/env.nu']);
		expect(shellConfigFiles('/usr/bin/nope')).toEqual(['.bashrc', '.bash_profile', '.profile']);
		// no explicit shell → falls back to the current env's $SHELL
		expect(shellConfigFiles(undefined)).toEqual(shellConfigFiles(process.env.SHELL));
	});
	test('resolveStoredValue: plain values pass, !command runs once, failures stay unresolved', () => {
		expect(resolveStoredValue('abc12345')).toBe('abc12345');
		expect(resolveStoredValue('!echo -n abc123')).toBe('abc123');
		expect(resolveStoredValue('!false')).toBeUndefined();
		expect(resolveStoredValue('!')).toBeUndefined();
		expect(resolveStoredValue('abc')).toBeUndefined(); // too short to be a key
	});
	test('dedicated wsearch/env file is read when present', async () => {
		// other test files set these fixtures; env wins over the file by design
		const saved = ['TINYFISH_API_KEY', 'TINYFISH_KEY'].map((k) => [k, process.env[k]] as const);
		for (const [k] of saved) delete process.env[k];
		process.env.WSEARCH_CACHE_DIR = join(tmpdir(), 'pi-wsearch-key-test');
		await Bun.write(join(tmpdir(), 'pi-wsearch-key-test', 'env'), ['TINYFISH_API_KEY=zzzz9999'].join('\n'));
		resetConfigCache();
		try {
			expect(getConfig().tinyfishKey).toBe('zzzz9999');
			expect(keyOrigins().tinyfish).toBe('wsearch');
		} finally {
			delete process.env.WSEARCH_CACHE_DIR;
			for (const [k, v] of saved) {
				if (v === undefined) delete process.env[k];
				else process.env[k] = v;
			}
			resetConfigCache();
		}
	});
	test('keyOrigins reports env when the env var wins', () => {
		process.env.TINYFISH_API_KEY = 'abcd12345';
		resetConfigCache();
		try {
			expect(getConfig().tinyfishKey).toBe('abcd12345');
			expect(keyOrigins().tinyfish).toBe('env');
		} finally {
			delete process.env.TINYFISH_API_KEY;
			resetConfigCache();
		}
	});
	test('writeKey writes atomically 0600, replaces aliases, preserves other lines', async () => {
		const dir = join(tmpdir(), `pi-wsearch-write-test-${process.pid}`);
		process.env.WSEARCH_CACHE_DIR = dir;
		resetConfigCache();
		try {
			const path = keyFilePath();
			writeKey(
				PROVIDERS.find((p) => p.id === 'tavily')!,
				'abc12345',
			);
			const content = await Bun.file(path).text();
			expect(content).toContain('TAVILY_API_KEY=abc12345');
			const mode = (await import('node:fs')).statSync(path).mode & 0o777;
			expect(mode.toString(8)).toBe('600');
			// replace with an alias variant, verify no duplicate lines
			writeKey(
				PROVIDERS.find((p) => p.id === 'tavily')!,
				'zzz99999',
			);
			const after = await Bun.file(path).text();
			expect(after.split('\n').filter((l: string) => l.startsWith('TAVILY')).length).toBe(1);
			expect(after).toContain('TAVILY_API_KEY=zzz99999');
			// remove
			removeKey(PROVIDERS.find((p) => p.id === 'tavily')!);
			expect(await Bun.file(path).text()).not.toContain('TAVILY');
		} finally {
			Bun.spawnSync(['rm', '-rf', dir]);
			delete process.env.WSEARCH_CACHE_DIR;
			resetConfigCache();
		}
	});
	test('websearchStatusLine is the one-liner: state, providers, hint', () => {
		expect(websearchStatusLine()).toMatch(/^websearch is on · /);
		expect(websearchStatusLine()).toMatch(/no providers · \/websearch login|· \w+ ✓\w+/);
	});
	test('off flag toggles status and registerWebTools exposure', () => {
		const dir = mkdtempSync(join(tmpdir(), 'pi-wsearch-off-'));
		process.env.WSEARCH_CACHE_DIR = dir;
		resetConfigCache();
		try {
			expect(disabledFlagPath()).toBe(join(dir, 'off'));
			expect(existsSync(disabledFlagPath())).toBe(false);
			expect(websearchStatusLine()).toMatch(/^websearch is on/);

			const regs: Array<{ name: string; exposure?: string }> = [];
			const stub = {
				registerTool: (tool: { name: string; exposure?: string }) => void regs.push(tool),
			} as unknown as Parameters<typeof registerWebTools>[0];
			registerWebTools(stub);
			expect(regs.map((r) => r.exposure)).toEqual(['direct', 'direct']);

			writeFileSync(disabledFlagPath(), '');
			expect(websearchStatusLine()).toMatch(/^websearch is off/);
			regs.length = 0;
			registerWebTools(stub);
			expect(regs.map((r) => r.exposure)).toEqual(['hidden', 'hidden']);
		} finally {
			delete process.env.WSEARCH_CACHE_DIR;
			resetConfigCache();
			rmSync(dir, { recursive: true, force: true });
		}
	});
	test('knobs resolve from the wsearch env file and env wins', () => {
		const dir = mkdtempSync(join(tmpdir(), 'pi-wsearch-knob-'));
		process.env.WSEARCH_CACHE_DIR = dir;
		resetConfigCache();
		try {
			writeFileSync(
				join(dir, 'env'),
				['WSEARCH_ENGINES=serper,tavily', 'WSEARCH_FETCH_CHAIN=tavily,firecrawl'].join('\n'),
			);
			resetConfigCache();
			const cfg = getConfig();
			expect(cfg.searchEngines).toBe('serper,tavily');
			expect(cfg.fetchChain).toBe('tavily,firecrawl');
			// env beats the file
			process.env.WSEARCH_ENGINES = 'exa';
			resetConfigCache();
			expect(getConfig().searchEngines).toBe('exa');
			delete process.env.WSEARCH_ENGINES;
		} finally {
			rmSync(dir, { recursive: true, force: true });
			delete process.env.WSEARCH_CACHE_DIR;
			resetConfigCache();
		}
	});
	test('sanitizeError scrubs key-shaped strings', () => {
		const cfg = getConfig();
		const fake = `boom with key ${cfg.serperKey ?? 'sk-AAAAAAAAAAAAAAAAAAAA'} and Bearer ${'b'.repeat(24)}`;
		const clean = sanitizeError(new Error(fake));
		expect(clean).not.toContain('Bearer');
		expect(clean).not.toContain(cfg.serperKey ?? 'sk-AAAAAAAAAAAAAAAAAAAA');
	});
});
