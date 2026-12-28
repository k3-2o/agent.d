import { describe, expect, test } from 'bun:test';
import {
	cleanReaderMarkdown,
	decodeHtmlEntities,
	extractHtml,
	joinSections,
	notFoundDoc,
	sliceSections,
} from '../src/text';

describe('text pipeline', () => {
	test('extractHtml drops page front-matter blocks (title:/description:/published: lines)', () => {
		const { text } = extractHtml(
			`<html><body>` +
				`<div>title: "AI Research Breakthroughs: December 2026 - RACR Blog"</div>` +
				`<div>description: "AI research breakthroughs, December 2026: the papers"</div>` +
				`<div>published: "Dec 27, 2026, 11:17 AM UTC"</div>` +
				`<h2>Real Section</h2><p>actual body content here</p></body></html>`,
		);
		expect(text).toContain('Real Section');
		expect(text).not.toContain('title: "');
		expect(text).not.toContain('description: "');
		expect(text).not.toContain('published: "');
	});
	test('extractHtml falls back to the raw walk when Readability finds no article', () => {
		const { text } = extractHtml('<div><p>one lone paragraph, too thin for an article</p></div>');
		expect(text).toContain('one lone paragraph');
	});

	test('extractHtml kills a bare link-farm nav without knowing the words', () => {
		const { text } = extractHtml(
			`<html><body><div class="menu"><a href="/">Accueil</a> <a href="/m">Menu</a> <a href="/u">Über uns</a> ` +
				`<a href="/c">Contact</a></div>` +
				`<article><h1>Contenu</h1><p>Article body that carries the actual reading value of the page.</p></article></body></html>`,
		);
		expect(text).toContain('Contenu');
		expect(text).not.toContain('Accueil');
		expect(text).not.toContain('Über uns');
	});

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
		expect(decodeHtmlEntities('50 &notareal; 60')).toBe('50 ¬areal; 60');
		expect(decodeHtmlEntities('5 < 6 and <b>bold</b>')).toBe('5 < 6 and <b>bold</b>');
		const { text } = extractHtml('<p>&lt;limit param=&#34;rank&#34; /&gt;</p><p>It&#39;s a &amp; b</p>');
		expect(text).toContain('<limit param="rank" />');
		expect(text).toContain("It's a & b");
		expect(text).not.toContain('&lt;');
		expect(text).not.toContain('&amp;');
	});
	test('extractHtml kills link-farm navs: linked via Readability, plain-word via fallback scrub', () => {
		const linked = extractHtml(
			`<h1>Doc</h1><p>Real content here about the topic.</p><ul><li><a href="/h">Home</a></li><li><a href="/a">About</a></li><li><a href="/d">Download</a></li></ul><p>Another real paragraph.</p>`,
		);
		expect(linked.text).not.toMatch(/^[•\s]*Home/m);

		const plain = extractHtml(
			`<h1>Doc</h1><p>Real content here about the topic.</p><ul><li>Home</li><li>About</li><li>Download</li><li>License</li><li>Support</li><li>Purchase</li></ul><p>Another real paragraph of content.</p>`,
		);
		expect(plain.text).not.toMatch(/^[•\s]*Home/m);

		const { sections } = sliceSections(plain.text, 3000);
		const body = sections.join('\n');
		expect(body).toContain('Real content here');
		expect(body).not.toMatch(/^•\s*Download$/m);
	});
	test('headingless document: continuation outline entries carry first-words labels', () => {
		const blob = [
			'Looped Weight-Space Programming: LLM-Written Transformers for Long Algorithmic Reasoning',
			'Large language models can explain an algorithm far better than they can execute it themselves in text.',
			'Prior work avoids execution in text in three ways including program aided methods and looped models.',
			'The same recipe carries to eight more benchmarks where the written transformers reach full marks.',
			'Code and weights are available on GitHub for reproducibility and further study by the community.',
		].join('\n\n');
		const { outline } = sliceSections(blob, 200);
		expect(outline.length).toBeGreaterThan(1);
		expect(outline[0]).toContain('Looped Weight-Space');
		expect(outline[1]).toContain('Prior work avoids');
		expect(outline[1]).not.toBe(outline[0]);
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
		const { text } = extractHtml(
			`<h1>Alpha</h1><p>lot of text about alpha alpha alpha alpha alpha</p><h2>Beta</h2><p>beta text here</p>`,
		);
		const { outline, sections } = sliceSections(text, 3000);
		expect(outline).toContain('Alpha');
		expect(sections.length).toBeGreaterThanOrEqual(2);
	});

	test('sliceSections terminates on space-free runs and keeps the whole tail', () => {
		const { outline, sections, continued } = sliceSections(`## A\n\n${'w'.repeat(3000)}`, 3000);
		expect(outline[0]).toBe('A');
		expect(outline[1]).toMatch(/^A \(cont\. 1\)/);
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
		expect(outline[1]).toMatch(/^Grand Doc \(cont\. 1\)/);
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
		expect(outline[0]).toMatch(/^\(lead\)/);
		expect(outline[1]).toMatch(/^\(lead\) \(cont\. 1\)/);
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
		expect(outline).toHaveLength(1);
		expect(outline[0]).toMatch(/^\(lead\)/);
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
		expect(outline[0]).toMatch(/^\(lead\)/);
		expect(outline[0]).toMatch(/^\(lead\)/);
		expect(outline.slice(1)).toEqual(['History', 'Overview', 'Uses']);
		expect(sections[0]).not.toMatch(/^#/); // lead is heading-less
		expect(sections[1]).toContain('## History');
		expect(sections[2]).toContain('## Overview');
		expect(sections[3]).toContain('## Uses');
	});
	test('sliceSections keeps outline aligned when a depth>4 heading sits among shallow ones', () => {
		// regression: h5/h6 drift mislabeled every later section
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

	test('sliceSections collapses 3+ newline runs, drops boilerplate, caps at paragraph boundary', () => {
		const text =
			`# Real Heading\n\nSkip to content\n\nUseful paragraph one.\n\nRelated articles\n\nUseful paragraph two.\n\n[About](/about) [Docs](/docs) [Blog](/blog)\n\n` +
			'Paragraph three with a good amount of real content in it.\n\n\n\n' +
			'Paragraph four after a four-newline run.';
		const { sections } = sliceSections(text, 3000);
		const joined = sections.join('\n\n');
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
		expect(outline[1]).toMatch(/^H \(cont\. 1\)/);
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
		const small = joinSections(['A'], ['# A\nbody'], 1000);
		expect(small.truncated).toBe(false);
		expect(small.text).not.toContain('[truncated]');
	});
});
