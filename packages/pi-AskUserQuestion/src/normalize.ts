import type { CanonicalAsk, CanonicalOption, CanonicalQuestion } from "./types";

export const OTHER_LABEL = "Type custom instruction...";
export const RECOMMENDED_SUFFIX = " (Recommended)";

export function isReservedLabel(label: string): boolean {
  return label === OTHER_LABEL;
}

function sanitizeCarriageReturns(value: string): string {
  return value.replace(/\r/g, "");
}

export function sanitizeForDisplay(value: string): string {
  const out: string[] = [];
  let i = 0;
  while (i < value.length) {
    const code = value.charCodeAt(i);
    if (code === 0x1b) {
      const next = value.charCodeAt(i + 1);
      if (next === 0x5b) {
        let j = i + 2;
        while (j < value.length) {
          const c = value.charCodeAt(j);
          if (c >= 0x40 && c <= 0x7e) {
            j += 1;
            break;
          }
          j += 1;
        }
        i = j;
        continue;
      }
      if (next === 0x5d || next === 0x50 || next === 0x5e || next === 0x5f || next === 0x58) {
        let j = i + 2;
        while (j < value.length) {
          const c = value.charCodeAt(j);
          if (c === 0x07) {
            j += 1;
            break;
          }
          if (c === 0x1b) {
            j = value.charCodeAt(j + 1) === 0x5c ? j + 2 : j + 1;
            break;
          }
          j += 1;
        }
        i = j;
        continue;
      }
      if (next === 0x5c) {
        i += 2;
        continue;
      }
      i += 1;
      continue;
    }
    if (code === 0x09 || code === 0x0a) {
      out.push(value.charAt(i));
      i += 1;
      continue;
    }
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) {
      i += 1;
      continue;
    }
    out.push(value.charAt(i));
    i += 1;
  }
  return out.join("");
}

function sanitizeText(value: string): string {
  const m = /\}\s*,\s*\{\s*"(?:label|description|value)"\s*:/.exec(value);
  if (!m) return value;
  return value.slice(0, m.index).replace(/[\s"',:;]+$/, "");
}

function clean(value: string | undefined, trim: boolean): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = trim
    ? sanitizeText(sanitizeForDisplay(value).trim())
    : sanitizeText(sanitizeForDisplay(value));
  return cleaned === "" ? undefined : cleaned;
}

export function displayOptionLabels(options: CanonicalOption[], recommended?: number): string[] {
  const badged = options.map((option, index) => {
    const base = sanitizeCarriageReturns(option.label);
    if (recommended !== index || base.endsWith(RECOMMENDED_SUFFIX)) return base;
    return `${base}${RECOMMENDED_SUFFIX}`;
  });
  const seen = new Map<string, number>();
  return badged.map((label) => {
    if (isReservedLabel(label)) return label;
    const count = seen.get(label) ?? 0;
    seen.set(label, count + 1);
    return count === 0 ? label : `${label} (${count + 1})`;
  });
}

function toOption(value: unknown): CanonicalOption | undefined {
  if (!value || typeof value !== "object") return undefined;
  const entry = value as Record<string, unknown>;
  const label = clean(typeof entry.label === "string" ? entry.label : undefined, true);
  if (!label) return undefined;
  const result: CanonicalOption = { label, value: label };
  const description = clean(
    typeof entry.description === "string" ? entry.description : undefined,
    true,
  );
  if (description) result.description = description;
  return result;
}

function toQuestion(value: unknown, index: number): CanonicalQuestion | undefined {
  if (!value || typeof value !== "object") return undefined;
  const entry = value as Record<string, unknown>;
  const question = clean(typeof entry.question === "string" ? entry.question : undefined, true);
  if (!question) return undefined;
  const rawOptions = Array.isArray(entry.options) ? entry.options : [];
  const options = rawOptions
    .map(toOption)
    .filter((option): option is CanonicalOption => option !== undefined);
  if (options.length === 0) return undefined;
  const id = clean(typeof entry.id === "string" ? entry.id : undefined, true) ?? `q${index + 1}`;
  const header = clean(typeof entry.header === "string" ? entry.header : undefined, true);
  const recommended =
    typeof entry.recommended === "number" && Number.isInteger(entry.recommended)
      ? entry.recommended
      : undefined;
  const result: CanonicalQuestion = {
    id,
    question,
    options,
    multi: entry.multi === true || entry.multiSelect === true,
  };
  if (header) result.header = header;
  if (recommended !== undefined) result.recommended = recommended;
  return result;
}

export function canonicalize(params: unknown): CanonicalAsk {
  const raw = (params ?? {}) as Record<string, unknown>;
  const timeoutSeconds =
    typeof raw.timeoutSeconds === "number" && raw.timeoutSeconds > 0 ? raw.timeoutSeconds : 0;

  let questions: CanonicalQuestion[] = [];
  if (Array.isArray(raw.questions) && raw.questions.length > 0) {
    questions = raw.questions
      .map(toQuestion)
      .filter((question): question is CanonicalQuestion => question !== undefined);
  }
  return { questions, timeoutSeconds };
}
