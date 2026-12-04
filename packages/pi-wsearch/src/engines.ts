import { getConfig, sanitizeError, type ProviderKey } from './config';
import { ABORT_ERROR, DEFAULT_MAX_RESULTS } from './config';

export interface SearchHit {
	title: string;
	url: string;
	snippet: string;
	date?: string;
}

export interface EngineOutcome {
	engine: string;
	hits: SearchHit[];
	error?: string;
}

export interface SearchOptions {
	query: string;
	maxResults?: number;
	engines?: EngineName[];
	signal?: AbortSignal;
}

type EngineSearch = (key: string, opts: SearchOptions, signal?: AbortSignal) => Promise<SearchHit[]>;

const ENGINES: Record<string, { key: ProviderKey; search: EngineSearch }> = {
	serper: {
		key: 'serperKey',
		search: async (key, opts, signal) => {
			const d = await postJson<{ organic?: { title?: string; link?: string; snippet?: string; date?: string }[] }>(
				'https://google.serper.dev/search',
				{ q: opts.query, num: maxResults(opts), gl: 'us' },
				jsonHeaders({ 'X-API-KEY': key }),
				signal,
			);
			return (d.organic ?? [])
				.filter((r) => r?.link)
				.map((r) => ({
					title: r.title ?? r.link!,
					url: r.link!,
					snippet: r.snippet ?? '',
					date: r.date,
				}));
		},
	},
	tavily: {
		key: 'tavilyKey',
		search: async (key, opts, signal) => {
			const { query, domain } = extractSiteOperator(opts.query);
			const body: Record<string, unknown> = {
				query,
				max_results: maxResults(opts),
				search_depth: 'basic',
				topic: 'general',
			};
			if (domain) body.include_domains = [domain];
			const d = await postJson<{
				results?: { title?: string; url?: string; content?: string; published_date?: string }[];
			}>('https://api.tavily.com/search', body, jsonHeaders({ Authorization: `Bearer ${key}` }), signal);
			return (d.results ?? [])
				.filter((r) => r?.url)
				.map((r) => ({
					title: r.title ?? r.url!,
					url: r.url!,
					snippet: r.content ?? '',
					date: r.published_date,
				}));
		},
	},
	exa: {
		key: 'exaKey',
		search: async (key, opts, signal) => {
			const { query, domain } = extractSiteOperator(opts.query);
			const body: Record<string, unknown> = {
				query,
				numResults: maxResults(opts),
				contents: { highlights: true },
			};
			if (domain) body.includeDomains = [domain];
			const d = await postJson<{
				results?: { title?: string; url?: string; highlights?: string[]; publishedDate?: string }[];
			}>('https://api.exa.ai/search', body, jsonHeaders({ 'x-api-key': key }), signal);
			return (d.results ?? [])
				.filter((r) => r?.url)
				.map((r) => ({
					title: r.title ?? r.url!,
					url: r.url!,
					snippet: (r.highlights ?? []).join(' '),
					date: r.publishedDate,
				}));
		},
	},
	brave: {
		key: 'braveKey',
		search: async (key, opts, signal) => {
			const url = new URL('https://api.search.brave.com/res/v1/web/search');
			url.searchParams.set('q', opts.query);
			url.searchParams.set('count', String(maxResults(opts)));
			url.searchParams.set('extra_snippets', 'true');
			url.searchParams.set('text_decorations', 'false');
			url.searchParams.set('safesearch', 'moderate');
			const d = await getJson<{
				web?: {
					results?: { title?: string; url?: string; description?: string; extra_snippets?: string[]; age?: string }[];
				};
			}>(url.toString(), { Accept: 'application/json', 'X-Subscription-Token': key }, signal);
			return (d.web?.results ?? [])
				.filter((r) => r?.url)
				.map((r) => ({
					title: r.title ?? r.url!,
					url: r.url!,
					snippet: [r.description, ...(r.extra_snippets ?? [])].filter(Boolean).join('\n'),
					date: r.age,
				}));
		},
	},
	jina: {
		key: 'jinaKey',
		search: async (key, opts, signal) => {
			const url = new URL('https://s.jina.ai/');
			url.searchParams.set('q', opts.query);
			url.searchParams.set('count', String(maxResults(opts)));
			const d = await getJson<{
				data?: { title?: string | null; url?: string | null; description?: string | null; content?: string | null }[];
			}>(
				url.toString(),
				{
					Accept: 'application/json',
					'X-Respond-With': 'no-content',
					'X-Retain-Images': 'none',
					Authorization: `Bearer ${key}`,
				},
				signal,
			);
			return (d.data ?? [])
				.filter((r) => r?.url)
				.map((r) => ({
					title: r.title ?? r.url!,
					url: r.url!,
					snippet: r.description?.trim() || r.content?.trim() || '',
				}));
		},
	},
	kagi: {
		key: 'kagiKey',
		search: async (key, opts, signal) => {
			const url = new URL('https://kagi.com/api/v1/search');
			url.searchParams.set('q', opts.query);
			url.searchParams.set('limit', String(maxResults(opts)));
			const d = await getJson<{
				data?: {
					search?: {
						url?: string;
						link?: string;
						title?: string;
						t?: string;
						snippet?: string;
						s?: string;
						published?: string;
					}[];
				};
			}>(url.toString(), { Accept: 'application/json', Authorization: `Bot ${key}` }, signal);
			return (d.data?.search ?? [])
				.filter((r) => r?.url || r?.link)
				.map((r) => ({
					title: r.title ?? r.t ?? r.url ?? r.link!,
					url: r.url ?? r.link!,
					snippet: r.snippet ?? r.s ?? '',
					date: r.published,
				}));
		},
	},
	you: {
		key: 'youKey',
		search: async (key, opts, signal) => {
			const d = await postJson<{
				results?: {
					web?: { url?: string; title?: string; description?: string; snippets?: string[]; page_age?: string }[];
					news?: { url?: string; title?: string; description?: string; page_age?: string }[];
				};
			}>(
				'https://ydc-index.io/v1/search',
				{ query: opts.query, count: maxResults(opts), safesearch: 'moderate' },
				jsonHeaders({ 'X-API-Key': key }),
				signal,
			);
			return [
				...(d.results?.web ?? []).map((w) => ({
					title: w.title ?? w.url ?? '',
					url: w.url ?? '',
					snippet: w.snippets?.join('\n') || w.description || '',
					date: w.page_age,
				})),
				...(d.results?.news ?? []).map((n) => ({
					title: n.title ?? n.url ?? '',
					url: n.url ?? '',
					snippet: n.description || '',
					date: n.page_age,
				})),
			].filter((r) => r.url);
		},
	},
	firecrawl: {
		key: 'firecrawlKey',
		search: async (key, opts, signal) => {
			type FcHit = { url?: string; title?: string; description?: string; snippet?: string; markdown?: string };
			const d = await postJson<{ success?: boolean; data?: { web?: FcHit[] } | FcHit[]; results?: FcHit[] }>(
				'https://api.firecrawl.dev/v2/search',
				{ query: opts.query, limit: maxResults(opts), sources: ['web'] },
				jsonHeaders({ Accept: 'application/json', Authorization: `Bearer ${key}` }),
				signal,
			);
			const web: FcHit[] = Array.isArray(d.data) ? d.data : (d.data?.web ?? d.results ?? []);
			return web
				.filter((r) => r?.url)
				.map((r) => ({
					title: r.title ?? r.url!,
					url: r.url!,
					snippet: r.description ?? r.snippet ?? r.markdown ?? '',
				}));
		},
	},
	tinyfish: {
		key: 'tinyfishKey',
		search: async (key, opts, signal) => {
			const url = new URL('https://api.search.tinyfish.ai');
			url.searchParams.set('query', opts.query);
			if (opts.maxResults) url.searchParams.set('num_results', String(opts.maxResults));
			const d = await getJson<{ results?: { url?: string; title?: string; snippet?: string; position?: number }[] }>(
				url.toString(),
				{ Accept: 'application/json', 'X-API-Key': key },
				signal,
			);
			return (d.results ?? [])
				.filter((r) => r?.url)
				.map((r) => ({ title: r.title ?? r.url!, url: r.url!, snippet: r.snippet ?? '' }));
		},
	},
	parallel: {
		key: 'parallelKey',
		search: async (key, opts, signal) => {
			const { query, domain } = extractSiteOperator(opts.query);
			const advanced_settings: Record<string, unknown> = {
				max_results: maxResults(opts),
				excerpt_settings: { max_chars_per_result: 2_000 },
			};
			if (domain) advanced_settings.source_policy = { include_domains: [domain] };
			const d = await postJson<{
				results?: { url?: string; title?: string | null; publish_date?: string | null; excerpts?: string[] }[];
			}>(
				'https://api.parallel.ai/v1/search',
				{ search_queries: [query], mode: 'fast', advanced_settings },
				jsonHeaders({ 'x-api-key': key }),
				signal,
			);
			return (d.results ?? [])
				.filter((r) => r?.url)
				.slice(0, maxResults(opts))
				.map((r) => {
					const hit: SearchHit = {
						title: r.title ?? r.url!,
						url: r.url!,
						snippet: (r.excerpts ?? []).join(' '),
					};
					if (r.publish_date) hit.date = r.publish_date;
					return hit;
				});
		},
	},
	keenable: {
		key: 'keenableKey',
		search: async (key, opts, signal) => {
			const { query, domain } = extractSiteOperator(opts.query);
			const body: Record<string, unknown> = {
				query,
				mode: 'pro',
				max_results: maxResults(opts),
				snippet_max_length: 2_000,
				disable_cards: true,
			};
			if (domain) body.site = domain;
			const d = await postJson<{
				results?: { title?: string | null; url?: string; snippet?: string; published_at?: string | null }[];
			}>('https://api.keenable.ai/v1/search', body, jsonHeaders({ 'X-API-Key': key }), signal);
			return (d.results ?? [])
				.filter((r) => r?.url)
				.slice(0, maxResults(opts))
				.map((r) => {
					const hit: SearchHit = {
						title: r.title ?? r.url!,
						url: r.url!,
						snippet: r.snippet ?? '',
					};
					if (r.published_at) hit.date = r.published_at;
					return hit;
				});
		},
	},
};

type EngineName = keyof typeof ENGINES;

const jsonHeaders = (extra: Record<string, string> = {}) => ({
	'Content-Type': 'application/json',
	...extra,
});

export async function postJson<T>(
	url: string,
	body: unknown,
	headers: Record<string, string>,
	signal?: AbortSignal,
): Promise<T> {
	return request<T>(url, { method: 'POST', headers, body: JSON.stringify(body) }, signal);
}

async function getJson<T>(url: string, headers: Record<string, string>, signal?: AbortSignal): Promise<T> {
	return request<T>(url, { method: 'GET', headers }, signal);
}

async function request<T>(
	url: string,
	init: { method: string; headers: Record<string, string>; body?: string },
	signal?: AbortSignal,
): Promise<T> {
	const ctrl = new AbortController();
	const t = setTimeout(() => ctrl.abort(new Error('engine timeout')), 12_000);
	const onAbort = () => ctrl.abort(signal?.reason ?? new Error(ABORT_ERROR));
	// An already-aborted signal never fires abort listeners: pre-abort so the
	// fetch rejects immediately instead of running its full timeout.
	if (signal?.aborted) ctrl.abort(signal?.reason ?? new Error(ABORT_ERROR));
	else signal?.addEventListener('abort', onAbort, { once: true });
	try {
		const res = await fetch(url, { method: init.method, headers: init.headers, body: init.body, signal: ctrl.signal });
		if (!res.ok) {
			const txt = await res.text().catch(() => '');
			throw new Error(`HTTP ${res.status}: ${txt.slice(0, 160)}`);
		}
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- pi/JSON boundary cast
		return (await res.json()) as T;
	} finally {
		clearTimeout(t);
		signal?.removeEventListener('abort', onAbort);
	}
}

function extractSiteOperator(query: string): { query: string; domain?: string } {
	const m = /(?:^|\s)site:([a-z0-9.-]+[a-z0-9])(?:\s|$)/i.exec(query);
	if (!m) return { query };
	return {
		query: query
			.replace(m[0], ' ')
			.replace(/\s{2,}/g, ' ')
			.trim(),
		domain: m[1].toLowerCase(),
	};
}

const maxResults = (opts: SearchOptions): number => opts.maxResults ?? DEFAULT_MAX_RESULTS;

function parseEngineList(raw: string | undefined): EngineName[] | undefined {
	if (!raw) return undefined;
	const out: EngineName[] = [];
	for (const s of raw.split(',')) {
		const t = s.trim().toLowerCase();
		if (!t) continue;
		if (Object.hasOwn(ENGINES, t)) out.push(t);
	}
	return out.length ? out : undefined;
}

const deadEngines = new Set<string>();
const STABLE_ENGINE_ERROR = /HTTP 40[123]/;

export function clearDeadEngines(): void {
	deadEngines.clear();
}

export async function runEngines(opts: SearchOptions): Promise<EngineOutcome[]> {
	const cfg = getConfig();
	const wanted = opts.engines ?? parseEngineList(cfg.searchEngines);
	const selected = Object.entries(ENGINES).filter(([id, def]) => !!cfg[def.key] && (!wanted || wanted.includes(id)));
	const chosen = selected.filter(([id]) => !deadEngines.has(id));
	if (chosen.length === 0) {
		// selected-but-dead means KEYS EXIST and the engines were temp-banned
		// (stable HTTP 401/402/403): the old wording lied about the cause.
		const error =
			selected.length > 0
				? 'all configured engines are temporarily unavailable (HTTP 401/402/403); try again later'
				: wanted?.length
					? `no configured engines match the requested set (${wanted.join(', ')})`
					: 'no search engine keys configured; run /websearch to add one';
		return [{ engine: 'none', hits: [], error }];
	}
	return Promise.all(
		chosen.map(async ([id, def]) => {
			let hits: SearchHit[] = [];
			let error: string | undefined;
			try {
				// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- pi/JSON boundary cast
				hits = await def.search(cfg[def.key] as string, opts, opts.signal);
			} catch (e) {
				error = sanitizeError(e);
			}
			if (error && STABLE_ENGINE_ERROR.test(error)) deadEngines.add(id);
			return { engine: id, hits, error };
		}),
	);
}
