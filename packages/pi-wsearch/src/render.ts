import type { Theme } from '@earendil-works/pi-coding-agent';
import { type Component, visibleWidth, wrapTextWithAnsi } from '@earendil-works/pi-tui';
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
		const colored = wrapAll(this.raw, Math.max(40, width))
			.split('\n')
			.map((line) => colorLine(line, this.theme, 'search'))
			.join('\n');
		return replaceTabs(colored).split('\n');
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

function colorLine(l: string, theme: Theme, variant: RenderVariant): string {
	const plain = l.replace(ANSI_SGR, '');
	if (
		plain.includes('…[section truncated') ||
		plain.includes('…(continues at outline index') ||
		plain.startsWith('…[clipped') ||
		plain.startsWith('…[truncated]')
	)
		return theme.fg('warning', l);
	if (plain.startsWith('engines ')) return colorEnginesLine(l, theme);
	if (plain.startsWith('No results')) return theme.fg('warning', l);
	if (variant === 'search' && (/^ {6,}\S/.test(plain) || plain.startsWith('## '))) return theme.bold(l);
	if (variant === 'fetch' && (plain.startsWith('## ') || /^ {6,}\S/.test(plain))) return theme.fg('accent', l);
	if (variant === 'fetch' && /^- \d+ /.test(plain)) return theme.fg('dim', theme.italic(l));
	if (variant === 'fetch' && plain.startsWith('indices - ')) return theme.fg('dim', theme.italic(l));
	if (plain.startsWith('- ')) return theme.fg('dim', l);
	if (plain.startsWith('[rendered via')) return theme.fg('muted', l);
	if (/^\s{3}\S/.test(plain)) return theme.fg('muted', l);
	return l;
}

export function colorizedResult(text: string, theme: Theme, variant: RenderVariant = 'fetch'): string {
	return text
		.split('\n')
		.map((l) => colorLine(l, theme, variant))
		.join('\n');
}

export function resultText(result: { content: { type: string; text?: string }[] }): string {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- pi/JSON boundary cast
	return (result.content[0] as { type: string; text: string } | undefined)?.text ?? '';
}

function replaceTabs(text: string): string {
	return text.replace(/\t/g, '   ');
}
