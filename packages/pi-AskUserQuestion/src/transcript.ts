import { type AgentToolResult, type Theme, type ToolRenderResultOptions } from '@earendil-works/pi-coding-agent';
import { Container, Text, type Component } from '@earendil-works/pi-tui';
import type { AskUserQuestionResult } from './types';
import { displayLabelsFor, interpretResultItem } from './result-interpretation';

export interface AskRendererState {
	stashed?: AskUserQuestionResult;
	permanent?: boolean;
}

interface RenderContext {
	state?: AskRendererState;
	invalidate?: () => void;
}

export function renderCall(): Component {
	return new Container();
}

function answerLines(result: AgentToolResult<AskUserQuestionResult>, theme: Theme): string[] {
	const details = result.details;
	const lines: string[] = [];

	if (!details) {
		const message = result.content[0]?.type === 'text' && result.content[0].text ? result.content[0].text : 'No answer';
		return [theme.fg('warning', `\u2717 ${message}`)];
	}
	if (details.error) {
		return [theme.fg('warning', `\u2717 ${details.error}`)];
	}
	if (details.cancelled || details.results.length === 0) {
		return [theme.fg('warning', '\u2717 Cancelled')];
	}

	const multiple = details.results.length > 1;
	for (const item of details.results) {
		const header = item.header ? theme.fg('muted', `[${item.header}] `) : '';
		const scope = multiple ? `${header}${theme.fg('text', item.question)} \u2192 ` : '';
		const displayLabels = displayLabelsFor(item);
		const interpretation = interpretResultItem(item, displayLabels);

		if (interpretation.kind === 'custom') {
			const [first, ...rest] = interpretation.text.split('\n');
			lines.push(
				`${scope}${theme.fg('success', '\u2713')} ${theme.fg('muted', '(custom)')} ${theme.fg('text', first ?? '')}`,
			);
			for (const line of rest) lines.push(`    ${theme.fg('text', line)}`);
		} else if (interpretation.kind === 'selected') {
			const answer = item.multi
				? interpretation.labels.join(', ')
				: (interpretation.labels[0] ?? item.selectedLabels[0] ?? '');
			lines.push(`${scope}${theme.fg('success', '\u2713')} ${theme.fg('toolOutput', answer)}`);
		} else {
			const reason = interpretation.reason === 'skipped' ? 'skipped - no answer' : 'unanswered';
			lines.push(`${scope}${theme.fg('warning', `\u2717 ${reason}`)}`);
		}
	}
	return lines;
}

export function renderResult(
	result: AgentToolResult<AskUserQuestionResult>,
	_options: ToolRenderResultOptions,
	theme: Theme,
	context?: RenderContext,
): Component {
	const state = context?.state;
	if (state && state.stashed === result.details) {
		if (state.permanent) {
			return new Text('', 0, 0);
		}
		return new Text(answerLines(result, theme).join('\n'), 0, 0);
	}
	if (state) {
		state.stashed = result.details;
		const invalidate = context?.invalidate;
		if (invalidate) {
			setTimeout(() => {
				try {
					invalidate();
				} catch (error) {
					console.warn('ask: transcript invalidation failed', error);
				}
			}, 0);
		}
	}
	return new Text(answerLines(result, theme).join('\n'), 0, 0);
}
