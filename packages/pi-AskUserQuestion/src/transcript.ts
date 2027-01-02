import { type AgentToolResult, type Theme, type ToolRenderResultOptions } from '@earendil-works/pi-coding-agent';
import { Container, Text, type Component } from '@earendil-works/pi-tui';
import type { AskUserQuestionResult } from './types';
import { interpretResultItem } from './result-interpretation';

export function renderCall(): Component {
	return new Container();
}

const HEADER = 'Ask';
const INDENT = '  ';
const CONTINUATION_INDENT = '    ';

function answerLines(result: AgentToolResult<AskUserQuestionResult>, theme: Theme): string[] {
	const details = result.details;
	const header = theme.fg('dim', HEADER);

	if (!details) {
		const message = result.content[0]?.type === 'text' && result.content[0].text ? result.content[0].text : 'No answer';
		return [INDENT + header, `${INDENT}${theme.fg('warning', `\u2717 ${message}`)}`];
	}
	if (details.error) {
		return [INDENT + header, `${INDENT}${theme.fg('warning', `\u2717 ${details.error}`)}`];
	}
	if (details.cancelled) {
		return [];
	}

	const lines: string[] = [INDENT + header];
	for (const item of details.results) {
		lines.push('');
		const displayLabels = (item.options ?? []).map((option) => option.label);
		const interpretation = interpretResultItem(item, displayLabels);

		if (interpretation.kind === 'custom') {
			lines.push(`${INDENT}${theme.fg('muted', item.question)} ${theme.fg('muted', '(custom)')}`);
			const [first, ...rest] = interpretation.text.split('\n');
			lines.push(`${INDENT}${theme.fg('text', theme.bold(first ?? ''))}`);
			for (const line of rest) lines.push(`${CONTINUATION_INDENT}${theme.fg('text', theme.bold(line))}`);
		} else if (interpretation.kind === 'selected') {
			lines.push(`${INDENT}${theme.fg('muted', item.question)}`);
			const answer = item.multi
				? interpretation.labels.join(', ')
				: (interpretation.labels[0] ?? item.selectedLabels[0] ?? '');
			lines.push(`${INDENT}${theme.fg('text', theme.bold(answer))}`);
		} else {
			lines.push(`${INDENT}${theme.fg('muted', item.question)}`);
			const reason = interpretation.reason === 'skipped' ? 'skipped - no answer' : 'unanswered';
			lines.push(`${INDENT}${theme.fg('warning', `\u2717 ${reason}`)}`);
		}
	}
	return lines;
}

export function renderResult(
	result: AgentToolResult<AskUserQuestionResult>,
	_options: ToolRenderResultOptions,
	theme: Theme,
): Component {
	return new Text(answerLines(result, theme).join('\n'), 0, 0);
}
