import { getLatestCompactionEntry } from '@earendil-works/pi-coding-agent';
import { LOG_TYPE, PROFILES } from './constants.ts';
import type { ScopeName } from './constants.ts';
import {
	contentTokens,
	entryTokens,
	fmtTokens,
	isProtectedTool,
	newPlaceholder,
	scanTextForBlockRanges,
	textTokens,
	toolResultText,
} from './scanner.ts';
import type { Block, BlockRange, Entry, PlanEdit, ShakeConfig, ThinkingBlock } from './types.ts';

export interface ShakeLog {
	action: string;
	mode?: string;
	targets?: string[];
	freed?: number;
}

export interface ShakeState {
	wall: Set<string>;
	editedTargets: Set<string>;
	logs: ShakeLog[];
}

function findFencedRanges(
	content: string | Block[],
	config: ShakeConfig,
): Array<{ blockIndex: number; ranges: BlockRange[] }> {
	const perBlock: Array<{ blockIndex: number; ranges: BlockRange[] }> = [];
	if (typeof content === 'string') {
		const ranges = scanTextForBlockRanges(content).filter((r) => r.end - r.start >= config.fenceMinChars);
		if (ranges.length > 0) perBlock.push({ blockIndex: -1, ranges });
		return perBlock;
	}
	content.forEach((block, bi) => {
		if (block.type !== 'text') return;
		const ranges = scanTextForBlockRanges(block.text).filter((r) => r.end - r.start >= config.fenceMinChars);
		if (ranges.length > 0) perBlock.push({ blockIndex: bi, ranges });
	});
	return perBlock;
}

function splicePlaceholders(
	content: string | Block[],
	perBlock: Array<{ blockIndex: number; ranges: BlockRange[] }>,
	newPlaceholder: (kind: 'fence' | 'xml', length: number) => string,
): string | Block[] {
	if (typeof content === 'string') {
		let out = content;
		for (let r = perBlock[0].ranges.length - 1; r >= 0; r--) {
			const range = perBlock[0].ranges[r];
			out = out.slice(0, range.start) + newPlaceholder(range.kind, range.end - range.start) + out.slice(range.end);
		}
		return out;
	}
	return content.map((block, bi) => {
		if (block.type !== 'text') return block;
		const pb = perBlock.find((p) => p.blockIndex === bi);
		if (!pb) return block;
		let out = block.text;
		for (let r = pb.ranges.length - 1; r >= 0; r--) {
			const range = pb.ranges[r];
			out = out.slice(0, range.start) + newPlaceholder(range.kind, range.end - range.start) + out.slice(range.end);
		}
		return { type: 'text' as const, text: out };
	});
}

export function analyzeShakeState(branch: Entry[]): ShakeState {
	const wall = new Set<string>();
	const everShaken = new Set<string>();
	const contextEditTargets = new Set<string>();
	const logs: ShakeLog[] = [];

	for (const entry of branch) {
		if (entry.type === 'context_edit' && entry.targetId) contextEditTargets.add(entry.targetId);
		if (entry.type !== 'custom' || entry.customType !== LOG_TYPE || !entry.data || typeof entry.data !== 'object') {
			continue;
		}
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- pi session-entry boundary: structural view of untyped pi data
		const log = entry.data as ShakeLog;
		logs.push(log);
		if (!Array.isArray(log.targets)) continue;
		for (const target of log.targets) {
			const id = String(target);
			if (log.action === 'shake') {
				wall.add(id);
				everShaken.add(id);
			} else if (log.action === 'undo') {
				wall.delete(id);
			}
		}
	}

	const editedTargets = new Set(wall);
	for (const target of contextEditTargets) {
		if (!everShaken.has(target)) editedTargets.add(target);
	}
	return { wall, editedTargets, logs };
}

/** Roles whose content pi allows us to overlay (`appendContextEdit` rejects others). */
const EDITABLE_ROLES = new Set(['user', 'assistant', 'toolResult']);

function isEditableEntry(entry: Entry): boolean {
	return entry.type === 'custom_message' || (entry.type === 'message' && EDITABLE_ROLES.has(entry.message?.role ?? ''));
}

export function rawContent(entry: Entry): string | Block[] | undefined {
	if (entry.type === 'message' && entry.message) return entry.message.content;
	if (entry.type === 'custom_message') return entry.content;
	return undefined;
}

/** First entry the model sees after compaction; missing kept-id → boundary = compaction index+1. */
function compactionBoundaryIndex(branch: Entry[]): number {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- pi session-entry boundary: structural view of untyped pi data
	const latestCompaction = getLatestCompactionEntry(branch as never);
	if (!latestCompaction) return 0;
	const keptIndex = latestCompaction.firstKeptEntryId
		? branch.findIndex((e) => e.id === latestCompaction.firstKeptEntryId)
		: -1;
	if (keptIndex >= 0) return keptIndex;
	const compIndex = branch.findIndex((e) => e.id === latestCompaction.id);
	return compIndex >= 0 ? compIndex + 1 : 0;
}

function planElide(branch: Entry[], editedTargets: Set<string>, config: ShakeConfig = PROFILES.default): PlanEdit[] {
	const n = branch.length;
	if (n === 0) return [];
	const accumulatedAfter = Array.from({ length: n }, () => 0);
	let acc = 0;
	for (let i = n - 1; i >= 0; i--) {
		accumulatedAfter[i] = acc;
		acc += entryTokens(branch[i]);
	}

	const boundaryIndex = compactionBoundaryIndex(branch);

	const edits: PlanEdit[] = [];

	for (let i = 0; i < n; i++) {
		if (i < boundaryIndex) continue;
		if (accumulatedAfter[i] < config.protectTokens) continue;
		const entry = branch[i];
		if (editedTargets.has(entry.id)) continue;

		if (entry.type === 'message' && entry.message?.role === 'toolResult') {
			const message = entry.message;
			const toolName = typeof message.toolName === 'string' ? message.toolName : 'tool';
			if (isProtectedTool(toolName)) continue;
			const text = toolResultText(message);
			if (!text) continue;
			const blocksArr = Array.isArray(message.content) ? message.content : [];
			const nonText = blocksArr.filter((b) => b.type !== 'text');
			const label = `tool result(${toolName})`;
			const placeholder = `[${toolName} output omitted (~${fmtTokens(text.tokens)} tokens)]`;
			const content: Block[] = [{ type: 'text', text: placeholder }, ...nonText];
			const freed = text.tokens - textTokens(placeholder);
			if (freed <= 0) continue;
			edits.push({ targetId: entry.id, kind: 'toolResult', label, content, freed, count: 1 });
			continue;
		}

		if (entry.type === 'message' || entry.type === 'custom_message') {
			if (!isEditableEntry(entry)) continue;
			const content = entry.type === 'message' ? (entry.message?.content as string | Block[]) : entry.content;
			if (content === undefined) continue;
			const label = entry.type === 'message' ? (entry.message?.role ?? 'message') : (entry.customType ?? 'custom');
			const perBlock = findFencedRanges(content, config);
			if (perBlock.length === 0) continue;

			// Splice highest-start-first so earlier offsets stay valid.
			const before = contentTokens(entry, content);
			const rebuilt = splicePlaceholders(content, perBlock, newPlaceholder);
			const after = contentTokens(entry, rebuilt);
			const freed = Math.max(0, before - after);
			if (freed <= 0) continue;
			const blockCount = perBlock.reduce((sum, p) => sum + p.ranges.length, 0);
			edits.push({
				targetId: entry.id,
				kind: 'block',
				label,
				content: rebuilt,
				freed,
				count: blockCount,
			});
		}
	}

	return edits;
}

function planImages(branch: Entry[], editedTargets: Set<string>): PlanEdit[] {
	const edits: PlanEdit[] = [];
	const boundary = compactionBoundaryIndex(branch);
	for (let i = boundary; i < branch.length; i++) {
		const entry = branch[i];
		if (editedTargets.has(entry.id)) continue;
		const content = entry.type === 'message' ? entry.message?.content : entry.content;
		if (content === undefined || typeof content === 'string') continue;
		if (!isEditableEntry(entry)) continue;
		const blocks = content;
		const images = blocks.filter((b) => b.type === 'image');
		if (images.length === 0) continue;
		let kept = blocks.filter((b) => b.type !== 'image');
		if (kept.length === 0) kept = [{ type: 'text', text: '[images omitted]' }]; // message must not vanish
		const before = contentTokens(entry, content);
		const after = contentTokens(entry, kept);
		edits.push({
			targetId: entry.id,
			kind: 'image',
			label: `${images.length} image${images.length === 1 ? '' : 's'}`,
			content: kept,
			freed: Math.max(0, before - after),
			count: images.length,
		});
	}
	return edits;
}

function planThinking(branch: Entry[], editedTargets: Set<string>): PlanEdit[] {
	const edits: PlanEdit[] = [];
	const boundary = compactionBoundaryIndex(branch);
	for (let i = boundary; i < branch.length; i++) {
		const entry = branch[i];
		if (editedTargets.has(entry.id)) continue;
		if (entry.type !== 'message' || entry.message?.role !== 'assistant') continue;
		const content = entry.message.content;
		if (typeof content === 'string') continue;
		const blocks = content;
		const thinking = blocks.filter((b) => b.type === 'thinking') as ThinkingBlock[];
		if (thinking.length === 0) continue;
		let kept = blocks.filter((b) => b.type !== 'thinking');
		if (kept.length === 0) {
			const thinkingTokens = thinking.reduce((sum, b) => sum + textTokens(b.thinking), 0);
			kept = [{ type: 'text', text: `[reasoning omitted (~${fmtTokens(thinkingTokens)} tokens)]` }];
		}
		const before = contentTokens(entry, content);
		const after = contentTokens(entry, kept);
		edits.push({
			targetId: entry.id,
			kind: 'thinking',
			label: `${thinking.length} thinking block${thinking.length === 1 ? '' : 's'}`,
			content: kept,
			freed: Math.max(0, before - after),
			count: thinking.length,
		});
	}
	return edits;
}

export function planScope(
	branch: Entry[],
	scope: ScopeName,
	state: ShakeState,
	config: ShakeConfig = PROFILES.default,
): PlanEdit[] {
	if (scope === 'elide') return planElide(branch, state.editedTargets, config);
	if (scope === 'images') return planImages(branch, state.editedTargets);
	return planThinking(branch, state.editedTargets);
}

export function describePlan(mode: string, plan: PlanEdit[]): { parts: string[]; freed: number } {
	const freed = plan.reduce((sum, e) => sum + e.freed, 0);
	if (mode === 'images') {
		const images = plan.reduce((sum, e) => sum + e.count, 0);
		return { parts: [`${images} image${images === 1 ? '' : 's'}`], freed };
	}
	if (mode === 'thinking') {
		const blocks = plan.reduce((sum, e) => sum + e.count, 0);
		return { parts: [`${blocks} thinking block${blocks === 1 ? '' : 's'}`], freed };
	}
	const toolResults = plan.filter((e) => e.kind === 'toolResult').length;
	const blocks = plan.reduce((sum, e) => (e.kind === 'block' ? sum + e.count : sum), 0);
	const parts: string[] = [];
	if (toolResults > 0) parts.push(`${toolResults} tool result${toolResults === 1 ? '' : 's'}`);
	if (blocks > 0) parts.push(`${blocks} block${blocks === 1 ? '' : 's'}`);
	return { parts, freed };
}
