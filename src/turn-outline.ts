import type { TranscriptEntry } from './model';

export interface TurnOutlineItem {
  turnNumber: number;
  entryId: string;
  promptText: string;
  promptPreview: string;
  replyPreview?: string;
  time?: string;
  toolCount: number;
  thoughtCount: number;
  hasError: boolean;
  pinned: boolean;
}

function singleLineSnippet(text: string, maxLen = 84): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  return flat.length > maxLen ? `${flat.slice(0, maxLen - 3)}...` : flat;
}

/** Index every user prompt turn along with tool, thought, reply, error, and pin metadata. */
export function buildTurnOutline(
  entries: readonly TranscriptEntry[],
  pinnedIds?: ReadonlySet<string>,
): TurnOutlineItem[] {
  const items: TurnOutlineItem[] = [];
  let current: TurnOutlineItem | undefined;

  for (const entry of entries) {
    if (entry.type === 'message' && entry.role === 'user') {
      current = {
        turnNumber: items.length + 1,
        entryId: entry.id,
        promptText: entry.text,
        promptPreview: singleLineSnippet(entry.text, 72) || '(image prompt)',
        time: entry.time,
        toolCount: 0,
        thoughtCount: 0,
        hasError: false,
        pinned: pinnedIds?.has(entry.id) ?? false,
      };
      items.push(current);
      continue;
    }
    if (!current) continue;
    if (entry.type === 'tool') current.toolCount++;
    else if (entry.type === 'thought') current.thoughtCount++;
    else if (entry.type === 'notice' && entry.error) current.hasError = true;
    else if (entry.type === 'message' && entry.role === 'agent') {
      const snippet = singleLineSnippet(entry.text, 96);
      if (snippet) current.replyPreview = snippet;
    }
  }

  return items;
}

/** Filter turn outline entries by active tab (`all` or `pinned`) and search query (`#N`, prompt, reply). */
export function filterTurnOutline(
  items: readonly TurnOutlineItem[],
  tab: string,
  query: string,
): TurnOutlineItem[] {
  const needle = query.trim().toLowerCase();
  return items.filter(item => {
    if (tab === 'pinned' && !item.pinned) return false;
    if (!needle) return true;
    const haystack = `#${item.turnNumber} turn ${item.turnNumber} ${item.promptText} ${item.replyPreview ?? ''}`.toLowerCase();
    return haystack.includes(needle);
  });
}

function shellQuote(value: string): string {
  if (/^[A-Za-z0-9_./:@+-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** Build a portable CLI resume command for a saved conversation. */
export function buildSessionResumeCommand(sessionId: string, cwd?: string): string {
  const cleanId = sessionId.trim();
  const base = `agy-tern -r ${shellQuote(cleanId)}`;
  return cwd?.trim() ? `${base} --cwd ${shellQuote(cwd.trim())}` : base;
}

/** Build a concise structured handoff prompt for forking a new session from a selected turn. */
export function buildTurnForkPrompt(
  entries: readonly TranscriptEntry[],
  upToEntryId: string,
  maxChars = 3_200,
): string | undefined {
  const outline = buildTurnOutline(entries);
  const stopIdx = outline.findIndex(item => item.entryId === upToEntryId);
  if (stopIdx < 0) return undefined;
  const slice = outline.slice(0, stopIdx + 1);
  const lines: string[] = [
    `Continuing from forked conversation context (turns 1-${slice.length}):`,
    '',
  ];
  for (const item of slice) {
    lines.push(`Turn #${item.turnNumber} user: ${singleLineSnippet(item.promptText, 240) || '(image prompt)'}`);
    if (item.replyPreview) {
      lines.push(`Turn #${item.turnNumber} assistant: ${singleLineSnippet(item.replyPreview, 240)}`);
    }
  }
  lines.push('', 'Next instruction from this branch:');
  const full = lines.join('\n');
  if (full.length <= maxChars) return full;
  return `${full.slice(0, maxChars - 36).trimEnd()}\n...\n\nNext instruction from this branch:`;
}
