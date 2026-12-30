import type { CanonicalAsk, CanonicalOption, CanonicalQuestion } from './types';

export const OTHER_LABEL = 'Type your own answer';
export const RECOMMENDED_SUFFIX = ' (Recommended)';

function skipCsi(value: string, from: number): number {
	let i = from + 2;
	while (i < value.length && !(value.charCodeAt(i) >= 0x40 && value.charCodeAt(i) <= 0x7e)) i += 1;
	return i + 1;
}

function skipOsc(value: string, from: number): number {
	let i = from + 2;
	while (i < value.length) {
		const c = value.charCodeAt(i);
		if (c === 0x07) return i + 1;
		if (c === 0x1b && value.charCodeAt(i + 1) === 0x5c) return i + 2;
		i += 1;
	}
	return i;
}

export function sanitizeForDisplay(value: string): string {
	const out: string[] = [];
	let i = 0;
	while (i < value.length) {
		const code = value.charCodeAt(i);
		if (code === 0x1b) {
			const next = value.charCodeAt(i + 1);
			if (next === 0x5b) {
				i = skipCsi(value, i);
				continue;
			}
			if (next === 0x5d || next === 0x50 || next === 0x5e || next === 0x5f || next === 0x58) {
				i = skipOsc(value, i);
				continue;
			}
			i += next === 0x5c ? 2 : 1;
			continue;
		}
		if (code === 0x09 || code === 0x0a) {
			out.push(value.charAt(i));
			i += 1;
			continue;
		}
		if (code >= 0x20 && !(code >= 0x7f && code <= 0x9f)) out.push(value.charAt(i));
		i += 1;
	}
	return out.join('');
}

export function displayOptionLabels(options: CanonicalOption[], recommended?: number): string[] {
	return options.map((option, index) => {
		const base = option.label.replace(/\r/g, '');
		if (recommended !== index) return base;
		return `${base}${RECOMMENDED_SUFFIX}`;
	});
}

function clean(value: string | undefined): string | undefined {
	if (typeof value !== 'string') return undefined;
	const cleaned = sanitizeForDisplay(value).trim();
	return cleaned === '' ? undefined : cleaned;
}

function toOption(value: unknown): CanonicalOption {
	if (!value || typeof value !== 'object') {
		throw new Error('Error: every option must be an object with a label');
	}
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- guarded object boundary above
	const entry = value as Record<string, unknown>;
	const label = clean(typeof entry.label === 'string' ? entry.label : undefined);
	if (!label) throw new Error('Error: every option must have a label');
	const result: CanonicalOption = { label };
	const description = clean(typeof entry.description === 'string' ? entry.description : undefined);
	if (description) result.description = description;
	return result;
}

function toQuestion(value: unknown, index: number): CanonicalQuestion {
	if (!value || typeof value !== 'object') {
		throw new Error(`Error: question ${index + 1} must be an object`);
	}
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- guarded object boundary above
	const entry = value as Record<string, unknown>;
	const question = clean(typeof entry.question === 'string' ? entry.question : undefined);
	if (!question) throw new Error(`Error: question ${index + 1} is missing a question text`);
	const rawOptions = Array.isArray(entry.options) ? entry.options : [];
	const options = rawOptions.map(toOption);
	if (options.length === 0) {
		throw new Error(`Error: question ${index + 1} must have at least one labeled option`);
	}
	const id = clean(typeof entry.id === 'string' ? entry.id : undefined) ?? `q${index + 1}`;
	const header = clean(typeof entry.header === 'string' ? entry.header : undefined);
	const recommended =
		typeof entry.recommended === 'number' && Number.isInteger(entry.recommended) ? entry.recommended : undefined;
	const result: CanonicalQuestion = {
		id,
		question,
		options,
		multi: entry.multi === true,
	};
	if (header) result.header = header;
	if (recommended !== undefined) result.recommended = recommended;
	return result;
}

export function canonicalize(params: unknown): CanonicalAsk {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- schema boundary
	const raw = (params ?? {}) as Record<string, unknown>;
	if (!Array.isArray(raw.questions) || raw.questions.length === 0) {
		throw new Error('Error: at least one question with options is required');
	}
	return { questions: raw.questions.map(toQuestion) };
}
