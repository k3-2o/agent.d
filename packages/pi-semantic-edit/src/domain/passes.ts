type PassFind = (original: string, oldContent: string) => string | null;

export function simpleFind(original: string, oldContent: string): string | null {
	return original.includes(oldContent) ? oldContent : null;
}

const PUNCT_MAP: Record<string, string> = {
	'’': "'",
	'‘': "'",
	'‚': "'",
	'‛': "'",
	'“': '"',
	'”': '"',
	'„': '"',
	'‟': '"',
	'–': '-',
	'—': '-',
};

const CONFUSABLE_MAP: Record<string, string> = {
	а: 'a',
	е: 'e',
	о: 'o',
	р: 'p',
	с: 'c',
	х: 'x',
	у: 'y',
	к: 'k',
	м: 'm',
	т: 't',
	і: 'i',
	ο: 'o',
};

function unescape(s: string): string {
	return s
		.replaceAll('\\n', '\n')
		.replaceAll('\\t', '\t')
		.replaceAll('\\"', '"')
		.replaceAll("\\'", "'")
		.replace(/\\([A-Za-z#*_ ])/g, '$1')
		.replaceAll('\\\\', '\\');
}

const LINE_NORMALIZERS = [trimLine, collapseWsLine, unicodeFoldLine];
const UNICODE_LINE_PATTERN =
	/[\u2018\u2019\u201A\u201B\u201C\u201D\u201E\u201F\u2013\u2014\u0430\u0435\u043E\u0440\u0441\u0445\u0443\u043A\u043C\u0442\u0456\u03BF]/g;

export function normalizedFind(original: string, oldContent: string): string | null {
	const unescaped = unescape(oldContent);
	if (unescaped !== oldContent && original.includes(unescaped)) return unescaped;
	return lineWindowMatch(original, oldContent);
}

function lineWindowMatch(original: string, oldContent: string): string | null {
	const oldLines = oldContent.split('\n');
	if (oldLines.every((l) => l.trim().length === 0)) return null;
	const origLines = original.split('\n');

	for (const normalize of LINE_NORMALIZERS) {
		const normOld = oldLines.map(normalize);
		for (let start = 0; start + oldLines.length <= origLines.length; start++) {
			const window = origLines.slice(start, start + oldLines.length);
			const allMatch = window.every((line, i) => normalize(line) === normOld[i]);
			if (!allMatch) continue;
			const actual = window.join('\n');
			if (original.includes(actual)) return actual;
		}
	}
	return null;
}

function trimLine(line: string): string {
	return line.trim();
}

function collapseWsLine(line: string): string {
	return line.replace(/\s+/g, ' ').trim();
}

function unicodeFoldLine(line: string): string {
	return line.normalize('NFKC').replace(UNICODE_LINE_PATTERN, (c) => PUNCT_MAP[c] ?? CONFUSABLE_MAP[c] ?? c);
}

export interface Replacer {
	name: string;
	find: PassFind;
}

export const REPLACER_CHAIN: readonly Replacer[] = [
	{ name: 'exact', find: simpleFind },
	{ name: 'normalized', find: normalizedFind },
];
