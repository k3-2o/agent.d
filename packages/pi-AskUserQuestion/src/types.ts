export interface CanonicalOption {
	label: string;
	description?: string;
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
}

export interface ResultItem {
	id: string;
	question: string;
	header?: string;
	options: { label: string; description?: string }[];
	multi: boolean;
	recommended?: number;
	selectedLabels: string[];
	customInput?: string;
	unanswered?: boolean;
}

export interface AskUserQuestionResult {
	results: ResultItem[];
	cancelled?: boolean;
	error?: string;
}

export interface DialogResult {
	results: ResultItem[];
}
