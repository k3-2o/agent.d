import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resetConfigCache } from '../src/config';
import { registerWebTools } from '../src/tools';
import { interceptFetch } from './helpers/fetch-stub';

const url = 'http://127.0.0.1:3210/page';
let dir: string;
let originalEnv: Record<string, string | undefined>;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'wsearch-trace-'));
	originalEnv = {
		WSEARCH_CACHE_DIR: process.env.WSEARCH_CACHE_DIR,
		WSEARCH_ENGINES: process.env.WSEARCH_ENGINES,
		WSEARCH_ALLOW_PRIVATE: process.env.WSEARCH_ALLOW_PRIVATE,
		SERPER_API_KEY: process.env.SERPER_API_KEY,
	};
	process.env.WSEARCH_CACHE_DIR = dir;
	process.env.WSEARCH_ENGINES = 'serper';
	process.env.WSEARCH_ALLOW_PRIVATE = '1';
	process.env.SERPER_API_KEY = 'fake-test-key';
	resetConfigCache();
});

afterEach(() => {
	for (const [key, value] of Object.entries(originalEnv)) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	resetConfigCache();
	rmSync(dir, { recursive: true, force: true });
});

describe('retry status reporting', () => {
	test('status line reflects the retry round that produced the results', async () => {
		let firstRound = true;
		const { restore } = interceptFetch((call) => {
			if (!call.url.includes('google.serper.dev')) return Response.error();
			if (firstRound) {
				firstRound = false;
				return Response.error();
			}
			return Response.json({ organic: [{ title: 'Example page', link: url, snippet: 'Search result' }] });
		});
		try {
			const tools = new Map<string, any>();
			registerWebTools({ registerTool: (tool: any) => tools.set(tool.name, tool) } as any);
			const search = await tools
				.get('WebSearch')
				.execute('search-id', { query: 'best rust async runtime benchmarks 2026' });
			const raw = search.content[0].text as string;
			expect(raw).toContain('retried as');
			expect(raw).not.toContain('✗ serper:');
		} finally {
			restore();
		}
	});
});

describe('search then fetch', () => {
	test('fetch succeeds without recording a search-to-fetch trace', async () => {
		const { restore } = interceptFetch((call) => {
			if (call.url.includes('google.serper.dev')) {
				return Response.json({ organic: [{ title: 'Example page', link: url, snippet: 'Search result' }] });
			}
			return new Response(
				'<html><head><title>Example page</title></head><body><main><h1>Example page</h1><p>This page contains enough readable text to verify that local extraction completes successfully, preserves the important details, and avoids needing any external reader service. The content also includes several complete sentences with useful information about the subject, its purpose, and how the example works. A reader should be able to understand the page from this extracted text without relying on a remote service.</p></main></body></html>',
				{ headers: { 'content-type': 'text/html' } },
			);
		});
		try {
			const tools = new Map<string, any>();
			registerWebTools({ registerTool: (tool: any) => tools.set(tool.name, tool) } as any);
			const search = await tools.get('WebSearch').execute('search-id', { query: 'example page' });
			expect(search.structuredContent.results[0].url).toBe(url);
			const fetched = await tools.get('WebFetch').execute('fetch-id', { url, sections: [0] });
			expect(fetched.structuredContent.error).toBeUndefined();
			expect(existsSync(join(dir, 'fetchtrace.jsonl'))).toBe(false);
		} finally {
			restore();
		}
	});
});
