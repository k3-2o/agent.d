/** Fail-closed fetch interception for tests: the real network is unreachable
 * unless a handler explicitly delegates via its `real` argument. */

export interface FetchCall {
	url: string;
	init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal };
	/** originals, for explicit passthrough: real(call.raw.input, call.raw.init) */
	raw: { input: RequestInfo | URL; init?: RequestInit };
}

export type FetchHandler = (call: FetchCall, real: typeof fetch) => Response | Promise<Response>;

export function interceptFetch(handle: FetchHandler): { calls: FetchCall[]; restore: () => void } {
	const real = globalThis.fetch;
	const calls: FetchCall[] = [];
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const call: FetchCall = {
			url: String(input),
			init: {
				method: init?.method ?? 'GET',
				headers: (init?.headers ?? {}) as Record<string, string>,
				body: typeof init?.body === 'string' ? init.body : undefined,
				signal: init?.signal ?? undefined,
			},
			raw: { input, init },
		};
		calls.push(call);
		return handle(call, real);
	}) as typeof fetch;
	return {
		calls,
		restore: () => {
			globalThis.fetch = real;
		},
	};
}

export const json = (body: unknown, status = 200): Response =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
