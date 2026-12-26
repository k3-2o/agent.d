import { describe, expect, test } from 'bun:test';
import { interceptFetch } from './helpers/fetch-stub';
import { remoteChain } from '../src/transport';

describe('jina reader', () => {
	function stubJina(body: string, status = 200): () => void {
		return interceptFetch(() => new Response(body, { status, headers: { 'content-type': 'text/markdown' } })).restore;
	}

	test('markdown after the marker is the doc; renderer is jina', async () => {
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
		}
	});

	test('a loading placeholder is rejected and the chain exhausts', async () => {
		const restore = stubJina('Loading...');
		try {
			const result = await remoteChain(new URL('https://example.com/doc'), undefined, () => true);
			expect(result.ok).toBe(false);
			if (!result.ok) expect(result.error).toMatch(/jina/);
		} finally {
			restore();
		}
	});
});
