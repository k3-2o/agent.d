/** The one home for abort plumbing. Fetch-API trap: an already-aborted
 * signal never fires listeners, so every helper must check `aborted`
 * before attaching. */
import { ABORT_ERROR } from './config';

/** Per-attempt timeout + external-signal forwarding. */
export function withTimeout(
	label: string,
	ms: number,
	signal?: AbortSignal,
): { ctrl: AbortController; done: () => void } {
	const ctrl = new AbortController();
	const t = setTimeout(() => ctrl.abort(new Error(`${label} timeout`)), ms);
	const onAbort = () => ctrl.abort(signal?.reason ?? new Error(ABORT_ERROR));
	if (signal?.aborted) ctrl.abort(signal?.reason ?? new Error(ABORT_ERROR));
	else signal?.addEventListener('abort', onAbort, { once: true });
	return {
		ctrl,
		done: () => {
			clearTimeout(t);
			signal?.removeEventListener('abort', onAbort);
		},
	};
}

/** Sleep that resolves on timeout, rejects on abort. */
export function waitAbortable(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) return reject(new Error(ABORT_ERROR));
		const onAbort = () => {
			clearTimeout(t);
			reject(new Error(ABORT_ERROR));
		};
		const t = setTimeout(() => {
			signal?.removeEventListener('abort', onAbort);
			resolve();
		}, ms);
		signal?.addEventListener('abort', onAbort, { once: true });
	});
}
