#!/usr/bin/env bun
// bun scripts/release.mjs          show what would be released, read-only
// bun scripts/release.mjs --apply  write version bumps on a release branch
// bun scripts/release.mjs --tag    push release tags one at a time, after merge
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();

function git(args) {
	const r = spawnSync('git', args, { encoding: 'utf8', cwd: ROOT });
	if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr || r.stdout}`);
	return r.stdout.trim();
}

function gh(args) {
	const r = spawnSync('gh', args, { encoding: 'utf8', cwd: ROOT });
	if (r.status !== 0) throw new Error(`gh ${args.join(' ')} failed: ${r.stderr || r.stdout}`);
	return r.stdout.trim();
}

function sleep(ms) {
	Bun.sleepSync(ms);
}

function bumpVersion(current, kind) {
	const [major, minor, patch] = current.split('.').map(Number);
	if (kind === 'major') return `${major + 1}.0.0`;
	if (kind === 'minor') return `${major}.${minor + 1}.0`;
	return `${major}.${minor}.${patch + 1}`;
}

function classifyCommit(subject) {
	if (/^[a-z]+(\([^)]*\))?!:/.test(subject)) return 'major';
	if (subject.includes('BREAKING CHANGE')) return 'major';
	if (/^feat(\([^)]*\))?:/.test(subject)) return 'minor';
	return 'patch';
}

function strongestKind(kinds) {
	if (kinds.includes('major')) return 'major';
	if (kinds.includes('minor')) return 'minor';
	return kinds.length > 0 ? 'patch' : null;
}

function buildPlan(packages, info, tagged) {
	return packages.map((pkg) => {
		const { lastTag, subjects } = info.get(pkg.dir) ?? { lastTag: null, subjects: [] };
		const entry = {
			dir: pkg.dir,
			name: pkg.name,
			current: pkg.version,
			kind: null,
			suggestion: null,
			action: 'skip',
			why: '',
		};
		if (subjects.length === 0) {
			entry.why = lastTag ? `no changes since ${lastTag}` : 'never released, no changes';
			return entry;
		}
		entry.kind = strongestKind(subjects.map(classifyCommit));
		// ride package.json's version; bump only past a shipped tag
		const pendingBump = lastTag !== null && pkg.version !== lastTag.slice(1);
		entry.suggestion = pendingBump || lastTag === null ? pkg.version : bumpVersion(pkg.version, entry.kind);
		const claimed = tagged.has(entry.suggestion) || packages.some((p) => p.dir !== pkg.dir && p.version === entry.suggestion);
		if (claimed) {
			entry.action = 'blocked';
			entry.why = `${entry.suggestion} already claimed by another package or tag`;
			return entry;
		}
		entry.action = 'release';
		const count = `(${subjects.length} commits)`;
		entry.why =
			lastTag === null
				? `first release ${count}`
				: pendingBump
					? `pending bump since ${lastTag} ${count}`
					: `${entry.kind} bump ${count} since ${lastTag}`;
		return entry;
	});
}

function listPackages() {
	return git(['ls-files', 'packages'])
		.split('\n')
		.filter((f) => f.endsWith('package.json'))
		.map((f) => f.replace(/\/package\.json$/, ''))
		.map((dir) => {
			const pkg = JSON.parse(readFileSync(join(ROOT, dir, 'package.json'), 'utf8'));
			return { dir, name: pkg.name, version: pkg.version };
		})
		.sort((a, b) => a.dir.localeCompare(b.dir));
}

function lastReleaseTag(pkg) {
	const cache = new Map();
	for (const tag of git(['tag', '--sort=-creatordate']).split('\n').filter((t) => t.startsWith('v'))) {
		if (!cache.has(tag)) {
			try {
				cache.set(tag, JSON.parse(git(['show', `${tag}:${pkg.dir}/package.json`])).version);
			} catch {
				cache.set(tag, null); // package did not exist at this tag
			}
		}
		if (cache.get(tag) === tag.slice(1)) return tag;
	}
	return null;
}

function changesSince(pkg, lastTag) {
	return git(['log', lastTag ? `${lastTag}..HEAD` : 'HEAD', '--format=%s', '--', pkg.dir])
		.split('\n')
		.filter(Boolean)
		// the bump commit itself is not a change to release
		.filter((s) => !/^chore(\([^)]*\))?!?: (bump|release)/i.test(s));
}

function gatherPlan() {
	const packages = listPackages();
	const tagged = new Set(git(['tag']).split('\n').filter((t) => t.startsWith('v')).map((t) => t.slice(1)));
	const info = new Map(
		packages.map((pkg) => {
			const lastTag = lastReleaseTag(pkg);
			return [pkg.dir, { lastTag, subjects: changesSince(pkg, lastTag) }];
		}),
	);
	return { packages, tagged, plan: buildPlan(packages, info, tagged) };
}

function printPlan(plan) {
	const rows = plan.map((e) => [e.name, e.current, e.action === 'release' ? `→ ${e.suggestion}` : e.action === 'blocked' ? `✗ ${e.suggestion}` : '—', e.why]);
	const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i]).length)));
	for (const row of rows) console.log(row.map((cell, i) => String(cell).padEnd(widths[i])).join('  '));
	const blocked = plan.filter((e) => e.action === 'blocked');
	if (blocked.length) {
		console.error(`\n${blocked.length} blocked — resolve the collisions first.`);
		process.exitCode = 1;
	}
}

function runApply() {
	const { plan } = gatherPlan();
	printPlan(plan);
	const releases = plan.filter((e) => e.action === 'release');
	if (releases.length === 0) {
		console.log('Nothing to release.');
		return;
	}
	const branch = `release/${new Date().toISOString().slice(0, 10)}`;
	if (git(['branch', '--list', branch]) === branch) throw new Error(`branch ${branch} already exists`);
	git(['switch', '-c', branch]);
	for (const e of releases) {
		const file = join(ROOT, e.dir, 'package.json');
		const before = readFileSync(file, 'utf8');
		const next = before.replace(/("version"\s*:\s*")([^"]+)(")/, `$1${e.suggestion}$3`);
		if (next === before) throw new Error(`could not bump version in ${file}`);
		writeFileSync(file, next);
	}
	git(['add', ...releases.map((e) => join(e.dir, 'package.json'))]);
	git(['commit', '-m', `chore(release): bump ${releases.map((e) => `${e.name.split('/').pop()} to ${e.suggestion}`).join(', ')}`]);
	console.log(`\nBumped ${releases.length} package(s) on ${branch}. Open a PR; tag only after merge.`);
}

function runTag(targets) {
	if (git(['branch', '--show-current']) !== 'main') throw new Error('--tag must run on main');
	if (git(['status', '--porcelain']) !== '') throw new Error('--tag requires a clean working tree');
	git(['fetch', 'origin', 'main']);
	if (git(['rev-parse', 'HEAD']) !== git(['rev-parse', 'origin/main'])) throw new Error('local main is not in sync with origin/main');

	const { packages } = gatherPlan();
	const tagged = new Set(git(['tag']).split('\n').filter((t) => t.startsWith('v')));
	const queue = targets.length
		? targets.map((t) => {
				const [name, version] = t.split('=');
				const pkg = packages.find((p) => p.name === name || p.name.endsWith(`/${name}`) || p.dir.endsWith(`/${name}`));
				if (!pkg) throw new Error(`unknown package: ${name}`);
				return { ...pkg, version: version ?? pkg.version };
			})
		: packages.filter((p) => !tagged.has(`v${p.version}`)).map((p) => ({ ...p, version: p.version }));
	if (queue.length === 0) {
		console.log('Every package version already has a tag.');
		return;
	}
	// validate the whole queue before touching anything
	const seen = new Set();
	for (const e of queue) {
		if (tagged.has(`v${e.version}`)) throw new Error(`v${e.version} already tagged`);
		if (seen.has(e.version)) throw new Error(`duplicate version in queue: ${e.version}`);
		if (packages.filter((p) => p.version === e.version).length !== 1) throw new Error(`v${e.version} must match exactly one package`);
		seen.add(e.version);
	}
	for (const e of queue) {
		const t0 = Date.now();
		console.log(`\n==> tagging v${e.version} (${e.name})`);
		git(['tag', `v${e.version}`]);
		git(['push', 'origin', `v${e.version}`]);
		if (!watchTagRun(`v${e.version}`)) {
			console.error(`\nHALTED: v${e.version} failed. Earlier tags published; later ones did not run.`);
			process.exitCode = 1;
			return;
		}
		console.log(`v${e.version} published in ${Math.round((Date.now() - t0) / 1000)}s.`);
	}
	console.log('\nQueue complete.');
}

function watchTagRun(tag) {
	const repo = /github\.com[:/](.+?)(?:\.git)?$/.exec(git(['remote', 'get-url', 'origin']))?.[1];
	if (!repo) throw new Error('cannot parse origin URL');
	const sha = git(['rev-parse', `refs/tags/${tag}`]);
	let id = null;
	const deadline = Date.now() + 120_000;
	while (!id && Date.now() < deadline) {
		sleep(3_000);
		try {
			id = gh(['run', 'list', '-R', repo, '-L', '20', '--json', 'databaseId,headSha', '-q',
				`.[] | select(.headSha == "${sha}") | .databaseId`]).split('\n').filter(Boolean).pop();
		} catch {
			id = null; // run not registered yet
		}
	}
	if (!id) {
		console.error('No CI run appeared for the tag.');
		return false;
	}
	const timeout = Date.now() + 15 * 60_000;
	let last = '';
	while (Date.now() < timeout) {
		sleep(10_000);
		const { status, conclusion } = JSON.parse(gh(['run', 'view', id, '--json', 'status,conclusion']));
		const line = `${status}${conclusion ? ' ' + conclusion : ''}`;
		if (line !== last) {
			console.log(`  run ${id}: ${line}`);
			last = line;
		}
		if (status !== 'completed') continue;
		if (conclusion !== 'success') {
			console.error(`Run ${id} finished with conclusion: ${conclusion}`);
			return false;
		}
		return true;
	}
	console.error(`Run ${id} did not finish within 15 minutes.`);
	return false;
}

if (import.meta.main ?? process.argv[1]?.endsWith('release.mjs')) {
	const args = process.argv.slice(2);
	if (args.includes('--tag')) {
		runTag(args.filter((a) => !a.startsWith('--') && a.includes('=')));
	} else if (args.includes('--apply')) {
		runApply();
	} else {
		printPlan(gatherPlan().plan);
	}
}