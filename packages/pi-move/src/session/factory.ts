import * as fs from 'node:fs';
import * as path from 'node:path';
import type { SessionHeader, SessionManager } from '@earendil-works/pi-coding-agent';
import { removeFileBestEffort } from '../fs/cache.ts';

export interface CreatedSession {
	file: string;
	header: SessionHeader;
	abandon(): void;
}

export interface CreateSessionOptions {
	parentSessionFile?: string;
	sessionDir?: string;
}

export type SessionManagerFactory = Pick<typeof SessionManager, 'create'>;

export function sessionManagerFactoryFor(manager: { constructor: Function }): SessionManagerFactory {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- constructor identity is the factory
	return manager.constructor as unknown as SessionManagerFactory;
}

export function createSessionInDir(
	targetDir: string,
	options: CreateSessionOptions,
	managerFactory: SessionManagerFactory,
): CreatedSession {
	const parent = options.parentSessionFile;
	const manager = managerFactory.create(
		targetDir,
		options.sessionDir,
		parent === undefined ? undefined : { parentSession: parent },
	);
	const header = manager.getHeader();
	const file = manager.getSessionFile();
	if (!header || !file) throw new Error('Failed to allocate a new session');
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, JSON.stringify(header) + '\n', 'utf-8');
	return { file, header, abandon: () => removeFileBestEffort(file) };
}
