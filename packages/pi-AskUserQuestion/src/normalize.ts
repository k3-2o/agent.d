import type { CanonicalAsk, CanonicalOption, CanonicalQuestion } from './types';

export const OTHER_LABEL = 'Type your own answer';
export const RECOMMENDED_SUFFIX = ' (Recommended)';

export function isReservedLabel(label: string): boolean {
	return label === OTHER_LABEL;
}

function sanitizeCarriageReturns(value: string): string {
	return value.replace(/\r/g, '');
}

function skipCsi(value: string, start: number): number {
	let j = start + 2;
	while (j < value.length) {
		const c = value.charCodeAt(j);
		if (c >= 0x40 && c <= 0x7e) return j + 1;
		j += 1;
	}
	return j;
}

function skipOscLike(value: string, start: number): number {
	let j = start + 2;
	while (j < value.length) {
		const c = value.charCodeAt(j);
		if (c === 0x07) return j + 1;
		if (c === 0x1b) return value.charCodeAt(j + 1) === 0x5c ? j + 2 : j + 1;
		j += 1;
	}
	return j;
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
				i = skipOscLike(value, i);
				continue;
			}
			if (next === 0x5c) {
				i += 2;
				continue;
			}
			i += 1;
			continue;
		}
		if (code === 0x09 || code === 0x0a) {
			out.push(value.charAt(i));
			i += 1;
			continue;
		}
		if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) {
			i += 1;
			continue;
		}
		out.push(value.charAt(i));
		i += 1;
	}
	return out.join('');
}

function sanitizeText(value: string): string {
	const m = /\}\s*,\s*\{\s*"(?:label|description|value)"\s*:/.exec(value);
	if (!m) return value;
	return value.slice(0, m.index).replace(/[\s"',:;]+$/, '');
}

function clean(value: string | undefined): string | undefined {
	if (typeof value !== 'string') return undefined;
	const cleaned = sanitizeText(sanitizeForDisplay(value).trim());
	return cleaned === '' ? undefined : cleaned;
}

export function displayOptionLabels(options: CanonicalOption[], recommended?: number): string[] {
	const badged = options.map((option, index) => {
		const base = sanitizeCarriageReturns(option.label);
		if (recommended !== index || base.endsWith(RECOMMENDED_SUFFIX)) return base;
		return `${base}${RECOMMENDED_SUFFIX}`;
	});
	const seen = new Map<string, number>();
	return badged.map((label) => {
		if (isReservedLabel(label)) return label;
		const count = seen.get(label) ?? 0;
		seen.set(label, count + 1);
		return count === 0 ? label : `${label} (${count + 1})`;
	});
}

function toOption(value: unknown): CanonicalOption {
	if (!value || typeof value !== 'object') {
		throw new Error('Error: every option must be an object with a label');
	}
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- guarded object boundary above
	const entry = value as Record<string, unknown>;
	const label = clean(typeof entry.label === 'string' ? entry.label : undefined);
	if (!label) throw new Error('Error: every option must have a label');
	const result: CanonicalOption = { label, value: label };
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
