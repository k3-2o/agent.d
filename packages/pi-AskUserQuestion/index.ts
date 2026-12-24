import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { ASK_TOOL_NAME, createAskUserQuestionDefinition } from './src/tool';
import { announceAsking } from './src/working-status';

export { createAskUserQuestionDefinition };

export default function askUserQuestion(pi: ExtensionAPI) {
	pi.registerTool(createAskUserQuestionDefinition());

	pi.on('message_update', (event, ctx) => {
		announceAsking(ctx.ui, event.message as never);
	});
	pi.on('tool_execution_end', (event, ctx) => {
		if (event.toolName !== ASK_TOOL_NAME) return;
		ctx.ui.setWorkingMessage(undefined);
	});
	pi.on('agent_end', (_event, ctx) => {
		ctx.ui.setWorkingMessage(undefined);
	});
}
