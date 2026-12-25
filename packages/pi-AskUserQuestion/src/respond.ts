import { displayLabelsFor, interpretResultItem } from './result-interpretation';
import type { ResultItem } from './types';

export const CANCELLED_TEXT =
	"User cancelled the question. Do not proceed with assumptions - wait for the user's next instruction.";

export const CANCELLED_BEFORE_DISPLAY_TEXT =
	"Question cancelled before displaying. Do not proceed with assumptions - wait for the user's next instruction.";

export function buildCancelNotice(questionCount: number): string {
	const label = `Asked ${questionCount} question${questionCount === 1 ? '' : 's'}`;
	return `\u001b[22m\u001b[91m\u2717\u001b[39m \u001b[9m${label}\u001b[29m`;
}

function indented(value: string): string {
	return value
		.split('\n')
		.map((line) => `  ${line}`)
		.join('\n');
}

export function formatResultItem(item: ResultItem): string {
	const interpretation = interpretResultItem(item, displayLabelsFor(item));
	if (interpretation.kind === 'custom') {
		return `${item.id} (custom):\n${indented(interpretation.text)}`;
	}
	if (interpretation.kind === 'selected') {
		return `${item.id}: ${interpretation.labels.join(', ')}`;
	}
	return interpretation.reason === 'skipped' ? `${item.id}: (skipped, no answer)` : `${item.id}: (unanswered)`;
}

export function buildSingleResponse(item: ResultItem): string {
	const interpretation = interpretResultItem(item, item.options?.map((option) => option.label) ?? []);
	if (interpretation.kind === 'custom') {
		return `User provided custom input: ${indented(interpretation.text)}`;
	}
	if (interpretation.kind === 'selected') {
		return `User selected: ${interpretation.labels.join(', ')}`;
	}
	return 'User cancelled the question';
}
