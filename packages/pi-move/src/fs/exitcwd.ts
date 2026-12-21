import * as fs from 'node:fs';
import * as path from 'node:path';
import { getAgentDir } from '@earendil-works/pi-coding-agent';

const FILE_NAME = 'exit-cwd';

function exitCwdFile(): string {
	return path.join(getAgentDir(), FILE_NAME);
}

export function writeExitCwd(dir: string): void {
	const file = exitCwdFile();
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, dir + '\n', 'utf-8');
}

export function clearExitCwd(): void {
	fs.rmSync(exitCwdFile(), { force: true });
}
