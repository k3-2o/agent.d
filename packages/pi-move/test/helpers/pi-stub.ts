import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

export function commandRegisteringStub<T>(): { pi: ExtensionAPI; command: () => T | undefined } {
	let command: T | undefined;
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- partial test double of the pi API
	const pi = {
		registerCommand: (_name: string, definition: T) => {
			command = definition;
		},
	} as unknown as ExtensionAPI;
	return { pi, command: () => command };
}
