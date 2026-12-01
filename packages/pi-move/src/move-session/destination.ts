import * as fs from 'node:fs';
import * as path from 'node:path';
import type { SessionManagerFactory } from '../session/factory.ts';

export interface MoveDestination {
	file: string;
	noop: boolean;
}

export interface ComputeMoveDestinationOptions {
	targetDir: string;
	currentFile: string;
	currentId: string;
	sessionManagerFactory: SessionManagerFactory;
	sessionDir?: string;
}

export function computeMoveDestination(options: ComputeMoveDestinationOptions): MoveDestination {
	const { targetDir, currentFile, currentId, sessionManagerFactory, sessionDir } = options;
	const manager = sessionManagerFactory.create(targetDir, sessionDir, { id: currentId });
	const file = manager.getSessionFile();
	if (!file) throw new Error('Pi failed to allocate a destination session file');
	const sameBucket = path.resolve(path.dirname(file)) === path.resolve(path.dirname(currentFile));
	return { file, noop: sameBucket };
}

export function resolveCollisionFreeFile(destFile: string): string {
	if (!fs.existsSync(destFile)) return destFile;
	const parsed = path.parse(destFile);
	for (let n = 2; n <= 10; n++) {
		const candidate = path.join(parsed.dir, `${parsed.name}-moved-${n}${parsed.ext}`);
		if (!fs.existsSync(candidate)) return candidate;
	}
	throw new Error(`Cannot move session: name exhausted in ${parsed.dir}`);
}
