/**
 * Key-file management for /websearch. The dedicated wsearch/env file is the
 * only file this extension ever writes; writes are atomic and always 0600,
 * and only the target provider's lines are touched.
 */
import { mkdirSync, readFileSync, writeFileSync, renameSync, chmodSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import {
	getConfig,
	keyFilePath,
	keyOrigins,
	keyStatus,
	parseEnvLine,
	PROVIDERS as PROVIDER_LIST,
	disabledFlagPath,
	type ProviderInfo,
} from './config';

function providerNames(p: ProviderInfo): string[] {
	return [p.envName, ...p.aliases];
}

function readFile(path: string): string {
	try {
		return existsSync(path) ? readFileSync(path, 'utf8') : '';
	} catch {
		return '';
	}
}

function mutateFile(mutations: Map<string, string | undefined>): void {
	const path = keyFilePath();
	const lines = readFile(path).split('\n');
	const out = lines.filter((raw) => {
		const pair = parseEnvLine(raw);
		return !pair || !mutations.has(pair[0]);
	});
	let text = out.join('\n');
	const incoming: string[] = [];
	for (const [name, val] of mutations) {
		if (val) incoming.push(`${name}=${val}`);
	}
	if (incoming.length) text = (text.trimEnd() ? text.trimEnd() + '\n' : '') + incoming.join('\n') + '\n';
	writeAtomic(path, text);
}

function writeAtomic(path: string, content: string): void {
	const dir = dirname(path);
	mkdirSync(dir, { recursive: true });
	const tmp = `${path}.tmp-${process.pid}`;
	writeFileSync(tmp, content, 'utf8');
	chmodSync(tmp, 0o600);
	renameSync(tmp, path);
}

const allNamesRemoved = (p: ProviderInfo): Map<string, string | undefined> =>
	new Map(providerNames(p).map((n) => [n, undefined]));

/** Write or replace a provider's key in the dedicated env file. */
export function writeKey(p: ProviderInfo, value: string): void {
	const mutations = allNamesRemoved(p);
	mutations.set(p.envName, value.trim());
	mutateFile(mutations);
}

/** Remove a provider's key lines from the dedicated env file. */
export function removeKey(p: ProviderInfo): void {
	mutateFile(allNamesRemoved(p));
}

function originLabel(id: string, origin?: string): string {
	if (origin === 'wsearch') return 'wsearch env';
	if (origin === 'env') return `env: ${envNameFor(id)}`;
	return 'shell';
}

function envNameFor(id: string): string {
	const spec = PROVIDER_LIST.find((p) => p.id === id);
	return spec?.envName ?? id;
}
