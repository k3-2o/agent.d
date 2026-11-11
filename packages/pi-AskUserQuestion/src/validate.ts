import type { CanonicalAsk } from "./types";
import { isReservedLabel, RECOMMENDED_SUFFIX } from "./normalize";
import { MAX_OPTIONS, MIN_OPTIONS } from "./schema";

const MAX_TEXT_LENGTH = 500;
const MAX_HEADER_LENGTH = 40;
function preview(value: string): string {
  return value.length > 120 ? `${value.slice(0, 120)}...` : value;
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function cleanString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

export function validateRawParams(params: unknown): string | undefined {
  if (!params || typeof params !== "object" || Array.isArray(params)) {
    return "Error: AskUserQuestion parameters must be an object with a questions array";
  }
  const raw = params as Record<string, unknown>;
  if (!Array.isArray(raw.questions) || raw.questions.length === 0) {
    return "Error: at least one question with options is required";
  }

  for (const [index, entry] of raw.questions.entries()) {
    const numberLabel = `question ${index + 1}`;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return `Error: ${numberLabel} must be an object`;
    }
    const question = entry as Record<string, unknown>;
    const questionText = cleanString(question.question);
    if (!questionText) {
      return `Error: ${numberLabel} is missing a question text`;
    }
    if (questionText.length > MAX_TEXT_LENGTH) {
      return `Error: ${numberLabel} text exceeds ${MAX_TEXT_LENGTH} characters`;
    }
    const header = cleanString(question.header);
    if (header !== undefined && header.length > MAX_HEADER_LENGTH) {
      return `Error: ${numberLabel} header exceeds ${MAX_HEADER_LENGTH} characters: ${preview(header)}`;
    }
    if (question.id !== undefined && !isText(question.id)) {
      return `Error: ${numberLabel} has an invalid id`;
    }
    const rawOptions = question.options;
    if (!Array.isArray(rawOptions)) {
      return `Error: ${numberLabel} must declare its options as an array`;
    }
    if (rawOptions.length < MIN_OPTIONS || rawOptions.length > MAX_OPTIONS) {
      return `Error: ${numberLabel} must have between ${MIN_OPTIONS} and ${MAX_OPTIONS} options, got ${rawOptions.length}`;
    }
    const labels = new Set<string>();
    for (const [optionIndex, rawOption] of rawOptions.entries()) {
      if (!rawOption || typeof rawOption !== "object" || Array.isArray(rawOption)) {
        return `Error: option ${optionIndex + 1} of ${numberLabel} must be an object`;
      }
      const label = cleanString((rawOption as Record<string, unknown>).label);
      if (!label) {
        return `Error: option ${optionIndex + 1} of ${numberLabel} has no label`;
      }
      if (label.length > MAX_TEXT_LENGTH) {
        return `Error: option label exceeds ${MAX_TEXT_LENGTH} characters: ${preview(label)}`;
      }
      if (isReservedLabel(label)) {
        return `Error: option labels must not collide with reserved runtime labels: ${preview(label)}`;
      }
      if (label.endsWith(RECOMMENDED_SUFFIX)) {
        return `Error: option labels must not end with the reserved suffix ${RECOMMENDED_SUFFIX}: ${preview(label)}`;
      }
      const sticky = label.toLowerCase();
      if (labels.has(sticky)) {
        return `Error: option labels must be unique within a question: ${preview(label)}`;
      }
      labels.add(sticky);
    }

    const recommended = question.recommended;
    if (recommended !== undefined && recommended !== null) {
      if (
        typeof recommended !== "number" ||
        !Number.isInteger(recommended) ||
        recommended < 0 ||
        recommended >= rawOptions.length
      ) {
        return `Error: recommended index for ${numberLabel} is out of range (0-${rawOptions.length - 1})`;
      }
    }
    for (const flag of ["multi", "multiSelect"]) {
      const value = question[flag];
      if (value !== undefined && value !== null && typeof value !== "boolean") {
        return `Error: ${flag} on ${numberLabel} must be a boolean`;
      }
    }
  }
  return undefined;
}

export function validateCanonical(ask: CanonicalAsk): string | undefined {
  if (ask.questions.length === 0) {
    return "Error: at least one question with options is required";
  }
  const ids = new Set<string>();
  const requiresHeader = ask.questions.length > 1;
  const headers = new Set<string>();
  for (const question of ask.questions) {
    if (ids.has(question.id)) {
      return `Error: question ids must be unique: ${preview(question.id)}`;
    }
    ids.add(question.id);
    if (requiresHeader) {
      const header = question.header?.trim();
      if (header !== undefined) {
        if (header.length > MAX_HEADER_LENGTH) {
          return `Error: question ${question.id} header exceeds ${MAX_HEADER_LENGTH} characters: ${preview(header)}`;
        }
        const sticky = header.toLowerCase();
        if (headers.has(sticky)) {
          return `Error: question headers must be unique: ${preview(header)}`;
        }
        headers.add(sticky);
      }
    }
    if (question.options.length < MIN_OPTIONS || question.options.length > MAX_OPTIONS) {
      return `Error: question ${question.id} must have between ${MIN_OPTIONS} and ${MAX_OPTIONS} options`;
    }
    const labels = new Set<string>();
    for (const option of question.options) {
      if (isReservedLabel(option.label)) {
        return `Error: option labels must not collide with reserved runtime labels: ${preview(option.label)}`;
      }
      if (option.label.endsWith(RECOMMENDED_SUFFIX)) {
        return `Error: option labels must not end with the reserved suffix ${RECOMMENDED_SUFFIX}: ${preview(option.label)}`;
      }
      const sticky = option.label.toLowerCase();
      if (labels.has(sticky)) {
        return `Error: option labels must be unique within a question: ${preview(option.label)}`;
      }
      labels.add(sticky);
    }
    if (
      question.recommended !== undefined &&
      (question.recommended < 0 || question.recommended >= question.options.length)
    ) {
      return `Error: recommended index out of range for question ${question.id}`;
    }
  }
  return undefined;
}
