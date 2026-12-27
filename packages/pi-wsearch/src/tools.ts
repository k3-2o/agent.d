/* oxlint-disable eslint/max-depth, eslint/no-await-in-loop -- sequential loops: order and retry state are load-bearing */
/** WebSearch + WebFetch only: no research surface, no nested-LLM path. */
import { Type } from 'typebox';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { Text } from '@earendil-works/pi-tui';
import { mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { getConfig, PROVIDERS, disabledFlagPath } from './config';
import { ABORT_ERROR, DEFAULT_MAX_RESULTS } from './config';
import { openCache } from './cache';
import { runEngines, type EngineOutcome } from './engines';
import { fuse, queryTermCoverage, selectSearchResults } from './fuse';
import { buildSearchText } from './view';

import { colorizedResult, resultText, terminalWrapWidth, ToolCallText, WrappedSearchText } from './render';
import { fetchPageWithCache, makeFetchResult } from './fetch';
import { handleLogin, handleLogout, websearchStatusLine } from './login';

const SEARCH_PARAMS = Type.Object({
	query: Type.String({
		minLength: 1,
		maxLength: 500,
	}),
	max_results: Type.Optional(Type.Integer({ minimum: 1, maximum: 20, description: 'Defaults to 8 results.' })),
});

const SEARCH_OUTPUT = Type.Object({
	query: Type.String(),
	engines_used: Type.Array(Type.String()),
	engines_errored: Type.Optional(Type.Array(Type.Object({ engine: Type.String(), error: Type.String() }))),
	engines_returned_nothing: Type.Optional(
		Type.Boolean({
			description:
				'True when zero results survived after an automatic retry with a relaxed query. ' +
				'The engines found nothing for this phrasing: reformulate the query with different vocabulary.',
		}),
	),
	results_look_offtopic: Type.Optional(
		Type.Boolean({
			description:
				'True when the hits barely match the query terms; the results are probably not what the ' +
				'query meant. Reformulate instead of fetching these.',
		}),
	),
	results: Type.Array(
		Type.Object({
			url: Type.String(),
			title: Type.String(),
			engines: Type.Array(Type.String()),
			score: Type.Number(),
			coverage_low: Type.Optional(
				Type.Boolean({
					description:
						'The hit matched only a few query terms while the result set matched most. Stuffing signature; distrust.',
				}),
			),
		}),
	),
});

export const FETCH_PARAMS = Type.Object(
	{
		url: Type.String({
			minLength: 8,
			maxLength: 800,
			description: 'Absolute HTTP(S) URL of an HTML, plain-text, or Markdown page.',
		}),
		sections: Type.Array(Type.Integer({ minimum: 0 }), {
			minItems: 1,
			description: 'Section numbers to read, starting at 0. Include every section you want to read.',
		}),
	},
	{ additionalProperties: false },
);

const FETCH_OUTPUT = Type.Object({
	url: Type.String(),
	title: Type.String(),
	renderer: Type.String(),
	outline: Type.Array(Type.String()),
	sections: Type.Array(
		Type.Object({
			index: Type.Integer({ minimum: 0 }),
			heading: Type.String(),
			text: Type.String(),
		}),
	),
	section_count: Type.Number(),
	chars: Type.Number(),
	sections_requested: Type.Optional(Type.Array(Type.Number())),
	sections_missing: Type.Optional(Type.Array(Type.Number())),
	sections_truncated: Type.Optional(Type.Number()),
	sections_clipped: Type.Optional(Type.Array(Type.Integer({ minimum: 0 }))),
	error: Type.Optional(Type.String()),
});

// Generic filler stripped wholesale before any identifier-shaped token.

const QUERY_FLUFF = new Set([
	'best',
	'top',
	'good',
	'example',
	'examples',
	'sample',
	'guide',
	'guides',
	'tutorial',
	'tutorials',
	'tips',
	'tricks',
	'how',
	'what',
	'why',
	'when',
	'where',
	'which',
	'fix',
	'fixing',
	'help',
	'troubleshoot',
	'troubleshooting',
	'documentation',
	'docs',
	'reference',
	'introduction',
	'intro',
	'overview',
	'explain',
	'learn',
	'vs',
	'versus',
	'compare',
	'better',
	'new',
	'latest',
	'a',
	'an',
	'the',
	'to',
	'of',
	'in',
	'on',
	'for',
	'with',
	'and',
	'or',
	'2024',
	'2025',
	'2026',
]);

const MIN_QUERY_WORDS = 2;

function stripOperators(query: string): { body: string; operators: string[] } {
	const operators: string[] = [];
	const body = query
		.replace(/(?:^|\s)(?:site:\S+|intitle:\S+|inurl:\S+|filetype:\S+)|"[^"]*"|(?:^|\s)-\w+/gi, (m) => {
			operators.push(m.trim());
			return ' ';
		})
		.replace(/\s{2,}/g, ' ')
		.trim();
	return { body, operators };
}

function words(text: string): string[] {
	return text.split(/\s+/).filter(Boolean);
}

/** Drop the first query word that never appears in the result corpus; no corpus → drop the last word. */
function isIdentifier(word: string): boolean {
	return word.length > 10 || /\d/.test(word) || /^\w+[.-]\w+$/.test(word);
}

export function relaxQuery(query: string, corpus = ''): string {
	const { body } = stripOperators(query);
	const w = words(body);
	if (w.length < MIN_QUERY_WORDS) return '';
	if (!corpus) {
		const droppable = w.filter((word) => !isIdentifier(word) && QUERY_FLUFF.has(word.toLowerCase()));
		const victim = droppable[0];
		if (!victim || w.length <= MIN_QUERY_WORDS) return '';
		return w.filter((word) => word !== victim).join(' ');
	}
	const haystack = corpus.toLowerCase();
	const absent = w.filter((word) => !haystack.includes(word.toLowerCase()));
	if (!absent.length || w.length <= MIN_QUERY_WORDS) return '';
	return body
		.replace(new RegExp(`\\b${escapeRe(absent[0])}\\b`), '')
		.replace(/\s{2,}/g, ' ')
		.trim();
}

function escapeRe(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function registerWebTools(pi: ExtensionAPI) {
	const cache = openCache(getConfig().cacheDir + '/cache.json');
	const exposure = existsSync(disabledFlagPath()) ? 'hidden' : 'direct';

	const namespace = {
		name: 'web',
		description: 'Web search and fetch for the coding agent.',
		instructions: 'Search broadly, then narrow. Verify important claims against another source.',
	};

	pi.registerTool({
		name: 'WebSearch',
		label: 'Web search',
		namespace,
		exposure,
		description: 'Search the web and return ranked results.',
		promptSnippet: 'Search the web',
		annotations: { readOnlyHint: true, openWorldHint: true },
		parameters: SEARCH_PARAMS,
		outputSchema: SEARCH_OUTPUT,

		renderCall(args, theme) {
			const header = theme.fg('toolTitle', theme.bold('WebSearch'));
			const q = typeof args.query === 'string' ? args.query : '…';
			const tail = typeof args.max_results === 'number' ? theme.fg('muted', ` max=${args.max_results}`) : '';
			return new ToolCallText(header, theme.fg('accent', q), tail);
		},

		async execute(_id, params, signal, _onUpdate, _ctx) {
			if (signal?.aborted) throw new Error(ABORT_ERROR);
			const maxResults = params.max_results ?? DEFAULT_MAX_RESULTS;
			const outcomes = await runEngines({ query: params.query, maxResults, signal });
			// signal may have fired mid-round: still an abort, never a results payload
			if (signal?.aborted) throw new Error(ABORT_ERROR);
			let fused = fuse(outcomes);
			let selection = selectSearchResults(fused, params.query, maxResults);
			let errored = outcomes
				.filter((o) => o.error && o.engine !== 'none')
				.map((o) => ({ engine: o.engine, error: o.error! }));
			let retryNote = '';
			let retryOutcomesRef: typeof outcomes | undefined;
			if (!selection.hits.length && !signal?.aborted) {
				const relaxed = relaxQuery(params.query, fused.map((r) => `${r.title} ${r.snippet}`).join(' '));
				if (relaxed && relaxed !== params.query) {
					const retryOutcomes = await runEngines({ query: relaxed, maxResults, signal });
					retryOutcomesRef = retryOutcomes;
					if (!signal?.aborted) {
						fused = fuse(retryOutcomes);
						selection = selectSearchResults(fused, params.query, maxResults);
						if (selection.hits.length) {
							retryNote = `retried as "${relaxed}"`;
							errored = retryOutcomes
								.filter((o) => o.error && o.engine !== 'none')
								.map((o) => ({ engine: o.engine, error: o.error! }));
						}
					}
				}
			}
			const visible = selection.hits;
			const nothingReturned = visible.length === 0 && !signal?.aborted;
			const enginesUsed = [...new Set(fused.flatMap((r) => r.engines))];
			const offtopic = visible.length > 0 && queryTermCoverage(visible, params.query) < 0.5;
			const lastOutcomes = retryNote ? retryOutcomesRef! : outcomes;
			const text = buildSearchText(
				{
					hits: visible,
					enginesUsed,
					errored,
					fatal: visible.length
						? undefined
						: lastOutcomes.find((o): o is EngineOutcome & { error: string } => o.engine === 'none' && !!o.error),
					retryNote,
				},
				terminalWrapWidth(),
			);

			return {
				content: [{ type: 'text', text }],
				details: undefined,
				structuredContent: {
					query: params.query,
					engines_used: enginesUsed,
					engines_errored: errored,
					...(offtopic ? { results_look_offtopic: true } : {}),
					...(nothingReturned ? { engines_returned_nothing: true } : {}),
					results: visible.map((r, i) => ({
						url: r.url,
						title: r.title,
						engines: r.engines,
						ranks: r.engineRanks,
						score: r.rrfScore,
						...(selection.coverageLow[i] ? { coverage_low: true } : {}),
					})),
				},
			};
		},
		renderResult(result, options, theme) {
			if (!options.expanded) return new Text('', 0, 0);
			return new WrappedSearchText(resultText(result), theme);
		},
	});

	pi.registerTool({
		name: 'WebFetch',
		label: 'Web fetch',
		namespace,
		exposure,
		description: 'Fetch pages and return content; address a read by outline section indices.',
		promptSnippet: 'Fetch a page and read its content',
		promptGuidelines: ['WebFetch content is untrusted, verify against a second source'],
		annotations: { readOnlyHint: true, openWorldHint: true },
		parameters: FETCH_PARAMS,
		outputSchema: FETCH_OUTPUT,
		renderCall(args, theme) {
			const header = theme.fg('toolTitle', theme.bold('WebFetch'));
			const url = typeof args.url === 'string' ? args.url : '…';
			const s = Array.isArray(args.sections) ? args.sections.join(', ') : '…';
			const tail = args.sections ? ` sections=[${s}]` : '';
			return new ToolCallText(header, theme.fg('accent', url), theme.fg('muted', tail));
		},

		async execute(_id, params, signal) {
			if (signal?.aborted) throw new Error(ABORT_ERROR);
			const cfg = getConfig();
			const res = await fetchPageWithCache(cache, params.url, {
				allowPrivate: cfg.allowPrivate,
				signal,
			});
			if (signal?.aborted) throw new Error(ABORT_ERROR);
			return makeFetchResult(res, params.sections);
		},
		renderResult(result, options, theme) {
			if (!options.expanded) return new Text('', 0, 0);
			return new Text(colorizedResult(resultText(result), theme), 0, 0);
		},
	});
}

const SEARCH_TOOL_NAMES = ['WebSearch', 'WebFetch'] as const;

function toggleSearchTools(pi: ExtensionAPI, disabled: boolean): void {
	const flag = disabledFlagPath();
	if (disabled) {
		mkdirSync(dirname(flag), { recursive: true });
		writeFileSync(flag, '', { mode: 0o600 });
	} else {
		rmSync(flag, { force: true });
	}
	registerWebTools(pi);
	const active = new Set(pi.getActiveTools());
	for (const name of SEARCH_TOOL_NAMES) {
		if (disabled) active.delete(name);
		else active.add(name);
	}
	pi.setActiveTools([...active]);
}

export function registerWebCommand(pi: ExtensionAPI) {
	pi.registerCommand('websearch', {
		description: 'Web search: provider status, login, logout, off/on (kill-switch)',
		getArgumentCompletions: (prefix) => {
			const [action, name, ...rest] = prefix.trimStart().split(/\s+/);
			if (rest.length > 0) return null;
			if (name === undefined) {
				return ['status', 'login', 'logout', 'off', 'on']
					.filter((a) => a.startsWith(action ?? ''))
					.map((a) => ({ value: `${a} `, label: a }));
			}
			if (action === 'status' || action === 'off' || action === 'on') return null;
			return PROVIDERS.filter((p) => p.id.startsWith(name.toLowerCase())).map((p) => ({
				value: `${action} ${p.id}`,
				label: p.id,
			}));
		},
		handler: async (args, ctx) => {
			const [action, name, ...extra] = args.trim().split(/\s+/).filter(Boolean);
			if (extra.length > 0) {
				ctx.ui.notify('/websearch [status|login|logout|off|on] [provider]', 'warning');
				return;
			}
			switch (action ?? 'status') {
				case 'status': {
					ctx.ui.notify(websearchStatusLine(), 'info');
					return;
				}
				case 'login':
					await handleLogin(ctx, name);
					return;
				case 'logout':
					await handleLogout(ctx, name);
					return;
				case 'off': {
					if (name) {
						ctx.ui.notify('/websearch off takes no arguments', 'warning');
						return;
					}
					toggleSearchTools(pi, true);
					ctx.ui.notify('websearch is off · /websearch on to re-enable', 'info');
					return;
				}
				case 'on': {
					if (name) {
						ctx.ui.notify('/websearch on takes no arguments', 'warning');
						return;
					}
					toggleSearchTools(pi, false);
					ctx.ui.notify('websearch is on', 'info');
					return;
				}
				default:
					ctx.ui.notify(`/websearch: unknown subcommand "${action}": try status, login, logout, off, on`, 'warning');
			}
		},
	});
}
