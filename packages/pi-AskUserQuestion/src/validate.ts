import type { CanonicalAsk, CanonicalQuestion } from './types';
import { isReservedLabel, RECOMMENDED_SUFFIX } from './normalize';
import { MAX_OPTIONS, MIN_OPTIONS } from './schema';

const MAX_HEADER_LENGTH = 40;
function checkHeader(question: CanonicalQuestion, headers: Set<string>, requiresHeader: boolean): string | null {
	if (!requiresHeader) return null;
	const header = question.header?.trim();
	if (header === undefined) return null;
	if (header.length > MAX_HEADER_LENGTH) {
		return `Error: question ${question.id} header exceeds ${MAX_HEADER_LENGTH} characters: ${preview(header)}`;
	}
	const sticky = header.toLowerCase();
	if (headers.has(sticky)) return `Error: question headers must be unique: ${preview(header)}`;
	headers.add(sticky);
	return null;
}

function preview(value: string): string {
	return value.length > 120 ? `${value.slice(0, 120)}...` : value;
}

export function validateCanonical(ask: CanonicalAsk): string | undefined {
	if (ask.questions.length === 0) {
		return 'Error: at least one question with options is required';
	}
	const ids = new Set<string>();
	const requiresHeader = ask.questions.length > 1;
	const headers = new Set<string>();
	for (const question of ask.questions) {
		if (ids.has(question.id)) {
			return `Error: question ids must be unique: ${preview(question.id)}`;
		}
		ids.add(question.id);
		const headerError = checkHeader(question, headers, requiresHeader);
		if (headerError) return headerError;
		if (question.options.length < MIN_OPTIONS || question.options.length > MAX_OPTIONS) {
			return `Error: question ${question.id} must have between ${MIN_OPTIONS} and ${MAX_OPTIONS} options`;
		}
		const labels = new Set<string>();
		for (const option of question.options) {
			if (isReservedLabel(option.label)) {
				return `Error: option labels must not collide with reserved runtime labels: ${preview(option.label)}`;
			}
			if (option.label.endsWith(RECOMMENDED_SUFFIX)) {
				return `Error: option labels must not end with the reserved suffix ${RECOMMENDED_SUFFIX}: ${preview(option.label)}`;
			}
			const sticky = option.label.toLowerCase();
			if (labels.has(sticky)) {
				return `Error: option labels must be unique within a question: ${preview(option.label)}`;
			}
			labels.add(sticky);
		}
		if (
			question.recommended !== undefined &&
			(question.recommended < 0 || question.recommended >= question.options.length)
		) {
			return `Error: recommended index out of range for question ${question.id}`;
		}
	}
	return undefined;
}
