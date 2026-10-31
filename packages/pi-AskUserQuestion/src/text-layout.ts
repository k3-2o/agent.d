import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function wordWrap(text: string, maxWidth: number): string[] {
  if (maxWidth < 1) maxWidth = 1;
  const out: string[] = [];
  let line = "";
  let lineWidth = 0;
  for (const rawWord of text.split(/\s+/)) {
    if (rawWord === "") continue;
    const wordWidth = visibleWidth(rawWord);
    if (wordWidth > maxWidth) {
      if (lineWidth > 0) {
        out.push(line);
        line = "";
        lineWidth = 0;
      }
      let chunk = "";
      let chunkWidth = 0;
      for (const { segment } of graphemeSegmenter.segment(rawWord)) {
        const width = visibleWidth(segment);
        if (chunkWidth + width > maxWidth) {
          if (chunkWidth > 0) out.push(chunk);
          if (width > maxWidth) {
            out.push(segment);
            chunk = "";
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
      continue;
    }
    const gap = lineWidth === 0 ? 0 : 1;
    if (lineWidth + gap + wordWidth <= maxWidth) {
      if (lineWidth > 0) line += " ";
      line += rawWord;
      lineWidth += gap + wordWidth;
    } else {
      if (lineWidth > 0) {
        out.push(line);
        line = "";
        lineWidth = 0;
      }
      line = rawWord;
      lineWidth = wordWidth;
    }
  }
  if (lineWidth > 0) out.push(line);
  return out.length > 0 ? out : [""];
}

export function clipToCells(text: string, cells: number): string {
  if (cells < 1) return "";
  if (visibleWidth(text) <= cells) return text;
  let clipped = "";
  let width = 0;
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(
    stripTerminalSequences(text),
  )) {
    const segmentWidth = visibleWidth(segment);
    if (width + segmentWidth > cells - 1) break;
    clipped += segment;
    width += segmentWidth;
  }
  return `${clipped}\u2026`;
}
