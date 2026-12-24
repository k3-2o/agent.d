import { visibleWidth } from '@earendil-works/pi-tui';

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function flushOversizeWord(out: string[], rawWord: string, maxWidth: number): void {
	let chunk = '';
	let chunkWidth = 0;
	for (const { segment } of graphemeSegmenter.segment(rawWord)) {
		const width = visibleWidth(segment);
		if (chunkWidth + width > maxWidth) {
			if (chunkWidth > 0) out.push(chunk);
			if (width > maxWidth) {
				out.push(segment);
				chunk = '';
				chunkWidth = 0;
				continue;
			}
			chunk = segment;
			chunkWidth = width;
		} else {
			chunk += segment;
			chunkWidth += width;
		}
	}
	if (chunk) out.push(chunk);
}

export function wordWrap(text: string, maxWidth: number): string[] {
	const width = Math.max(1, maxWidth);
	const out: string[] = [];
	let line = '';
	let lineWidth = 0;
	for (const rawWord of text.split(/\s+/)) {
		if (rawWord === '') continue;
		const wordWidth = visibleWidth(rawWord);
		if (wordWidth > width) {
			if (lineWidth > 0) {
				out.push(line);
				line = '';
				lineWidth = 0;
			}
			flushOversizeWord(out, rawWord, width);
			continue;
		}
		const gap = lineWidth === 0 ? 0 : 1;
		if (lineWidth + gap + wordWidth <= width) {
			if (lineWidth > 0) line += ' ';
			line += rawWord;
			lineWidth += gap + wordWidth;
		} else {
			if (lineWidth > 0) {
				out.push(line);
				line = '';
				lineWidth = 0;
			}
			line = rawWord;
			lineWidth = wordWidth;
		}
	}
	if (lineWidth > 0) out.push(line);
	return out.length > 0 ? out : [''];
}
