import { displayOptionLabels } from './normalize';
import type { ResultItem } from './types';

type EmptyReason = 'skipped' | 'unanswered';

type ResultInterpretation =
	| { kind: 'custom'; text: string }
	| { kind: 'selected'; labels: string[] }
	| { kind: 'empty'; reason: EmptyReason };

export function displayLabelsFor(item: ResultItem): string[] {
	const options = (item.options ?? []).map((option) => ({ label: option.label, value: option.label }));
	return displayOptionLabels(options, item.recommended);
}

export function interpretResultItem(item: ResultItem, displayLabels: string[]): ResultInterpretation {
	if (item.customInput !== undefined) {
		return { kind: 'custom', text: item.customInput };
	}
	if (item.selectedLabels.length > 0) {
		const labels = item.selectedLabels.map((label) => {
			const index = item.options?.findIndex((option) => option.label === label) ?? -1;
			return index >= 0 ? (displayLabels[index] ?? label) : label;
		});
		return { kind: 'selected', labels };
	}
	return { kind: 'empty', reason: item.unanswered === true ? 'skipped' : 'unanswered' };
}
