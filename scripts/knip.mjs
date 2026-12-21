// scripts/knip.mjs — run knip (root-pinned); native crashes (old CPUs, Termux) degrade to a warning.
// Usage from any package dir: bun ../../scripts/knip.mjs [knip args...]
import { spawnSync } from 'node:child_process';

const r = spawnSync('bun', ['x', 'knip', ...process.argv.slice(2)], { encoding: 'utf8' });
const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;

// 0 = clean, 1 = findings — both pass straight through
if (r.status === 0 || r.status === 1) {
	process.stdout.write(out);
	process.exit(r.status);
}

// anything else: native death? (signal, or binding-shaped error text)
const native =
	r.signal != null ||
	/native binding|\.node|illegal instruction|segmentation|unsupported platform/i.test(out);

if (native) {
	console.error(
		`\nknip skipped on this platform (${r.signal ?? 'native binding failure'}). Everything else in the gate ran.`,
	);
	process.exit(0);
}

process.stdout.write(out);
process.exit(r.status ?? 1);
