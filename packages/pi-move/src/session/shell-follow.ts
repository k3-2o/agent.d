import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { clearExitCwd, writeExitCwd } from '../fs/exitcwd.ts';

export function registerShellFollow(pi: ExtensionAPI): void {
	pi.on('session_shutdown', (event, ctx) => {
		if (event.reason !== 'quit') return;
		try {
			writeExitCwd(ctx.cwd);
		} catch {
			// best effort: the shell simply will not follow
		}
	});
	pi.on('session_start', (event) => {
		if (event.reason !== 'startup') return;
		try {
			clearExitCwd();
		} catch {
			// best effort: a stale file at worst skips the follow
		}
	});
}
