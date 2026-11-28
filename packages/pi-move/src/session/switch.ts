import { getKeybindings } from '@earendil-works/pi-tui';
import type { ExtensionCommandContext } from '@earendil-works/pi-coding-agent';
import { createSessionInDir, type CreateSessionOptions } from './factory.ts';

export type CdOutcome = 'switched' | 'cancelled' | 'failed';

export function notifyBestEffort(
	ctx: ExtensionCommandContext,
	message: string,
	level: 'info' | 'warning' | 'error',
): void {
	try {
		ctx.ui.notify(message, level);
	} catch {}
}

const KEY_DISPLAY: Record<string, string> = {
	escape: 'Esc',
	esc: 'Esc',
	enter: 'Enter',
	return: 'Enter',
	tab: 'Tab',
	space: 'Space',
	backspace: 'Backspace',
	delete: 'Delete',
	insert: 'Insert',
	home: 'Home',
	end: 'End',
	pageUp: 'PgUp',
	pageDown: 'PgDn',
	up: 'Up',
	down: 'Down',
	left: 'Left',
	right: 'Right',
};

function displayKey(part: string): string {
	const known = KEY_DISPLAY[part];
	if (known) return known;
	if (part.length === 1) return part.toUpperCase();
	return part.charAt(0).toUpperCase() + part.slice(1);
}

function interruptKey(): string {
	try {
		const keys = getKeybindings().getKeys('app.interrupt');
		if (keys.length === 0) return 'Esc';
		return keys.map((k) => k.split('+').map(displayKey).join('+')).join('/');
	} catch {
		return 'Esc';
	}
}

export async function waitWhenStreaming(ctx: ExtensionCommandContext, action: string): Promise<void> {
	if (ctx.isIdle()) return;
	notifyBestEffort(ctx, `${action} (${interruptKey()} to interrupt)`, 'warning');
	await ctx.waitForIdle();
}

export async function switchToFreshSession(
	targetDir: string,
	ctx: ExtensionCommandContext,
	options: CreateSessionOptions = {},
	onSwitched?: (freshCtx: ExtensionCommandContext) => void | Promise<void>,
): Promise<CdOutcome> {
	let created;
	try {
		created = createSessionInDir(targetDir, options);
	} catch (err) {
		ctx.ui.notify(`Failed to create session: ${err instanceof Error ? err.message : String(err)}`, 'error');
		return 'failed';
	}
	try {
		const result = await ctx.switchSession(created.file, {
			withSession: async (freshCtx) => {
				try {
					await onSwitched?.(freshCtx);
				} catch {}
			},
		});
		if (result.cancelled) {
			created.abandon();
			return 'cancelled';
		}
		return 'switched';
	} catch (err) {
		created.abandon();
		notifyBestEffort(ctx, `Failed to switch: ${err instanceof Error ? err.message : String(err)}`, 'error');
		return 'failed';
	}
}
