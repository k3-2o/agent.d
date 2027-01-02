import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { askUserQuestionParamsSchema } from './schema';
import { canonicalize } from './normalize';
import { validateCanonical } from './validate';
import { componentFor } from './dialog';
import { renderCall, renderResult } from './transcript';
import {
	CANCELLED_BEFORE_DISPLAY_TEXT,
	CANCELLED_TEXT,
	buildCancelNotice,
	buildSingleResponse,
	formatResultItem,
} from './respond';
import type { AskUserQuestionResult, CanonicalAsk, DialogResult } from './types';

function cancelledResult(): AskUserQuestionResult {
	return { results: [], cancelled: true };
}

export const ASK_TOOL_NAME = 'AskUserQuestion';

const fail = (text: string, details: AskUserQuestionResult) => ({
	content: [{ type: 'text' as const, text }],
	details,
	isError: true as const,
});

export function createAskUserQuestionDefinition(): ToolDefinition<
	typeof askUserQuestionParamsSchema,
	AskUserQuestionResult
> {
	return {
		name: ASK_TOOL_NAME,
		label: 'Ask',
		description:
			'Pause to ask only when instructions are ambiguous, requirements or preferences are unclear, or a choice changes the direction of the work. Otherwise pick a sensible default and proceed.',
		parameters: askUserQuestionParamsSchema,
		promptSnippet: 'Ask the user a question',
		executionMode: 'sequential',
		async execute(_toolCallId, params, signal, _onUpdate, ctx) {
			let canonical: CanonicalAsk;
			try {
				canonical = canonicalize(params);
			} catch (error) {
				const message = error instanceof Error ? error.message : 'Error: malformed ask parameters';
				return fail(message, { results: [], error: message });
			}
			const validationError = validateCanonical(canonical);
			if (validationError) {
				return fail(validationError, { results: [], error: validationError });
			}
			if (!ctx.hasUI) {
				return fail('Error: UI not available (running in non-interactive mode)', {
					results: [],
					error: 'UI not available',
				});
			}
			if (signal?.aborted) {
				return fail(CANCELLED_BEFORE_DISPLAY_TEXT, cancelledResult());
			}

			try {
				const result = await ctx.ui.custom<DialogResult | null>((tui, theme, _kb, done) =>
					componentFor(canonical.questions, { tui, theme, signal, done }),
				);

				if (!result) {
					ctx.ui.notify(buildCancelNotice(canonical.questions.length), 'info');
					return fail(CANCELLED_TEXT, cancelledResult());
				}

				const details: AskUserQuestionResult = { results: result.results };
				if (canonical.questions.length === 1 && result.results.length === 1) {
					return {
						content: [
							{
								type: 'text' as const,
								text: buildSingleResponse(result.results[0]),
							},
						],
						details,
					};
				}
				const text = `User answers:\n${result.results.map((item) => formatResultItem(item)).join('\n')}`;
				return { content: [{ type: 'text' as const, text }], details };
			} catch (error) {
				if (error instanceof Error && error.name === 'AbortError') {
					ctx.ui.notify(buildCancelNotice(canonical.questions.length), 'info');
					return fail(CANCELLED_TEXT, cancelledResult());
				}
				throw error;
			}
		},
		renderCall,
		renderResult,
	};
}
