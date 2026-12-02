import { readFileSync, statSync } from 'node:fs';
import { extname, isAbsolute, relative, resolve } from 'node:path';
import type { Json, StackFrame } from '@stencil-hq/tern';

export interface ParsedStacktrace {
  error: { type?: string; message?: string };
  frames: StackFrame[];
  lang?: string;
}

export interface ExcerptReader {
  (absPath: string, line: number): { start: number; lines: string[]; line: number } | undefined;
}

const MAX_STACK_FRAMES = 24;
const MAX_EXCERPT_FILE_BYTES = 128 * 1024;
const MAX_JSON_BYTES = 48 * 1024;
const MAX_JSON_NODES = 600;
const ANSI_SGR_RE = /\x1b\[[0-9;]*m/;
const ANSI_STRIP_RE = /\x1b\[[0-9;]*[A-Za-z]/g;

/** Strip ANSI escape sequences for pure-text parsing (stacktrace, URL extraction). */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_STRIP_RE, '');
}

/** Detect whether text contains ANSI SGR color/style codes worth rendering via `<ansi>`. */
export function hasAnsiEscape(text: string): boolean {
  return ANSI_SGR_RE.test(text);
}

const LIBRARY_PATH_MARKERS = [
  '/node_modules/',
  'node_modules/',
  'node:',
  'bun:',
  'internal/',
  '<anonymous>',
  '/usr/lib/',
  '/usr/local/',
  '/site-packages/',
  '/dist-packages/',
  '/go/pkg/mod/',
  '/src/runtime/',
  '/.cargo/registry/',
  '/.rustup/',
  '/rustc/',
];

function isAppFrame(file: string, cwd: string): boolean {
  if (!file) return false;
  const normalized = file.replace(/\\/g, '/');
  for (const marker of LIBRARY_PATH_MARKERS) {
    if (normalized.includes(marker)) return false;
  }
  if (isAbsolute(file)) {
    const rel = relative(cwd, file);
    if (rel.startsWith('..') && !normalized.startsWith('/home/')) return false;
  }
  return true;
}

function normalizeFramePath(rawPath: string, cwd: string): { display: string; abs?: string } {
  let cleaned = rawPath.trim();
  if (cleaned.startsWith('file://')) {
    try {
      cleaned = decodeURIComponent(cleaned.slice(7));
    } catch {
      cleaned = cleaned.slice(7);
    }
  }
  if (!cleaned || cleaned.startsWith('node:') || cleaned.startsWith('bun:') || cleaned === '<anonymous>') {
    return { display: cleaned };
  }
  const abs = isAbsolute(cleaned) ? cleaned : resolve(cwd, cleaned);
  const rel = relative(cwd, abs);
  const display = rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel : cleaned;
  return { display, abs };
}

function langFromFile(file: string | undefined): string | undefined {
  if (!file) return undefined;
  const ext = extname(file).toLowerCase();
  if (ext === '.ts' || ext === '.tsx') return 'ts';
  if (ext === '.js' || ext === '.jsx' || ext === '.mjs' || ext === '.cjs') return 'js';
  if (ext === '.py') return 'py';
  if (ext === '.go') return 'go';
  if (ext === '.rs') return 'rs';
  if (ext === '.kt' || ext === '.kts') return 'kotlin';
  if (ext === '.java') return 'java';
  return undefined;
}

export function defaultReadExcerpt(absPath: string, line: number): { start: number; lines: string[]; line: number } | undefined {
  if (!Number.isInteger(line) || line < 1) return undefined;
  try {
    const stat = statSync(absPath);
    if (!stat.isFile() || stat.size > MAX_EXCERPT_FILE_BYTES) return undefined;
    const content = readFileSync(absPath, 'utf8');
    const allLines = content.split(/\r?\n/);
    if (line > allLines.length) return undefined;
    const start = Math.max(1, line - 2);
    const end = Math.min(allLines.length, line + 2);
    return {
      start,
      lines: allLines.slice(start - 1, end),
      line,
    };
  } catch {
    return undefined;
  }
}

function parseErrorHeader(line: string): { type?: string; message?: string } | undefined {
  const trimmed = line.trim();
  if (!trimmed) return undefined;
  const typed = /^([A-Z][A-Za-z0-9_$.]*(?:Error|Exception|Failure|Panic))(?::\s*(.*))?$/.exec(trimmed);
  if (typed) {
    return { type: typed[1], message: typed[2]?.trim() || undefined };
  }
  const goPanic = /^panic:\s*(.+)$/.exec(trimmed);
  if (goPanic) {
    return { type: 'panic', message: goPanic[1]?.trim() };
  }
  const rustPanic = /^thread '[^']+' panicked at\s*(.+)$/.exec(trimmed);
  if (rustPanic) {
    return { type: 'panic', message: rustPanic[1]?.trim() };
  }
  return undefined;
}

/**
 * Parse JS/TS/Bun/Node, Python, Go, Rust, or Java/Kotlin stacktraces from tool output
 * into Tern's native `<stacktrace>` structure (innermost frame first).
 */
export function parseStacktrace(
  rawText: string,
  cwd: string,
  opts?: { readExcerpt?: ExcerptReader | null },
): ParsedStacktrace | undefined {
  if (!rawText || rawText.length > 96_000) return undefined;
  const clean = stripAnsi(rawText);
  const lines = clean.split(/\r?\n/);
  const readExcerpt = opts?.readExcerpt === null ? undefined : (opts?.readExcerpt ?? defaultReadExcerpt);

  // 1. Python traceback: Traceback (most recent call last):
  const pyStart = lines.findIndex(line => /^\s*Traceback \(most recent call last\):/.test(line));
  if (pyStart >= 0) {
    const pyFrames: Array<{ frame: StackFrame; abs?: string }> = [];
    let pyError: { type?: string; message?: string } | undefined;
    for (let i = pyStart + 1; i < lines.length; i++) {
      const line = lines[i]!;
      const frameMatch = /^\s*File "([^"]+)", line (\d+)(?:, in (.+))?$/.exec(line);
      if (frameMatch) {
        const { display, abs } = normalizeFramePath(frameMatch[1]!, cwd);
        const lineNum = Number(frameMatch[2]);
        pyFrames.push({
          frame: {
            fn: frameMatch[3]?.trim() || '<module>',
            file: display,
            line: lineNum,
            app: isAppFrame(abs ?? display, cwd),
          },
          abs,
        });
        continue;
      }
      if (pyFrames.length > 0 && /^\S/.test(line)) {
        pyError = parseErrorHeader(line) ?? { type: 'Error', message: line.trim() };
        break;
      }
    }
    if (pyFrames.length >= 1) {
      // Python prints outermost first; Tern expects innermost first.
      pyFrames.reverse();
      return finalizeStacktrace(pyError ?? { type: 'Traceback' }, pyFrames, 'py', readExcerpt);
    }
  }

  // 2. JS/TS/Bun/Node, Rust, Go, Java/Kotlin frames
  let error: { type?: string; message?: string } | undefined;
  const frames: Array<{ frame: StackFrame; abs?: string }> = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!error) {
      const header = parseErrorHeader(line);
      if (header) error = header;
    }

    // JS/TS/Bun/Node: "    at fn (file:line:col)" or "    at file:line:col"
    const jsNamed = /^\s+at\s+(?:async\s+)?(.+?)\s+\((.+?):(\d+)(?::(\d+))?\)\s*$/.exec(line);
    if (jsNamed) {
      const { display, abs } = normalizeFramePath(jsNamed[2]!, cwd);
      frames.push({
        frame: {
          fn: jsNamed[1]!.trim(),
          file: display,
          line: Number(jsNamed[3]),
          col: jsNamed[4] ? Number(jsNamed[4]) : undefined,
          app: isAppFrame(abs ?? display, cwd),
        },
        abs,
      });
      continue;
    }

    // Java/Kotlin: "    at com.example.Foo.bar(Foo.kt:42)"
    const jvmFrame = /^\s+at\s+([A-Za-z0-9_.$<>]+)\(([A-Za-z0-9_.-]+\.(?:java|kt|kts|scala)):(\d+)\)\s*$/.exec(line);
    if (jvmFrame) {
      frames.push({
        frame: {
          fn: jvmFrame[1]!,
          file: jvmFrame[2]!,
          line: Number(jvmFrame[3]),
          app: !jvmFrame[1]!.startsWith('java.') && !jvmFrame[1]!.startsWith('jdk.') && !jvmFrame[1]!.startsWith('kotlin.'),
        },
      });
      continue;
    }

    // JS/TS anonymous or Rust "   at src/main.rs:42:13"
    const jsOrRustBare = /^\s+at\s+([^\s()]+):(\d+)(?::(\d+))?\s*$/.exec(line);
    if (jsOrRustBare) {
      const { display, abs } = normalizeFramePath(jsOrRustBare[1]!, cwd);
      frames.push({
        frame: {
          fn: '<anonymous>',
          file: display,
          line: Number(jsOrRustBare[2]),
          col: jsOrRustBare[3] ? Number(jsOrRustBare[3]) : undefined,
          app: isAppFrame(abs ?? display, cwd),
        },
        abs,
      });
      continue;
    }

    // Go stack frame: "\t/path/to/file.go:42 +0x1a" (preceded by function line)
    const goFile = /^\t([^\s:]+\.go):(\d+)(?:\s+\+0x[0-9a-f]+)?\s*$/.exec(line);
    if (goFile) {
      const prevFn = i > 0 ? lines[i - 1]!.trim() : undefined;
      const { display, abs } = normalizeFramePath(goFile[1]!, cwd);
      frames.push({
        frame: {
          fn: prevFn && !prevFn.startsWith('goroutine ') ? prevFn.replace(/\(.*\)$/, '') : undefined,
          file: display,
          line: Number(goFile[2]),
          app: isAppFrame(abs ?? display, cwd),
        },
        abs,
      });
    }
  }

  const hasAppFrame = frames.some(entry => entry.frame.app);
  if (frames.length < 2 && !(frames.length === 1 && hasAppFrame && error)) {
    return undefined;
  }

  const firstLang = frames.map(entry => langFromFile(entry.frame.file)).find(Boolean);
  return finalizeStacktrace(error ?? { type: 'Error' }, frames, firstLang, readExcerpt);
}

function finalizeStacktrace(
  error: { type?: string; message?: string },
  entries: Array<{ frame: StackFrame; abs?: string }>,
  lang: string | undefined,
  readExcerpt: ExcerptReader | undefined,
): ParsedStacktrace {
  let excerptsAttached = 0;
  const frames: StackFrame[] = entries.slice(0, MAX_STACK_FRAMES).map(({ frame, abs }) => {
    if (readExcerpt && frame.app && abs && frame.line && excerptsAttached < 3) {
      const code = readExcerpt(abs, frame.line);
      if (code) {
        excerptsAttached += 1;
        return { ...frame, code };
      }
    }
    return frame;
  });
  return { error, frames, lang };
}

function countJsonNodes(value: unknown, limit: number): number {
  if (value === null || typeof value !== 'object') return 1;
  let total = 1;
  const items = Array.isArray(value) ? value : Object.values(value);
  for (const item of items) {
    total += countJsonNodes(item, limit - total);
    if (total > limit) return total;
  }
  return total;
}

/**
 * Detect structured JSON objects/arrays suitable for Tern's interactive foldable `<json>` element.
 * Excludes plain `{ stdout, stderr }` shell envelopes so command logs stay readable as text/ansi/stacktrace.
 */
export function parseStructuredJson(raw: unknown): { value: Json } | undefined {
  if (raw === null || raw === undefined) return undefined;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.length < 2 || trimmed.length > MAX_JSON_BYTES) return undefined;
    if (!((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']')))) {
      return undefined;
    }
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      return parseStructuredJson(parsed);
    } catch {
      return undefined;
    }
  }
  if (typeof raw !== 'object') return undefined;
  if (Array.isArray(raw)) {
    if (raw.length === 0) return undefined;
    if (countJsonNodes(raw, MAX_JSON_NODES) > MAX_JSON_NODES) return undefined;
    return { value: raw as Json };
  }
  const record = raw as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length === 0) return undefined;
  if ('stdout' in record || 'stderr' in record) return undefined;
  if (countJsonNodes(record, MAX_JSON_NODES) > MAX_JSON_NODES) return undefined;
  return { value: record as Json };
}

const LOCALHOST_URL_RE = /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{2,5})(?:\/[^\s"'<>)\]`]*)?/gi;

/** Extract unique local dev-server URLs (`localhost`, `127.0.0.1`, `[::1]`) for `<web>` live preview. */
export function extractLocalhostUrls(text: string, limit = 4): string[] {
  if (!text) return [];
  const clean = stripAnsi(text);
  const found: string[] = [];
  const seen = new Set<string>();
  for (const match of clean.matchAll(LOCALHOST_URL_RE)) {
    const url = match[0].replace(/[.,;:!?]+$/, '');
    if (!isAllowedWebPreviewUrl(url) || seen.has(url)) continue;
    seen.add(url);
    found.push(url);
    if (found.length >= limit) break;
  }
  return found;
}

/** Validate URLs before passing them into Tern's embedded `<web>` preview element. */
export function isAllowedWebPreviewUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'http:') {
      return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]' || parsed.hostname === '::1';
    }
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}
