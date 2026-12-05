import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { JsonObject } from '@earendil-works/pi-ai';
import { captureUnregistered } from './at-rest';
import type { JsonValue, SecretObfuscator } from './obfuscator';
import { SecretValueSet } from './placeholder';
import { collectJsonRegexSecretValues, mapJsonStrings } from './placeholder-scan';

type AssistantContent = Extract<AgentMessage, { role: 'assistant' }>['content'];

type ContentBlocks = Extract<AgentMessage, { role: 'toolResult' }>['content'];

export function deobfuscateToolArguments(
	obfuscator: SecretObfuscator,
	args: Record<string, unknown>,
): Record<string, unknown> {
	if (!obfuscator.hasSecrets()) return args;
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- pi message content boundary
	return mapJsonStrings(args as JsonValue, (s) => obfuscator.deobfuscate(s)) as Record<string, unknown>;
}

function obfuscateTextBlocks(
	obfuscator: SecretObfuscator,
	content: ContentBlocks,
	sharedRegexSecretValues?: ReadonlySet<string>,
): ContentBlocks {
	let changed = false;
	const result = content.map((block): ContentBlocks[number] => {
		if (block.type !== 'text') return block;
		const text = obfuscator.obfuscate(block.text, sharedRegexSecretValues);
		if (text === block.text) return block;
		changed = true;
		return { ...block, text };
	});
	return changed ? result : content;
}

function obfuscateAssistantContentForReplay(
	obfuscator: SecretObfuscator,
	content: AssistantContent,
	sharedRegexSecretValues: ReadonlySet<string>,
): AssistantContent {
	const obfuscate = (text: string): string =>
		obfuscator.stripUnsafeFriendlyPlaceholderPrefixes(
			obfuscator.obfuscate(text, sharedRegexSecretValues),
			sharedRegexSecretValues,
		);
	let changed = false;
	const result = content.map((block): AssistantContent[number] => {
		if (block.type === 'text') {
			const text = obfuscate(block.text);
			if (text === block.text) return block;
			changed = true;
			return { ...block, text };
		}
		if (block.type === 'thinking') {
			const thinking = obfuscate(block.thinking);
			if (thinking === block.thinking) return block;
			changed = true;
			return { ...block, thinking, thinkingSignature: undefined };
		}
		if (block.type === 'toolCall') {
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- pi message content boundary
			const args = mapJsonStrings(block.arguments as JsonValue, obfuscate) as Record<string, unknown>;
			if (args === block.arguments) return block;
			changed = true;
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- pi message content boundary
			return { ...block, arguments: args as unknown as JsonObject };
		}
		return block;
	});
	return changed ? result : content;
}

function addAssistantBlocks(values: SecretValueSet, obfuscator: SecretObfuscator, content: readonly unknown[]): void {
	for (const block of content) {
		const b = block as { type?: string; text?: string; thinking?: string; arguments?: JsonValue };
		if (b.type === 'text') addTextTo(values, obfuscator, b.text);
		else if (b.type === 'thinking') addTextTo(values, obfuscator, b.thinking);
		else if (b.type === 'toolCall') {
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- pi message content boundary
			for (const value of collectJsonRegexSecretValues(obfuscator, b.arguments as JsonValue)) {
				values.add(value);
			}
		}
	}
}

function addTextTo(values: SecretValueSet, obfuscator: SecretObfuscator, text: string | undefined): void {
	if (text === undefined) return;
	for (const value of obfuscator.collectRegexSecretValuesForObfuscation(text)) {
		values.add(value);
	}
}

function collectMessageRegexSecretValues(obfuscator: SecretObfuscator, messages: AgentMessage[]): SecretValueSet {
	const values = new SecretValueSet();
	for (const message of messages) {
		if (message.role === 'assistant') {
			addAssistantBlocks(values, obfuscator, message.content);
			continue;
		}
		if (message.role !== 'user' && message.role !== 'toolResult') continue;
		const target = message;
		if (typeof target.content === 'string') {
			addTextTo(values, obfuscator, target.content);
			continue;
		}
		for (const block of target.content) {
			if (block.type === 'text') addTextTo(values, obfuscator, block.text);
		}
	}
	return values;
}

export function obfuscateMessages(obfuscator: SecretObfuscator, messages: AgentMessage[]): AgentMessage[] {
	for (const message of messages) {
		if ('content' in message) captureContentText(obfuscator, message.content);
	}
	if (!obfuscator.obfuscates()) return messages;
	return obfuscator.batch(() => obfuscateMessageBatch(obfuscator, messages));
}

function captureContentText(obfuscator: SecretObfuscator, content: unknown): void {
	if (typeof content === 'string') {
		captureUnregistered(obfuscator, content);
		return;
	}
	if (!Array.isArray(content)) return;
	for (const block of content) {
		if (
			block !== null &&
			typeof block === 'object' &&
			'type' in block &&
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- pi message content boundary
			(block as { type?: unknown }).type === 'text' &&
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- pi message content boundary
			typeof (block as { text?: unknown }).text === 'string'
		) {
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- pi message content boundary
			captureUnregistered(obfuscator, (block as { text: string }).text);
		}
	}
}

function obfuscateMessageBatch(obfuscator: SecretObfuscator, messages: AgentMessage[]): AgentMessage[] {
	const sharedRegexSecretValues = collectMessageRegexSecretValues(obfuscator, messages);
	let changed = false;
	const result = messages.map((message): AgentMessage => {
		if (message.role === 'assistant') {
			const content = obfuscateAssistantContentForReplay(obfuscator, message.content, sharedRegexSecretValues);
			if (content === message.content) return message;
			changed = true;
			return { ...message, content };
		}
		if (message.role !== 'user' && message.role !== 'toolResult') return message;
		const target = message;
		if (typeof target.content === 'string') {
			const content = obfuscator.obfuscate(target.content, sharedRegexSecretValues);
			if (content === target.content) return message;
			changed = true;
			return { ...target, content } as AgentMessage;
		}
		const content = obfuscateTextBlocks(obfuscator, target.content, sharedRegexSecretValues);
		if (content === target.content) return message;
		changed = true;
		return { ...target, content } as AgentMessage;
	});
	return changed ? result : messages;
}

interface ProviderContext {
	messages: AgentMessage[];
}

export function obfuscateProviderContext(
	obfuscator: SecretObfuscator | undefined,
	context: ProviderContext,
): ProviderContext {
	if (!obfuscator?.obfuscates()) return context;
	const messages = obfuscateMessages(obfuscator, context.messages);
	return messages === context.messages ? context : { ...context, messages };
}
