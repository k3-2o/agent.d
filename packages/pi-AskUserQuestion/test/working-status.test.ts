import { describe, expect, test } from 'bun:test';
import askUserQuestion from '../index';

type Handler = (event: unknown, ctx: unknown) => unknown;

function setup() {
	const handlers: Record<string, Handler> = {};
	const workingMessages: Array<string | undefined> = [];
	const pi = {
		registerTool: () => {},
		on: (event: string, handler: Handler) => {
			handlers[event] = handler;
		},
	};
	askUserQuestion(pi as never);
	const ctx = { ui: { setWorkingMessage: (message?: string) => workingMessages.push(message) } };
	return { handlers, workingMessages, ctx };
}

const assistantStreamingAsk = {
	role: 'assistant',
	content: [{ type: 'toolCall', id: 'c1', name: 'AskUserQuestion', arguments: {} }],
};

describe('working status while ask streams', () => {
	test('streaming an ask toolCall sets the working message', () => {
		const { handlers, workingMessages, ctx } = setup();
		handlers['message_update']?.({ message: assistantStreamingAsk }, ctx);
		expect(workingMessages).toEqual(['Asking Questions']);
	});

	test('repeated tokens for the same ask call keep the working message set', () => {
		const { handlers, workingMessages, ctx } = setup();
		handlers['message_update']?.({ message: assistantStreamingAsk }, ctx);
		handlers['message_update']?.({ message: assistantStreamingAsk }, ctx);
		handlers['message_update']?.({ message: assistantStreamingAsk }, ctx);
		expect(workingMessages).toEqual(['Asking Questions', 'Asking Questions', 'Asking Questions']);
	});

	test('a swapped ui between events still receives the message', () => {
		const { handlers } = setup();
		const firstUi: Array<string | undefined> = [];
		const secondUi: Array<string | undefined> = [];
		handlers['message_update']?.({ message: assistantStreamingAsk }, {
			ui: { setWorkingMessage: (m?: string) => firstUi.push(m) },
		} as never);
		handlers['tool_execution_end']?.({ toolName: 'AskUserQuestion' }, {
			ui: { setWorkingMessage: (m?: string) => secondUi.push(m) },
		} as never);
		expect(firstUi).toHaveLength(1);
		expect(firstUi[0]).toBe('Asking Questions');
		expect(secondUi).toHaveLength(1);
		expect(secondUi[0]).toBeUndefined();
	});

	test('streaming other tools never touches the working message', () => {
		const { handlers, workingMessages, ctx } = setup();
		const other = {
			role: 'assistant',
			content: [{ type: 'toolCall', id: 'c1', name: 'bash', arguments: {} }],
		};
		handlers['message_update']?.({ message: other }, ctx);
		expect(workingMessages).toEqual([]);
	});

	test('non-assistant messages are ignored', () => {
		const { handlers, workingMessages, ctx } = setup();
		handlers['message_update']?.({ message: { role: 'user', content: [] } }, ctx);
		expect(workingMessages).toEqual([]);
	});

	test('ask execution end restores the default working message', () => {
		const { handlers, workingMessages, ctx } = setup();
		handlers['message_update']?.({ message: assistantStreamingAsk }, ctx);
		handlers['tool_execution_end']?.({ toolName: 'AskUserQuestion' }, ctx);
		expect(workingMessages).toHaveLength(2);
		expect(workingMessages[0]).toBe('Asking Questions');
		expect(workingMessages[1]).toBeUndefined();
	});

	test('a non-ask execution end leaves the message in place', () => {
		const { handlers, workingMessages, ctx } = setup();
		handlers['message_update']?.({ message: assistantStreamingAsk }, ctx);
		handlers['tool_execution_end']?.({ toolName: 'bash' }, ctx);
		expect(workingMessages).toEqual(['Asking Questions']);
	});

	test('agent end restores the default after an interrupted stream', () => {
		const { handlers, workingMessages, ctx } = setup();
		handlers['message_update']?.({ message: assistantStreamingAsk }, ctx);
		handlers['agent_end']?.({}, ctx);
		expect(workingMessages).toHaveLength(2);
		expect(workingMessages[0]).toBe('Asking Questions');
		expect(workingMessages[1]).toBeUndefined();
	});

	test('a second ask announces again after the first restored', () => {
		const { handlers, workingMessages, ctx } = setup();
		handlers['message_update']?.({ message: assistantStreamingAsk }, ctx);
		handlers['tool_execution_end']?.({ toolName: 'AskUserQuestion' }, ctx);
		handlers['message_update']?.({ message: assistantStreamingAsk }, ctx);
		expect(workingMessages).toHaveLength(3);
		expect(workingMessages[0]).toBe('Asking Questions');
		expect(workingMessages[1]).toBeUndefined();
		expect(workingMessages[2]).toBe('Asking Questions');
	});
});
