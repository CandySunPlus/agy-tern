import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';

export interface DocComment {
  readonly id: string;
  readonly quote: string;
  readonly at?: number;
  readonly note: string;
}

export interface DocReviewState {
  readonly title: string;
  readonly sourcePath?: string;
  readonly originalText: string;
  readonly text: string;
  readonly editing: boolean;
  readonly comments: readonly DocComment[];
}

export function createDocReviewState(title: string, text: string, sourcePath?: string): DocReviewState {
  return {
    title,
    ...(sourcePath ? { sourcePath } : {}),
    originalText: text,
    text,
    editing: false,
    comments: [],
  };
}

/**
 * Apply a Tern `<doc>` wire event (`change`, `editing`, `comment`, `uncomment`) to a DocReviewState.
 * Returns the updated state, or `undefined` if the event is unrelated or malformed.
 */
export function applyDocWireEvent(
  state: DocReviewState,
  raw: Readonly<Record<string, unknown>>,
  nextId: () => string = () => `c-${randomUUID().slice(0, 8)}`,
): DocReviewState | undefined {
  const ev = raw['ev'];
  if (ev === 'change' && typeof raw['text'] === 'string') {
    if (raw['text'] === state.text) return state;
    return { ...state, text: raw['text'] };
  }
  if (ev === 'editing' && typeof raw['on'] === 'boolean') {
    if (raw['on'] === state.editing) return state;
    return { ...state, editing: raw['on'] };
  }
  if (ev === 'comment') {
    const note = typeof raw['note'] === 'string' ? raw['note'].trim() : '';
    if (typeof raw['comment'] === 'string') {
      const targetId = raw['comment'];
      if (!state.comments.some(item => item.id === targetId)) return undefined;
      const nextComments = note
        ? state.comments.map(item => (item.id === targetId ? { ...item, note } : item))
        : state.comments.filter(item => item.id !== targetId);
      return { ...state, comments: nextComments };
    }
    const quote = typeof raw['quote'] === 'string' ? raw['quote'].trim() : '';
    if (!quote || !note) return undefined;
    const at = typeof raw['at'] === 'number' && Number.isFinite(raw['at']) ? raw['at'] : undefined;
    const created: DocComment = {
      id: nextId(),
      quote,
      ...(at !== undefined ? { at } : {}),
      note,
    };
    return { ...state, comments: [...state.comments, created] };
  }
  if (ev === 'uncomment' && typeof raw['comment'] === 'string') {
    const targetId = raw['comment'];
    const filtered = state.comments.filter(item => item.id !== targetId);
    if (filtered.length === state.comments.length) return state;
    return { ...state, comments: filtered };
  }
  return undefined;
}

/** Serialize margin comments and any inline edits from `<doc>` into a clear prompt for Antigravity. */
export function buildDocReviewPrompt(state: DocReviewState): string {
  const header = state.sourcePath
    ? `Please revise "${state.title}" (${state.sourcePath}) based on the following review feedback:`
    : `Please revise "${state.title}" based on the following review feedback:`;
  const sections: string[] = [header];

  if (state.comments.length > 0) {
    const lines = state.comments.map((comment, idx) => {
      const quoteOneLine = comment.quote.replace(/\s+/g, ' ').trim();
      const loc = comment.at !== undefined ? ` (offset ${comment.at})` : '';
      return `${idx + 1}. On "${quoteOneLine}"${loc}:\n   ${comment.note}`;
    });
    sections.push(`Margin comments (${state.comments.length}):\n${lines.join('\n')}`);
  }

  if (state.text !== state.originalText) {
    sections.push(`Updated document text (edited inline):\n\`\`\`markdown\n${state.text}\n\`\`\``);
  }

  if (state.comments.length === 0 && state.text === state.originalText) {
    sections.push('Review the document and suggest concrete improvements.');
  }

  return sections.join('\n\n');
}

const MARKDOWN_EXTS = new Set(['.md', '.markdown', '.mdx']);

export function isMarkdownFilePath(filePath: string): boolean {
  return MARKDOWN_EXTS.has(extname(filePath).toLowerCase());
}
