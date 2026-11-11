import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createAskUserQuestionDefinition } from "./src/tool";

export { createAskUserQuestionDefinition };

export default function askUserQuestion(pi: ExtensionAPI) {
  pi.registerTool(createAskUserQuestionDefinition());
}
