import { describe, expect, test } from 'bun:test';
import { createAskUserQuestionDefinition } from '../index';
import { plainTheme, textOf } from './helpers';

const def = createAskUserQuestionDefinition();

test('registers under the short tool name', () => {
	expect(def.name).toBe('ask');
	expect(def.label).toBe('Ask');
});

const validParams = {
	questions: [
		{
			id: 'a',
			header: 'DB?',
			question: 'DB?',
			options: [
				{ label: 'SQLite', value: 'sqlite' },
				{ label: 'Postgres', value: 'pg' },
			],
			recommended: 0,
		},
	],
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function stubUi() {
	let mounted = false;
	let resolveDone!: (value: unknown) => void;
	const notifications: Array<[string, string]> = [];
	const resultPromise = new Promise<unknown>((resolve) => {
		resolveDone = resolve;
	});
	const ui = {
		notify: (message: string, level: string) => {
			notifications.push([message, level]);
		},
		custom: (factory: unknown) => {
			(factory as (tui: unknown, theme: unknown, kb: unknown, done: (v: unknown) => void) => void)(
				{ requestRender: () => {} },
				{ fg: (_c: string, t: string) => t, bold: (t: string) => t },
				null,
				resolveDone,
			);
			mounted = true;
			return resultPromise;
		},
	};
	return { ui, isMounted: () => mounted, finish: resolveDone, notifications };
}

describe('call row rendering', () => {
	test('renderCall renders nothing: no question, no options, no raw args', () => {
		const component = def.renderCall?.(validParams, plainTheme, {} as never) as {
			render(width: number): readonly string[];
		};
		expect(component.render(80)).toEqual([]);
	});
});

describe('tool lifecycle', () => {
	test('validation failures return isError with a precise message (BUG-12)', async () => {
		const res = await def.execute(
			't1',
			{ questions: [{ question: 'Q', header: 'Solo', options: [{ label: 'Solo' }] }] },
			undefined,
			undefined,
			{ hasUI: true } as never,
		);
		expect(res.isError).toBe(true);
		expect(res.details?.error).toContain('2 and 5');
	});

	test('no-UI runs return isError (BUG-12)', async () => {
		const res = await def.execute('t2', validParams, undefined, undefined, {
			hasUI: false,
		} as never);
		expect(res.isError).toBe(true);
		expect(res.details?.error).toBe('UI not available');
	});

	test('prepareArguments preserves multi so the dialog can offer multi-select', () => {
		const prepared = def.prepareArguments?.({
			questions: [{ question: 'Pick', options: [{ label: 'A' }, { label: 'B' }], multi: true }],
		}) as never;
		const first = (prepared as { questions: Array<Record<string, unknown>> }).questions[0];
		expect(first?.multi).toBe(true);
	});

	test('abort closes an already-open dialog and releases the slot (BUG-09)', async () => {
		const toolDef = createAskUserQuestionDefinition();
		const controller = new AbortController();
		const { ui, isMounted, finish } = stubUi();
		const exec = toolDef.execute('t4', validParams, controller.signal, undefined, {
			hasUI: true,
			ui,
		} as never);
		// oxlint-disable-next-line eslint/no-await-in-loop -- polling the async mount: sequential by nature
		for (let i = 0; i < 5 && !isMounted(); i++) await sleep(2);
		expect(isMounted()).toBe(true);
		controller.abort();
		const res = await exec;
		expect(res.details?.cancelled).toBe(true);
		expect(textOf(res)).toContain('cancelled');
		expect(res.isError).toBe(true);
		expect(finish).toBeDefined();
	});

	test('cancel resolves with content for the model and structured details (single)', async () => {
		const { ui, isMounted, finish } = stubUi();
		const exec = def.execute('t6', validParams, undefined, undefined, {
			hasUI: true,
			ui,
		} as never);
		// oxlint-disable-next-line eslint/no-await-in-loop -- polling the async mount: sequential by nature
		for (let i = 0; i < 5 && !isMounted(); i++) await sleep(2);
		finish(null);
		const res = await exec;
		expect(res.content[0]?.type).toBe('text');
		expect(res.details?.cancelled).toBe(true);
		expect(res.isError).toBe(true);
	});

	test('execute never notifies: answer completes silently', async () => {
		const { ui, isMounted, finish, notifications } = stubUi();
		const exec = def.execute('t7', validParams, undefined, undefined, {
			hasUI: true,
			ui,
		} as never);
		// oxlint-disable-next-line eslint/no-await-in-loop -- polling the async mount: sequential by nature
		for (let i = 0; i < 5 && !isMounted(); i++) await sleep(2);
		finish({ results: [{ id: 'a', selectedLabels: ['SQLite'] }] });
		const res = await exec;
		expect(res.details?.results).toHaveLength(1);
		expect(res.isError).toBeUndefined();
		expect(notifications).toEqual([]);
	});

	test('cancel notifies with a struck-through question count', async () => {
		const { ui, isMounted, finish, notifications } = stubUi();
		const exec = def.execute('t8', validParams, undefined, undefined, {
			hasUI: true,
			ui,
		} as never);
		// oxlint-disable-next-line eslint/no-await-in-loop -- polling the async mount: sequential by nature
		for (let i = 0; i < 5 && !isMounted(); i++) await sleep(2);
		finish(null);
		const res = await exec;
		expect(res.details?.cancelled).toBe(true);
		expect(notifications).toHaveLength(1);
		expect(notifications[0]?.[1]).toBe('info');
		const notice = notifications[0]?.[0] ?? '';
		expect(notice.startsWith('\u001b[22m')).toBe(true);
		expect(notice).toContain('\u001b[91m\u2717');
		expect(notice).toContain('\u001b[9mAsked 1 question\u001b[29m');
		expect(notice).not.toContain('\u001b[91mAsked');
	});

	test('abort before display notifies nothing', async () => {
		const { ui, notifications } = stubUi();
		const controller = new AbortController();
		controller.abort();
		const res = await def.execute('t9', validParams, controller.signal, undefined, {
			hasUI: true,
			ui,
		} as never);
		expect(res.details?.cancelled).toBe(true);
		expect(notifications).toEqual([]);
	});
});
