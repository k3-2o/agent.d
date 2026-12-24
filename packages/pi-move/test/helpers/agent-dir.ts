import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

let previousAgentDir: string | undefined;
let currentRoot: string | undefined;

export function useTempAgentDir(prefix: string): string {
	previousAgentDir = process.env.PI_CODING_AGENT_DIR;
	currentRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	process.env.PI_CODING_AGENT_DIR = path.join(currentRoot, 'agent');
	return process.env.PI_CODING_AGENT_DIR;
}

export function removeTempAgentDir(): void {
	if (currentRoot) fs.rmSync(currentRoot, { recursive: true, force: true });
	currentRoot = undefined;
	if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
	previousAgentDir = undefined;
}
