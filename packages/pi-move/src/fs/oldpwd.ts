import * as fs from 'node:fs';
import * as path from 'node:path';
import { getAgentDir } from '@earendil-works/pi-coding-agent';

const FILE_NAME = 'previous-cwd';

function previousCwdFile(): string {
	return path.join(getAgentDir(), FILE_NAME);
}

export function readPreviousCwd(): string | undefined {
	try {
		const raw = fs.readFileSync(previousCwdFile(), 'utf-8').trim();
		return raw.length > 0 ? raw : undefined;
	} catch {
		return undefined;
	}
}

export function writePreviousCwd(dir: string): void {
	const file = previousCwdFile();
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, dir + '\n', 'utf-8');
}
