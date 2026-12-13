import type { ExtensionAPI, ExtensionCommandContext } from '@earendil-works/pi-coding-agent';
import * as fs from 'node:fs';
import { resolveCollisionFreeFile, computeMoveDestination } from './destination.ts';
import { relocateSession } from './relocate.ts';
import { cdTo } from '../cd/command.ts';
import { resolveTarget, targetContext } from '../cd/executor.ts';
import { removeFileBestEffort } from '../fs/cache.ts';
import { shortenPath } from '../fs/path.ts';
import { hasRealMessages } from '../session/cleanup.ts';
import { sessionManagerFactoryFor } from '../session/factory.ts';
import { notifyBestEffort, recordPreviousDirectory, switchSessionFile, waitWhenStreaming } from '../session/switch.ts';
import { pickTarget } from '../ui/overlay.ts';

export function registerMoveCommand(pi: ExtensionAPI): void {
	pi.registerCommand('move', {
		description: 'Move this session to another directory',
		getArgumentCompletions: (_prefix: string): null => {
			return null;
		},
		handler: async (args, ctx) => {
			const rawTarget = await pickTarget(args, ctx, 'Move session to');
			if (rawTarget === undefined) return;
			await moveToDirectory(rawTarget, ctx);
		},
	});
}

async function moveToDirectory(rawTarget: string, ctx: ExtensionCommandContext): Promise<void> {
	const sm = ctx.sessionManager;
	const sourceFile = sm.getSessionFile();
	const header = sm.getHeader();
	if (!sourceFile || !header) {
		ctx.ui.notify('No persistent session to move', 'error');
		return;
	}

	if (!hasRealMessages(sm)) {
		await cdTo(rawTarget, ctx, sourceFile);
		return;
	}

	if (!fs.existsSync(sourceFile)) {
		ctx.ui.notify('No persistent session to move', 'error');
		return;
	}

	const target = await resolveTarget(rawTarget, targetContext(ctx));
	if (target === null) return;

	const dest = computeMoveDestination({
		targetDir: target,
		currentFile: sourceFile,
		currentId: header.id,
		sessionManagerFactory: sessionManagerFactoryFor(sm),
	});
	if (dest.noop) {
		ctx.ui.notify(`Session already in ${shortenPath(target)}`, 'info');
		return;
	}
	const destFile = resolveCollisionFreeFile(dest.file);
	if (destFile !== dest.file) {
		ctx.ui.notify(
			`A session with this name already exists there — saving as ${destFile.split(/[\\/]/).pop()}`,
			'warning',
		);
	}

	ctx.ui.notify(`Relocating session to ${shortenPath(target)}…`, 'info');
	const origin = ctx.cwd;

	await waitWhenStreaming(ctx, 'Moving when done');

	try {
		relocateSession({ sourceFile, targetFile: destFile, targetCwd: target, header, currentLeafId: sm.getLeafId() });
	} catch (err) {
		ctx.ui.notify(`Move failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
		return;
	}

	const switchResult = await switchSessionFile(destFile, ctx, {
		onSwitched: (freshCtx) => {
			removeFileBestEffort(sourceFile);
			recordPreviousDirectory(origin, freshCtx);
			freshCtx.ui.notify(`Moved session to ${shortenPath(target)}`, 'info');
		},
		onDiscarded: () => removeFileBestEffort(destFile),
	});
	if (switchResult.status === 'failed') {
		notifyBestEffort(
			ctx,
			`Move failed: ${switchResult.error instanceof Error ? switchResult.error.message : String(switchResult.error)}`,
			'error',
		);
		return;
	}
	if (switchResult.status === 'cancelled') notifyBestEffort(ctx, 'Move cancelled', 'info');
}
