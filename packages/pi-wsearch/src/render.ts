import type { Theme } from '@earendil-works/pi-coding-agent';
import { type Component, Markdown, visibleWidth, wrapTextWithAnsi, type MarkdownTheme } from '@earendil-works/pi-tui';
import { wrapAll } from './view';

const ANSI_SGR = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

const DEFAULT_WRAP_COLS = 90;
const MAX_WRAP_COLS = 240;

export class ToolCallText implements Component {
	constructor(
		private title: string,
		private argument: string,
		private tail: string,
	) {}

	invalidate(): void {}

	render(width: number): string[] {
		const inline = `${this.title} ${this.argument}${this.tail}`;
		if (visibleWidth(inline) <= width) return wrapTextWithAnsi(inline, width);
		return [this.title, ...wrapTextWithAnsi(`${this.argument}${this.tail}`, width)];
	}
}

export function terminalWrapWidth(): number {
	const cols = process.stdout.columns ?? DEFAULT_WRAP_COLS;
	return Math.min(MAX_WRAP_COLS, Math.max(60, cols - 4));
}

export class WrappedSearchText implements Component {
	private raw: string;
	private theme: Theme;
	constructor(raw: string, theme: Theme) {
		this.raw = raw;
		this.theme = theme;
	}
	invalidate(): void {}
	render(width: number): string[] {
		const wrapped = wrapAll(this.raw, Math.max(40, width));
		return replaceTabs(colorizedResult(wrapped, this.theme, 'search')).split('\n');
	}
}

function colorEnginesLine(l: string, theme: Theme): string {
	return l
		.split(/(?=[✓✗])|(?= · )/)
		.map((t) =>
			t.startsWith('✓') ? theme.fg('success', t) : t.startsWith('✗') ? theme.fg('error', t) : theme.fg('muted', t),
		)
		.join('');
}

export type RenderVariant = 'search' | 'fetch';

export function colorizedResult(text: string, theme: Theme, variant: RenderVariant = 'fetch'): string {
	const markdown = hasMarkdownTheme(theme);
	return text
		.split('\n')
		.map((l) => toolLine(l, theme, variant, markdown))
		.join('\n');
}

function hasMarkdownTheme(theme: Theme): boolean {
	const colors = (theme as Partial<Theme>).colors as Record<string, unknown> | undefined;
	return !!colors && 'mdHeading' in colors;
}

function toolLine(l: string, theme: Theme, variant: RenderVariant, markdown: boolean): string {
	const plain = l.replace(ANSI_SGR, '');
	if (variant === 'fetch' && (plain.startsWith('indices - ') || /^- \d+ /.test(plain)))
		return theme.fg('dim', theme.italic(l));
	if (
		plain.includes('…[section truncated') ||
		plain.includes('…(continues at outline index') ||
		plain.startsWith('…[clipped') ||
		plain.startsWith('…[truncated]')
	)
		return theme.fg('warning', l);
	if (plain.startsWith('engines ')) return colorEnginesLine(l, theme);
	if (plain.startsWith('No results')) return theme.fg('warning', l);
	if (plain.startsWith('[rendered via')) return theme.fg('muted', l);
	if (variant === 'search') {
		if (/^ {6,}\S/.test(plain) || plain.startsWith('## ')) return theme.bold(l);
		if (plain.startsWith('- ')) return theme.fg('dim', l);
		if (/^\s{3}\S/.test(plain)) return theme.fg('muted', l);
	}
	if (!markdown) return l;
	return new Markdown(l, 0, 0, markdownThemeFor(variant, theme)).render(terminalWrapWidth()).join('\n').trimEnd();
}

function markdownThemeFor(variant: RenderVariant, theme: Theme): MarkdownTheme {
	const headingStyle = variant === 'search' ? (s: string) => theme.bold(s) : (s: string) => theme.fg('accent', s);
	const extended = theme as Partial<Theme> & {
		strikethrough?: (s: string) => string;
		underline?: (s: string) => string;
	};
	return {
		heading: headingStyle,
		link: (s) => theme.fg('accent', s),
		linkUrl: (s) => theme.fg('muted', s),
		code: (s) => theme.fg('toolOutput', s),
		codeBlock: (s) => theme.fg('toolOutput', s),
		codeBlockBorder: (s) => theme.fg('muted', s),
		quote: (s) => theme.fg('dim', s),
		quoteBorder: (s) => theme.fg('muted', s),
		hr: (s) => theme.fg('dim', s),
		listBullet: (s) => theme.fg('dim', s),
		bold: (s) => theme.bold(s),
		italic: (s) => theme.italic(s),
		strikethrough: (s) => extended.strikethrough?.(s) ?? s,
		underline: (s) => extended.underline?.(s) ?? s,
	};
}

export function resultText(result: { content: { type: string; text?: string }[] }): string {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- pi/JSON boundary cast
	return (result.content[0] as { type: string; text: string } | undefined)?.text ?? '';
}

function replaceTabs(text: string): string {
	return text.replace(/\t/g, '   ');
}
