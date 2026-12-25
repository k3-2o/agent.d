import { visibleWidth } from '@earendil-works/pi-tui';

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export interface WrapChunk {
	text: string;
	start: number;
}

// Keeps every character (spaces included) so chunks stay exact slices of the input.
export function wrapChars(text: string, maxWidth: number): WrapChunk[] {
	const width = Math.max(1, maxWidth);
	if (visibleWidth(text) <= width) return [{ text, start: 0 }];
	const segments = [...graphemeSegmenter.segment(text)];
	const chunks: WrapChunk[] = [];
	let chunkStart = 0;
	let chunkWidth = 0;
	let breakAt = -1;
	let breakWidth = 0;
	const isSpace = (value: string): boolean => /^\s$/u.test(value);
	for (let index = 0; index < segments.length; index++) {
		const grapheme = segments[index]!.segment;
		const graphemeWidth = visibleWidth(grapheme);
		const charIndex = segments[index]!.index;
		if (chunkWidth + graphemeWidth > width) {
			if (breakAt >= 0 && chunkWidth - breakWidth + graphemeWidth <= width) {
				chunks.push({ text: text.slice(chunkStart, breakAt), start: chunkStart });
				chunkStart = breakAt;
				chunkWidth -= breakWidth;
			} else if (chunkStart < charIndex) {
				chunks.push({ text: text.slice(chunkStart, charIndex), start: chunkStart });
				chunkStart = charIndex;
				chunkWidth = 0;
			}
			breakAt = -1;
		}
		chunkWidth += graphemeWidth;
		const next = segments[index + 1];
		if (next && isSpace(grapheme) && !isSpace(next.segment)) {
			breakAt = next.index;
			breakWidth = chunkWidth;
		}
	}
	chunks.push({ text: text.slice(chunkStart), start: chunkStart });
	return chunks;
}

export function wrapLines(text: string, maxWidth: number): string[] {
	return wrapChars(text, maxWidth).map((chunk) => chunk.text);
}
