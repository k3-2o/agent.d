export interface CanonicalOption {
  label: string;
  description?: string;
  value: string;
}

export interface CanonicalQuestion {
  id: string;
  question: string;
  header?: string;
  options: CanonicalOption[];
  multi: boolean;
  recommended?: number;
}

export interface CanonicalAsk {
  questions: CanonicalQuestion[];
  timeoutSeconds: number;
}

export interface ResultItem {
  id: string;
  question: string;
  header?: string;
  options: { label: string; value?: string; description?: string }[];
  multi: boolean;
  recommended?: number;
  selected: string[];
  selectedLabels: string[];
  customInput?: string;
  note?: string;
  noteRowKey?: string;
  unanswered?: boolean;
  timedOut?: boolean;
}

export interface AskUserQuestionResult {
  results: ResultItem[];
  cancelled?: boolean;
  error?: string;
}

export interface DialogResult {
  results: ResultItem[];
  timedOut: boolean;
}
