import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createSlot } from "./src/gate";
import { createAskUserQuestionDefinition } from "./src/tool";

export { createAskUserQuestionDefinition };

export default function askUserQuestion(pi: ExtensionAPI) {
  const slot = createSlot();
  pi.registerTool(createAskUserQuestionDefinition({ slot }));
  pi.on("session_shutdown", () => {
    slot.drainQueue(new DOMException("Session closed", "AbortError"));
  });
}
