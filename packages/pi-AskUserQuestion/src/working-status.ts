import { ASK_TOOL_NAME } from './tool';

const ASKING_WORKING_MESSAGE = 'Asking Questions';

export interface WorkingMessageUi {
	setWorkingMessage(message?: string): void;
}

interface StreamableMessage {
	role?: string;
	content?: ReadonlyArray<{ type?: string; name?: string }>;
}

export function announceAsking(ui: WorkingMessageUi, message: StreamableMessage | undefined): void {
	if (message?.role !== 'assistant') return;
	const streamingAsk = message.content?.some((block) => block.type === 'toolCall' && block.name === ASK_TOOL_NAME);
	if (!streamingAsk) return;
	ui.setWorkingMessage(ASKING_WORKING_MESSAGE);
}
