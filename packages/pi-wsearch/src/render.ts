import type { Theme } from '@earendil-works/pi-coding-agent';
import { keyHint, keyText, rawKeyHint } from '@earendil-works/pi-coding-agent';
import { type Component } from '@earendil-works/pi-tui';
import { READ_FIRST_TAG, wrappedLineKind, wrapAll } from './view';

const PREVIEW_LINES = 7;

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

export function terminalWrapWidth(): number {
	const cols = process.stdout.columns ?? DEFAULT_WRAP_COLS;
	return Math.min(MAX_WRAP_COLS, Math.max(60, cols - 4));
}

export class WrappedSearchText implements Component {
	private raw: string;
	private theme: Theme;
	private expanded: boolean;
	constructor(raw: string, theme: Theme, expanded: boolean) {
		this.raw = raw;
		this.theme = theme;
		this.expanded = expanded;
	}
	invalidate(): void {}
	render(width: number): string[] {
		const wrapped = wrapAll(this.raw, Math.max(40, width));
		const lines = wrapped.split('\n');
		const expanded = this.expanded || lines.length <= PREVIEW_LINES;
		const shown = expanded ? lines : lines.slice(0, PREVIEW_LINES);
		const colored = italicizeRanks(shown.join('\n'), this.theme)
			.split('\n')
			.map((l) => (this.expanded ? colorLine(l, this.theme) : this.theme.fg('dim', l)))
			.join('\n');
		const out = replaceTabs(colored).split('\n');
		if (!expanded) {
			const hint = moreLinesHint(shown.length, lines.length, this.theme);
			if (hint) out.push(hint);
		}
		return out;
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
	if (wrapped === 'index') return theme.fg('dim', l);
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
	return (result.content[0] as { type: string; text: string } | undefined)?.text ?? '';
}

function moreLinesHint(shown: number, total: number, theme: Theme): string {
	const remaining = total - shown;
	if (remaining <= 0) return '';
	let hint: string;
	try {
		hint = keyText('app.tools.expand') ? keyHint('app.tools.expand', 'to expand') : rawKeyHint('ctrl+o', 'to expand');
	} catch {
		hint = rawKeyHint('ctrl+o', 'to expand');
	}
	return theme.fg('muted', `... (${remaining} more lines,`) + ' ' + hint + theme.fg('muted', ')');
}

export function previewWithHint(lines: string[], theme: Theme, maxLines = PREVIEW_LINES): string {
	const shown = lines.slice(0, maxLines);
	const text = shown.map((l) => theme.fg('dim', replaceTabs(l))).join('\n');
	const hint = moreLinesHint(shown.length, lines.length, theme);
	return hint ? `${text}\n${hint}` : text;
}

function replaceTabs(text: string): string {
	return text.replace(/\t/g, '   ');
}
