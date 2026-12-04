import type { Theme } from '@earendil-works/pi-coding-agent';
import { type Component, visibleWidth, wrapTextWithAnsi } from '@earendil-works/pi-tui';
import { READ_FIRST_TAG, wrappedLineKind, wrapAll } from './view';

export function italicizeIndices(text: string, theme: Theme): string {
	return text
		.replace(/^(indices - 0 - \d+ sections?)$/gm, (m) => theme.italic(m))
		.replace(/^- \*(\d+)\* /gm, (_, n: string) => `- ${theme.italic(n)} `);
}

function italicizeRanks(text: string, theme: Theme): string {
	return text.replace(/^(\s*)(\d+)\.(?=\s)/gm, (m, pad: string, n: string) => `${pad}${theme.italic(n)}.`);
}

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
		const colored = italicizeRanks(wrapped, this.theme)
			.split('\n')
			.map((line) => colorLine(line, this.theme))
			.join('\n');
		return replaceTabs(colored).split('\n');
	}
}

function colorLine(l: string, theme: Theme): string {
	const plain = l.replace(ANSI_SGR, '');
	if (
		plain.includes('…[section truncated') ||
		plain.includes('…(continues at outline index') ||
		plain.startsWith('…[clipped by tool]') ||
		plain.startsWith('…[truncated]')
	)
		return theme.fg('warning', l);
	if (plain.startsWith('## ') && plain.endsWith(READ_FIRST_TAG))
		return theme.fg('accent', l.slice(0, l.length - READ_FIRST_TAG.length)) + theme.bold(READ_FIRST_TAG);
	if (/^\s*· recommended first read$/.test(plain)) return theme.bold(l.trimEnd());
	const wrapped = wrappedLineKind(plain);
	if (wrapped === 'chapter') return theme.fg('accent', l);
	if (plain.startsWith('## ')) return theme.fg('accent', l);
	if (plain.startsWith('- ')) return theme.fg('dim', l);
	if (plain.startsWith('[rendered via')) return theme.fg('muted', l);
	if (/^\s*\d+\. /.test(plain)) return theme.fg('dim', l);
	return l;
}

export function colorizedResult(text: string, theme: Theme): string {
	return text
		.split('\n')
		.map((l) => colorLine(l, theme))
		.join('\n');
}

export function resultText(result: { content: { type: string; text?: string }[] }): string {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- pi/JSON boundary cast
	return (result.content[0] as { type: string; text: string } | undefined)?.text ?? '';
}

function replaceTabs(text: string): string {
	return text.replace(/\t/g, '   ');
}
