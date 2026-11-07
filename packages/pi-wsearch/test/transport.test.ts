import { describe, expect, test } from 'bun:test';
import { readBodyBounded } from '../src/transport';

describe('readBodyBounded', () => {
	test('cancels the reader when the byte cap is exceeded mid-stream', async () => {
		let cancelled = false;
		const stream = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new Uint8Array([1, 2, 3]));
				controller.enqueue(new Uint8Array([4, 5, 6]));
			},
			cancel() {
				cancelled = true;
			},
		});
		const res = new Response(stream);
		await expect(readBodyBounded(res, 5)).rejects.toThrow('page too large');
		expect(cancelled).toBe(true);
	});

	test('accepts a body under the cap', async () => {
		const res = new Response(new Uint8Array([1, 2, 3]));
		const out = await readBodyBounded(res, 10);
		expect(Array.from(out)).toEqual([1, 2, 3]);
	});
});
