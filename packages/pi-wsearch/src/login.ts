import { existsSync } from 'node:fs';
import type { ExtensionCommandContext, Theme } from '@earendil-works/pi-coding-agent';
import { Input, Key, fuzzyFilter, matchesKey, type Component } from '@earendil-works/pi-tui';
import {
	keyFilePath,
	keyOrigins,
	keyStatus,
	resetConfigCache,
	PROVIDERS,
	disabledFlagPath,
	type ProviderInfo,
} from './config';
import { clearDeadEngines } from './engines';
import { writeKey, removeKey } from './keys';

interface ProviderPick {
	id: string;
	line: string;
}

function providerById(id: string | undefined): ProviderInfo | undefined {
	if (!id) return undefined;
	const n = id.trim().toLowerCase();
	return PROVIDERS.find((p) => p.id === n || p.label.toLowerCase().includes(n));
}

export function websearchStatusLine(): string {
	if (existsSync(disabledFlagPath())) return 'websearch is off · /websearch on to re-enable';
	const st = keyStatus();
	const origins = keyOrigins();
	const armed = PROVIDERS.filter((p) => st[p.id]).map((p) => `${p.id} ✓${origins[p.id] ?? '?'}`);
	if (armed.length === 0) return 'websearch is on · no providers · /websearch login';
	return `websearch is on · ${armed.join(', ')}`;
}

function providerPick(p: ProviderInfo, armed: boolean, origin?: string): ProviderPick {
	const status = armed ? `✓ ${origin === 'wsearch' ? 'wsearch env' : `env: ${p.envName}`}` : 'not configured';
	return { id: p.id, line: `${p.label} · ${status}` };
}

function sortProviders(list: ProviderInfo[]): ProviderInfo[] {
	return [...list].toSorted((a, b) => a.label.localeCompare(b.label));
}

class ProviderPicker implements Component {
	private filtered: ProviderPick[];
	private selectedIndex = 0;
	private searchInput = new Input({ placeholder: 'Filter', placeholderStyle: (t) => this.theme.fg('dim', t) });
	private cached: string[] | undefined;

	// oxlint-disable-next-line eslint/max-params -- dependency-injection constructor
	constructor(
		private tui: { requestRender(): void },
		private theme: Theme,
		private all: ProviderPick[],
		private title: string,
		private onPick: (id: string) => void,
		private onClose: () => void,
	) {
		this.filtered = all;
		this.searchInput.onSubmit = () => {
			const picked = this.filtered[this.selectedIndex];
			if (picked) this.onPick(picked.id);
		};
	}

	render(width: number): string[] {
		if (this.cached) return this.cached;
		const lines: string[] = [];
		const bar = '─'.repeat(Math.max(10, width));
		lines.push(this.theme.fg('accent', bar));
		lines.push('');
		lines.push(this.theme.fg('accent', this.theme.bold(this.title)));
		lines.push('');
		for (const l of this.searchInput.render(width)) lines.push(l);
		lines.push('');
		const max = 7;
		const n = this.filtered.length;
		const start = n <= max ? 0 : Math.max(0, Math.min(this.selectedIndex - 3, n - max));
		const end = Math.min(start + max, n);
		for (let i = start; i < end; i++) {
			const item = this.filtered[i];
			if (!item) continue;
			const selected = i === this.selectedIndex;
			const sep = item.line.indexOf(' · ');
			const name = sep >= 0 ? item.line.slice(0, sep).trim() : item.line.trim();
			const status = sep >= 0 ? item.line.slice(sep + 3).trim() : '';
			const configured = !status.startsWith('not configured');
			const statusPart = configured
				? this.theme.fg('success', '✓ ') + this.theme.fg('muted', status.replace(/^✓\s*/, ''))
				: this.theme.fg('dim', 'not configured');
			if (selected) {
				lines.push(this.theme.fg('accent', '→ ') + this.theme.fg('accent', this.theme.bold(name)) + ' ' + statusPart);
			} else {
				lines.push('  ' + this.theme.fg('text', name) + ' ' + statusPart);
			}
		}
		if (n === 0) lines.push(this.theme.fg('muted', '  No matching providers'));
		if (start > 0 || end < n) lines.push(this.theme.fg('muted', `  (${this.selectedIndex + 1}/${n})`));
		lines.push('');
		lines.push(this.theme.fg('dim', '  ↑↓ navigate · Type to filter · Enter to select · Esc to cancel'));
		lines.push(this.theme.fg('accent', bar));
		this.cached = lines;
		return lines;
	}

	invalidate(): void {
		this.cached = undefined;
	}

	handleInput(data: string): void {
		this.cached = undefined;
		if (matchesKey(data, Key.up)) {
			if (this.filtered.length) {
				this.selectedIndex = (this.selectedIndex - 1 + this.filtered.length) % this.filtered.length;
				this.tui.requestRender();
			}
			return;
		}
		if (matchesKey(data, Key.down)) {
			if (this.filtered.length) {
				this.selectedIndex = (this.selectedIndex + 1) % this.filtered.length;
				this.tui.requestRender();
			}
			return;
		}
		if (matchesKey(data, Key.enter)) {
			const picked = this.filtered[this.selectedIndex];
			if (picked) this.onPick(picked.id);
			return;
		}
		if (matchesKey(data, Key.escape)) {
			this.onClose();
			return;
		}
		this.searchInput.handleInput(data);
		const q = this.searchInput.getValue();
		this.filtered = q ? fuzzyFilter(this.all, q, (r) => r.line) : this.all;
		this.selectedIndex = Math.max(0, Math.min(this.selectedIndex, this.filtered.length - 1));
		this.tui.requestRender();
	}
}

async function pickProvider(
	ctx: ExtensionCommandContext,
	title: string,
	picks: ProviderPick[],
): Promise<string | undefined> {
	return ctx.ui.custom<string | undefined>(
		(tui, theme, _kb, done) =>
			new ProviderPicker(
				tui,
				theme,
				picks,
				title,
				(id) => done(id),
				() => done(undefined),
			),
	);
}

export async function handleLogin(ctx: ExtensionCommandContext, name?: string): Promise<void> {
	if (!ctx.hasUI || ctx.mode === 'print') {
		ctx.ui.notify('/websearch login is interactive-only', 'warning');
		return;
	}
	let provider = providerById(name);
	if (name && !provider) {
		const fuzzy = PROVIDERS.filter((p) => p.id.includes(name.toLowerCase()) || name.toLowerCase().includes(p.id));
		ctx.ui.notify(
			fuzzy.length
				? `unknown provider "${name}": did you mean ${fuzzy.map((p) => p.id).join(', ')}?`
				: `unknown provider "${name}". Run /websearch to see the ${PROVIDERS.length} supported pockets.`,
			'warning',
		);
		return;
	}
	if (!provider) {
		const st = keyStatus();
		const rowOrigins = keyOrigins();
		const picks = sortProviders(PROVIDERS).map((p) => providerPick(p, st[p.id], rowOrigins[p.id]));
		const pickedId = await pickProvider(ctx, 'Select provider to configure:', picks);
		provider = pickedId ? providerById(pickedId) : undefined;
		if (!provider) {
			ctx.ui.notify('cancelled', 'info');
			return;
		}
	}
	const value = await ctx.ui.input(`Paste your ${provider.id} key`, 'key, or !command (Keychain/1Password)');
	if (!value) {
		ctx.ui.notify('cancelled', 'info');
		return;
	}
	const trimmed = value.trim();
	if (trimmed.length < 8) {
		ctx.ui.notify('value too short to be a key', 'warning');
		return;
	}
	const isCmd = trimmed.startsWith('!');
	const ok = await ctx.ui.confirm(
		`Write ${provider.id} to ${keyFilePath()}?`,
		isCmd
			? 'Stored as a !command: the secret itself never touches disk.'
			: 'Stored in the dedicated wsearch env file (0600).',
	);
	if (!ok) {
		ctx.ui.notify('cancelled', 'info');
		return;
	}
	writeKey(provider, trimmed);
	resetConfigCache();
	clearDeadEngines();
	ctx.ui.notify(`${provider.id} saved ✓`, 'info');
}

export async function handleLogout(ctx: ExtensionCommandContext, name?: string): Promise<void> {
	const interactive = (): boolean => ctx.hasUI && ctx.mode !== 'print';
	const origins = keyOrigins();
	const armed = PROVIDERS.filter((p) => origins[p.id]);
	let provider = providerById(name);
	if (name && !provider) {
		ctx.ui.notify(`unknown provider "${name}". Run /websearch to see the supported pockets.`, 'warning');
		return;
	}
	if (!provider) {
		if (armed.length === 0) {
			ctx.ui.notify('no providers are configured: nothing to remove.', 'info');
			return;
		}
		if (!interactive()) {
			ctx.ui.notify('/websearch logout is interactive-only', 'warning');
			return;
		}
		const logoutPicks = sortProviders(armed).map((p) => providerPick(p, true, origins[p.id]));
		const pickedId = await pickProvider(ctx, 'Select provider to logout:', logoutPicks);
		provider = pickedId ? providerById(pickedId) : undefined;
	}
	if (!provider) {
		ctx.ui.notify('cancelled', 'info');
		return;
	}
	if (origins[provider.id] !== 'wsearch') {
		ctx.ui.notify(
			`${provider.id} is configured via ${origins[provider.id]}, not the wsearch env file: nothing to remove here.`,
			'info',
		);
		return;
	}
	if (!interactive()) {
		ctx.ui.notify('/websearch logout is interactive-only', 'warning');
		return;
	}
	const ok = await ctx.ui.confirm(`Remove ${provider.id} from ${keyFilePath()}?`, '');
	if (!ok) return;
	removeKey(provider);
	resetConfigCache();
	clearDeadEngines();
	ctx.ui.notify(`${provider.id} removed`, 'info');
}
