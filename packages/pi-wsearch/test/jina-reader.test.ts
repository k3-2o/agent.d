import { describe, expect, test } from 'bun:test';
import { interceptFetch } from './helpers/fetch-stub';
import { remoteChain } from '../src/transport';
import { resetConfigCache } from '../src/config';

function withChain(id: 'jina'): () => void {
	process.env.WSEARCH_FETCH_CHAIN = id;
	resetConfigCache();
	return () => {
		delete process.env.WSEARCH_FETCH_CHAIN;
		resetConfigCache();
	};
}

const stubJina = (body: string, status = 200): (() => void) =>
	interceptFetch(() => new Response(body, { status, headers: { 'content-type': 'text/markdown' } })).restore;

describe('jina reader', () => {
	test('markdown after the marker is the doc; renderer is jina', async () => {
		const restoreChain = withChain('jina');
		const restore = stubJina(
			'Title: Doc\nURL Source: https://example.com/doc\n\nMarkdown Content:\n\n# Doc\n\n' +
				'jina body text. '.repeat(30),
		);
		try {
			const result = await remoteChain(new URL('https://example.com/doc'), undefined, () => true);
			expect(result.ok).toBe(true);
			if (result.ok) {
				expect(result.doc.renderer).toBe('jina');
				expect(result.doc.markdown).toContain('jina body text');
				expect(result.doc.markdown).not.toContain('Markdown Content:');
			}
		} finally {
			restore();
			restoreChain();
		}
	});

	test('a loading placeholder is rejected and the chain exhausts', async () => {
		const restoreChain = withChain('jina');
		const restore = stubJina('Loading...');
		try {
			const result = await remoteChain(new URL('https://example.com/doc'), undefined, () => true);
			expect(result.ok).toBe(false);
			if (!result.ok) expect(result.error).toMatch(/jina/);
		} finally {
			restore();
			restoreChain();
		}
	});
});
