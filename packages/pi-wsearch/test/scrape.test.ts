import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { validateToolArguments } from '@earendil-works/pi-ai';
import {
	decodeHtmlEntities,
	extractHtml,
	isPrivateHost,
	joinSections,
	sliceSections,
	scrape,
	cleanReaderMarkdown,
	notFoundDoc,
	validateUrl,
} from '../src/scrape';
import { stubReader, type Reader } from '../src/transport';
import { FETCH_PARAMS } from '../src/tools';
import { startTestServer, type TestServer } from './helpers/server';

let server: TestServer;
beforeAll(async () => {
	server = await startTestServer();
});
afterAll(async () => {
	await server.close();
});
const port = () => server.port();
const allowPrivate = true;

describe('scrape', () => {
	test('extractHtml strips scripts and preserves headings', () => {
		const { title, text } = extractHtml(
			`<html><head><title>Doc</title></head><body>
       <nav>MENU</nav><h1>Reciprocal Rank Fusion</h1>
       <p>RRF combines ranked lists.</p>
       <script>document.title='evil'</script>
       <h2>Formula</h2><p>score = 1/(k+rank).</p></body></html>`,
		);
		expect(title).toBe('Doc');
		expect(text).toContain('# Reciprocal Rank Fusion');
		expect(text).toContain('## Formula');
		expect(text).not.toContain('MENU');
		expect(text).not.toContain('evil');
	});
	test('extractHtml decodes entities but preserves escaped markup as text', () => {
		expect(decodeHtmlEntities('a &lt; b &amp; c &#39;d&#39; &quot;e&quot; &#x27;f&#x27;')).toBe(
			`a < b & c 'd' "e" 'f'`,
		);
		// an entity that is not a known name or numeric code stays untouched
		expect(decodeHtmlEntities('50 &notareal; 60')).toBe('50 &notareal; 60');
		const { text } = extractHtml('<p>&lt;limit param=&#34;rank&#34; /&gt;</p><p>It&#39;s a &amp; b</p>');
		expect(text).toContain('<limit param="rank" />');
		expect(text).toContain("It's a & b");
		expect(text).not.toContain('&lt;');
		expect(text).not.toContain('&amp;');
	});
	test('sliceSections drops nav bullets that leak into body text', () => {
		const { text } = extractHtml(
			`<h1>Doc</h1><p>Real content here about the topic.</p><ul><li>Home</li><li>About</li><li>Download</li><li>License</li><li>Support</li><li>Purchase</li></ul><p>Another real paragraph of content.</p>`,
		);
		const { sections } = sliceSections(text, 3000);
		const body = sections.join('\n');
		expect(body).toContain('Real content here');
		expect(body).not.toMatch(/^•\s*Home$/m);
		expect(body).not.toMatch(/^•\s*Download$/m);
	});
	test('sliceSections drops an in-body table of contents that echoes the outline', () => {
		const doc = [
			'# Alpha',
			'Table Of Contents',
			'1. Alpha 2. Beta 3. Gamma',
			'## Beta',
			'beta body text',
			'## Gamma',
			'gamma body text',
		].join('\n\n');
		const { sections } = sliceSections(doc, 3000);
		const body = sections.join('\n');
		expect(body).not.toMatch(/table of contents/i);
		expect(body).not.toContain('1. Alpha 2. Beta 3. Gamma');
		expect(body).toContain('beta body text');
	});
	test('sliceSections produces outline + capped sections', () => {
		const { title, text } = extractHtml(
			`<h1>Alpha</h1><p>lot of text about alpha alpha alpha alpha alpha</p><h2>Beta</h2><p>beta text here</p>`,
		);
		const { outline, sections } = sliceSections(text, 3000);
		void title;
		expect(outline).toContain('Alpha');
		expect(sections.length).toBeGreaterThanOrEqual(2);
	});

	test('sliceSections terminates on space-free runs and keeps the whole tail', () => {
		const { outline, sections, continued } = sliceSections(`## A\n\n${'w'.repeat(3000)}`, 3000);
		expect(outline).toEqual(['A', 'A (cont. 1)']);
		expect(sections.length).toBe(2);
		expect(continued).toEqual([0]);
		expect(sections[0]).toContain('…(continues at outline index 1)');
		const joined = sections.join('\n');
		expect((joined.match(/w/g) ?? []).length).toBe(3000);
	});
	test('sliceSections splits over-cap sections into addressable continuations at paragraph boundaries', () => {
		const body = Array.from(
			{ length: 120 },
			(_, i) => `Para ${i} of the long section body, padded with real words.`,
		).join('\n\n');
		const { outline, sections, continued } = sliceSections(`# Grand Doc\n\n${body}`, 3000);
		expect(outline[0]).toBe('Grand Doc');
		expect(outline[1]).toBe('Grand Doc (cont. 1)');
		expect(outline.length).toBe(sections.length);
		let sawTail = false;
		for (const p of sections) {
			expect(p.length).toBeLessThanOrEqual(3200);
			if (p.includes('Para 119')) sawTail = true;
		}
		expect(sawTail).toBe(true);
		expect(sections.length).toBeGreaterThan(1);
		for (const idx of continued) {
			expect(sections[idx]).toContain(`…(continues at outline index ${idx + 1})`);
		}
		expect(continued).not.toContain(sections.length - 1);
		expect(sections[1]).toMatch(/^# Grand Doc/);
	});
	test('sliceSections keeps a split heading-less lead aligned via (lead) + continuation entries', () => {
		const lead = Array.from({ length: 80 }, (_, i) => `Lead paragraph ${i} carrying the page summary.`).join('\n\n');
		const { outline, sections, continued } = sliceSections(
			`${lead}\n\n## First\n\nfirst body\n\n## Second\n\nsecond body`,
			1000,
		);
		expect(outline[0]).toBe('(lead)');
		expect(outline[1]).toBe('(lead) (cont. 1)');
		expect(outline[outline.length - 2]).toBe('First');
		expect(outline[outline.length - 1]).toBe('Second');
		expect(outline.length).toBe(sections.length);
		expect(sections[0]).not.toMatch(/^#/);
		expect(continued).toContain(0);
		expect(continued).not.toContain(sections.length - 1);
		expect(sections[0]).toContain('…(continues at outline index 1)');
	});
	test('headingless page gets a synthetically named (lead) section', () => {
		const doc = Array.from({ length: 10 }, (_, i) => `Plain paragraph ${i} on a headingless page.`).join('\n\n');
		const { outline, sections } = sliceSections(doc, 3000);
		expect(outline).toEqual(['(lead)']);
		expect(sections).toHaveLength(1);
		expect(sections[0]).toContain('Plain paragraph 9');
	});
	test('sliceSections aligns outline[i] with sections[i] via a synthesized (lead) entry', () => {
		const doc = [
			'RePL Guide',
			'Intro paragraph before any heading — the page lead.',
			'## History',
			'history body',
			'## Overview',
			'overview body',
			'## Uses',
			'uses body',
		].join('\n\n');
		const { outline, sections } = sliceSections(doc, 3000);
		expect(outline[0]).toBe('(lead)');
		expect(outline).toEqual(['(lead)', 'History', 'Overview', 'Uses']);
		// body i must sit under its outline name: section[i] contains outline[i+0]'s heading
		expect(sections[0]).not.toMatch(/^#/); // lead is heading-less
		expect(sections[1]).toContain('## History');
		expect(sections[2]).toContain('## Overview');
		expect(sections[3]).toContain('## Uses');
	});
	test('sliceSections keeps outline aligned when a depth>4 heading sits among shallow ones', () => {
		// the old code skipped h5/h6 in outlineNames while keeping them in
		// sections: the arrays drifted and every later section was mislabeled
		const doc = ['# Alpha', 'intro', '## Beta', 'b1', '##### Deep', 'd1', '## Gamma', 'g1'].join('\n\n');
		const { outline, sections } = sliceSections(doc, 3000);
		expect(outline).toEqual(['Alpha', 'Beta', 'Deep', 'Gamma']);
		for (let i = 0; i < sections.length; i++) {
			const name = (sections[i].match(/^#{1,6} ([^\n]+)/) ?? [])[1];
			expect(name).toBeDefined();
			expect(outline[i]).toBe(name); // outline[i] names exactly sections[i]
		}
	});
	test('cleanReaderMarkdown strips standalone news junk but keeps prose', () => {
		const md = [
			'## World',
			'real paragraph about events.',
			'REUTERS/Sofiia Gatilova',
			'Item 1 of 15',
			'Protesters clashed in New Delhi on October 11. REUTERS/Priyanshu Singh',
			'0:48',
			'* 1 hour ago',
			'---',
			'```',
			'REUTERS/inside-fence',
			'```',
			'AP Photo/John Smith',
			'the 6:30 train still runs',
		].join('\n');
		const out = cleanReaderMarkdown(md);
		expect(out).not.toContain('REUTERS/Sofiia Gatilova');
		expect(out).not.toContain('Item 1 of 15');
		expect(out).not.toContain('0:48');
		expect(out).not.toContain('1 hour ago');
		expect(out).not.toContain('AP Photo/John Smith');
		expect(out).toContain('REUTERS/inside-fence'); // fenced code is untouched
		expect(out).toContain('REUTERS/Priyanshu Singh'); // prose+caption on one line survives
		expect(out).toContain('the 6:30 train still runs'); // "6:30" inside prose survives
	});
	test('notFoundDoc flags 404-template reader output, not real content', () => {
		expect(notFoundDoc("We can't find that page. Check the URL or go back.")).toBe(true);
		expect(notFoundDoc('404 Not Found — the requested page does not exist.')).toBe(true);
		expect(notFoundDoc("It looks like there isn't a page at this address.")).toBe(true);
		expect(notFoundDoc('Real content with more than five hundred characters of actual prose. '.repeat(15))).toBe(false);
		expect(notFoundDoc('A real news article body that mentions 404 as a number in passing. ')).toBe(false);
	});
	test('sliceSections drops promo/nag blocks but keeps real prose with a single incidental promo word', () => {
		const doc = [
			'Become a premium member',
			'Unlock exclusive tools and insights for enthusiasts who want more.',
			"Stay On the Cutting Edge: Get the Tom's Hardware Newsletter. Enter your email below and we'll send confirmation plus sign you up to our newsletter. By submitting your information you agree to the Terms & Conditions.",
			'# Real Heading',
			'Anthropic warned that advanced AI could pose catastrophic risks to humanity.',
			'The company devoted nearly a third of its prospectus to risk factors — 80 of 261 pages.',
			'This premium tier costs nothing extra, and no membership is required.',
		].join('\n\n');
		const { outline, sections } = sliceSections(doc, 3000);
		const all = sections.join('\n');
		expect(all).not.toContain('premium member');
		expect(all).not.toContain('newsletter');
		expect(all).not.toContain('Cutting Edge');
		expect(all).toContain('80 of 261 pages');
		expect(all).toContain('This premium tier');
		expect(outline).toEqual(['Real Heading']);
	});
	test('sliceSections drops a promo heading entirely from the outline', () => {
		const doc = [
			'# Become a premium member',
			'Unlock exclusive tools for enthusiasts who want more.',
			'# Actual Content',
			'Real body text about the subject, with useful facts to extract.',
		].join('\n\n');
		const { outline, sections } = sliceSections(doc, 3000);
		expect(outline).toEqual(['Actual Content']);
		expect(sections.join('\n')).not.toContain('exclusive');
	});
	test('sliceSections drops adjacent verbatim-duplicate paragraphs', () => {
		const { text } = extractHtml(
			'<p>Photograph: Carlos Barría/Reuters View image in fullscreen</p><p>Photograph: Carlos Barría/Reuters View image in fullscreen</p><h2>Body</h2><p>Real unique paragraph.</p>',
		);
		const { sections } = sliceSections(text, 3000);
		const all = sections.join('\n\n');
		expect(all.match(/Photograph: Carlos/i)?.length ?? 0).toBe(1);
		expect(all).toContain('Real unique paragraph.');
	});

	test('search drops engines that error or return nothing useful', async () => {
		const { fuse } = await import('../src/fuse');
		const outcomes = [
			{ engine: 'dead', error: 'HTTP 500', hits: [] },
			{ engine: 'empty', hits: [] }, // exhausted: no error, nothing useful
			{
				engine: 'good',
				hits: [{ title: 'Hit', url: 'https://a.com/x', snippet: 'good' }],
			},
		];
		const f = fuse(outcomes as never, 'q');
		const engines = [...new Set(f.flatMap((r) => r.engines))];
		expect(engines).toEqual(['good']); // problem engines contribute nothing and are invisible
	});

	test('sliceSections collapses 3+ newline runs, drops boilerplate, caps at paragraph boundary', () => {
		const text =
			`# Real Heading\n\nSkip to content\n\nUseful paragraph one.\n\nRelated articles\n\nUseful paragraph two.\n\n[About](/about) [Docs](/docs) [Blog](/blog)\n\n` +
			'Paragraph three with a good amount of real content in it.\n\n\n\n' +
			'Paragraph four after a four-newline run.';
		const { sections } = sliceSections(text, 3000);
		const joined = sections.join('\n\n');
		// no run of 3+ newlines survives anywhere
		expect(joined.match(/\n{3,}/)).toBeNull();
		const all = sections.join('');
		expect(all).not.toContain('Skip to content');
		expect(all).not.toContain('Related articles');
		expect(all).not.toContain('[About](/about)');
		expect(all).toContain('Useful paragraph one');
		expect(all).toContain('Paragraph four');

		const long = `# H\n\n` + 'word '.repeat(1000);
		const { sections: cappedSections, outline, continued } = sliceSections(long, 200);
		const capped = cappedSections[0];
		expect(capped).toContain('…(continues at outline index 1)');
		expect(cappedSections.join('')).not.toContain('not retrievable');
		expect(cappedSections.length).toBeGreaterThan(20);
		expect(outline[0]).toBe('H');
		expect(outline[1]).toBe('H (cont. 1)');
		expect(continued).toContain(0);
		expect(continued).toContain(cappedSections.length - 2);
		expect(continued).not.toContain(cappedSections.length - 1);
		// never cuts mid-word: the cut lands on a space immediately before the marker
		expect(/\w…/.test(capped)).toBe(false);
		expect(cappedSections[cappedSections.length - 1]).toMatch(/word\s*$/);
	});

	test('extractHtml keeps list items on their own lines, not run-on', () => {
		const { text } = extractHtml(
			`<h2>Steps</h2><ul><li>Get the key</li><li>Install the package</li><li>Run the check</li></ul><p>Longer conclusion sentence follows after the list.</p>`,
		);
		expect(text).toContain('Get the key');
		const lines = new Set(
			text
				.split('\n')
				.map((l) => l.trim())
				.filter(Boolean),
		);
		expect(lines.has('• Get the key')).toBe(true);
		expect(lines.has('• Install the package')).toBe(true);
		expect(text).not.toContain('Get the key Install');
	});
	test('joinSections marks truncation and never exceeds maxChars', () => {
		const sections = ['# A\n' + 'x '.repeat(4000), '# B\n' + 'y '.repeat(4000)];
		const { text, truncated } = joinSections(['A', 'B'], sections, 600);
		expect(truncated).toBe(true);
		expect(text).toContain('[truncated]');
		expect(text.length).toBeLessThanOrEqual(600);
		// small content: no marker, no truncation
		const small = joinSections(['A'], ['# A\nbody'], 1000);
		expect(small.truncated).toBe(false);
		expect(small.text).not.toContain('[truncated]');
	});
	test('oversized page scrape reports truncated=true with the marker', async () => {
		const res = await scrape(`http://127.0.0.1:${port()}/big`, { allowPrivate, render: 'local' });
		expect(res.error).toBeUndefined();
		expect(res.truncated).toBe(true);
		expect(res.text).toContain('[truncated]');
		expect(res.text.length).toBeLessThanOrEqual(12000);
	});
	test('local fetch + extraction against local server', async () => {
		const res = await scrape(`http://127.0.0.1:${port()}/docs`, { allowPrivate, render: 'local' });
		expect(res.error).toBeUndefined();
		expect(res.title).toBe('Test Docs');
		expect(res.outline).toContain('Reciprocal Rank Fusion');
		expect(res.text).toContain('hybrid search fusion pipelines');
		expect(res.text).not.toContain('nav junk');
	});
	test('SSRF: a redirect hop into private space is rejected, not followed', async () => {
		// hostile page 302 -> own loopback: the HOP must be re-validated, or the
		// internal body (here /docs) would be served as legitimate content
		const res = await scrape(`http://127.0.0.1:${port()}/redirect-internal`, {
			allowPrivate: true,
			render: 'local',
		});
		expect(res.error).toMatch(/private|redirect/i);
		expect(res.text ?? '').not.toContain('Reciprocal Rank Fusion'); // internal body never served
	});
	test('a redirect loop cannot pin the fetch: hop validation bounds it', async () => {
		// the local loop target is loopback, so the per-hop private gate returns
		// first; on public hosts the hop cap (MAX_REDIRECTS) bounds it. Either
		// way the fetch must terminate with an error and NEVER serve content.
		const res = await scrape(`http://127.0.0.1:${port()}/redirect-loop`, {
			allowPrivate: true,
			render: 'local',
		});
		expect(res.error).toMatch(/too many redirects|private/i);
		expect(res.text ?? '').toBe('');
	});
	test('rejects private hosts by default and bad schemes', () => {
		expect(() => validateUrl(`http://127.0.0.1:${port()}/docs`, false)).toThrow(/private/);
		expect(() => validateUrl('file:///etc/passwd', true)).toThrow(/protocol/);
	});
	test('SSRF guard canonicalizes IPv6, mapped, and obfuscated forms', () => {
		// bracketed IPv6 that URL keeps in brackets (the old gate never matched)
		expect(isPrivateHost('[::1]')).toBe(true);
		expect(isPrivateHost('[fd00::1]')).toBe(true);
		expect(isPrivateHost('[fe80::1]')).toBe(true);
		expect(isPrivateHost('[2001:db8::1]')).toBe(false);
		// full-form loopback normalizes to ::1 via URL in validateUrl, and here too
		expect(isPrivateHost('0:0:0:0:0:0:0:1')).toBe(true);
		expect(isPrivateHost('[0:0:0:0:0:0:0:1]')).toBe(true);
		// IPv4-mapped IPv6: hex-encoded v4 tail
		expect(isPrivateHost('[::ffff:7f00:1]')).toBe(true); // 127.0.0.1
		expect(isPrivateHost('[::ffff:a00:1]')).toBe(true); // 10.0.0.1
		expect(isPrivateHost('[::ffff:cb00:7107]')).toBe(false); // 203.0.113.7, public
		expect(isPrivateHost('[::1.2.3.4]')).toBe(false); // dotted form, public
		// IPv4-compatible shorthand WHATWG serializes from ::a.b.c.d, e.g. ::127.0.0.1
		expect(isPrivateHost('[::7f00:1]')).toBe(true); // ::127.0.0.1
		expect(isPrivateHost('[::a00:1]')).toBe(true); // ::10.0.0.1
		expect(isPrivateHost('[::cb00:7107]')).toBe(false); // ::203.0.113.7, public
		// dotted-shorthand/obfuscated IPv4 (WHATWG already normalizes; guard catches)
		expect(isPrivateHost('2130706433')).toBe(true); // 127.0.0.1 decimal
		expect(isPrivateHost('0x7f.0.0.1')).toBe(true);
		expect(isPrivateHost('127.1')).toBe(true);
		expect(isPrivateHost('169.254.5.5')).toBe(true);
		expect(isPrivateHost('8.8.8.8')).toBe(false);
		expect(isPrivateHost('example.com')).toBe(false);
	});
	test('validateUrl rejects the hostile-url classics end to end', () => {
		expect(() => validateUrl('http://[::1]/admin')).toThrow(/private/);
		expect(() => validateUrl('http://[::ffff:7f00:1]/')).toThrow(/private/);
		expect(() => validateUrl('http://2130706433/')).toThrow(/private/);
		expect(() => validateUrl('http://0x7f.0.0.1/')).toThrow(/private/);
		expect(() => validateUrl('http://127.1/')).toThrow(/private/);
		expect(() => validateUrl('https://8.8.8.8/')).not.toThrow();
	});
	test('thin page: forced-local succeeds (thin is fine); auto falls to the reader chain (cannot reach localhost) → error', async () => {
		const forced = await scrape(`http://127.0.0.1:${port()}/thin`, {
			allowPrivate,
			render: 'local',
		});
		expect(forced.error).toBeUndefined();
		expect(forced.text.length).toBeGreaterThan(0);
		const auto = await scrape(`http://127.0.0.1:${port()}/thin`, { allowPrivate, render: 'auto' });
		expect(auto.error).toBeDefined();
	}, 90000);

	test('auto: permanent local failure (404) fails fast and never enters the reader chain', async () => {
		let chainCalls = 0;
		const spy: Reader = {
			timeoutMs: 5_000,
			read: async () => {
				chainCalls++;
				throw new Error('reader chain must not be reached');
			},
		};
		const restore = [
			stubReader('firecrawl', spy),
			stubReader('tavily', spy),
			stubReader('exa', spy),
			stubReader('jina', spy),
		];
		try {
			const t0 = Date.now();
			const res = await scrape(`http://127.0.0.1:${port()}/gone`, { allowPrivate, render: 'auto' });
			expect(res.error).toMatch(/404/);
			expect(chainCalls).toBe(0);
			expect(Date.now() - t0).toBeLessThan(5000);
		} finally {
			restore.forEach((r) => r());
		}
	}, 30000);

	// ---- bonded fetch schema: sections is the only address ------------------
	test('FETCH_PARAMS accepts section reads and rejects everything else', () => {
		const tool = { name: 'WebFetch', parameters: FETCH_PARAMS } as never;
		const validate = (args: Record<string, unknown>) => {
			try {
				validateToolArguments(tool, { name: 'WebFetch', arguments: args } as never);
				return true;
			} catch {
				return false;
			}
		};
		expect(validate({ url: 'https://example.com/a', sections: [0] })).toBe(true);
		expect(validate({ url: 'https://example.com/a', sections: [0, 1, 2] })).toBe(true);
		expect(validate({ url: 'https://example.com/a' })).toBe(false); // bare url
		expect(validate({ url: 'https://example.com/a', sections: [] })).toBe(false);
		expect(validate({ url: 'https://example.com/a', sections: [0], offset: 5 })).toBe(false);
		expect(validate({ url: 'https://example.com/a', sections: [0], limit: 25 })).toBe(false);
		expect(validate({ sections: [0] })).toBe(false);
	});
});
