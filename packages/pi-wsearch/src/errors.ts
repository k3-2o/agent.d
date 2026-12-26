/** Typed fetch-routing failures; message strings are user-visible. */

export class HttpError extends Error {
	readonly status: number;

	constructor(status: number, detail?: string) {
		super(`HTTP ${status}${detail ? `: ${detail}` : ''}`);
		this.name = 'HttpError';
		this.status = status;
	}
}

/** Local read impossible: no archive, no reader chain. */
export class UnreadablePageError extends Error {
	constructor(reason: string) {
		super(reason);
		this.name = 'UnreadablePageError';
	}
}
