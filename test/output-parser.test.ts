import { describe, expect, test } from 'bun:test';
import {
  extractLocalhostUrls,
  hasAnsiEscape,
  isAllowedWebPreviewUrl,
  parseStacktrace,
  parseStructuredJson,
  stripAnsi,
} from '../src/output-parser';

describe('output-parser', () => {
  test('parses JS/TS/Bun stacktrace and marks node_modules as non-app', () => {
    const raw = [
      'TypeError: Cannot read properties of undefined (reading "id")',
      '    at resolveUser (/repo/src/auth.ts:42:15)',
      '    at async handleRequest (/repo/src/server.ts:18:7)',
      '    at processTicksAndRejections (node:internal/process/task_queues:95:5)',
      '    at run (/repo/node_modules/pkg/index.js:12:3)',
    ].join('\n');
    const parsed = parseStacktrace(raw, '/repo', { readExcerpt: null });
    expect(parsed).toBeDefined();
    expect(parsed?.error.type).toBe('TypeError');
    expect(parsed?.error.message).toContain('Cannot read properties');
    expect(parsed?.lang).toBe('ts');
    expect(parsed?.frames).toHaveLength(4);
    expect(parsed?.frames[0]).toMatchObject({
      fn: 'resolveUser',
      file: 'src/auth.ts',
      line: 42,
      col: 15,
      app: true,
    });
    expect(parsed?.frames[2]?.app).toBe(false);
    expect(parsed?.frames[3]?.app).toBe(false);
  });

  test('parses Python traceback and reverses to innermost-first', () => {
    const raw = [
      'Traceback (most recent call last):',
      '  File "/repo/app/main.py", line 10, in run',
      '    compute()',
      '  File "/repo/app/calc.py", line 27, in compute',
      '    return 1 / 0',
      'ZeroDivisionError: division by zero',
    ].join('\n');
    const parsed = parseStacktrace(raw, '/repo', { readExcerpt: null });
    expect(parsed).toBeDefined();
    expect(parsed?.lang).toBe('py');
    expect(parsed?.error).toEqual({ type: 'ZeroDivisionError', message: 'division by zero' });
    expect(parsed?.frames[0]).toMatchObject({ fn: 'compute', file: 'app/calc.py', line: 27, app: true });
    expect(parsed?.frames[1]).toMatchObject({ fn: 'run', file: 'app/main.py', line: 10, app: true });
  });

  test('parses Go panic stacktrace', () => {
    const raw = [
      'panic: runtime error: index out of range [3] with length 3',
      '',
      'goroutine 1 [running]:',
      'main.processItems(...)',
      '\t/repo/cmd/worker.go:55 +0x1a4',
      'main.main()',
      '\t/repo/cmd/main.go:19 +0x28',
    ].join('\n');
    const parsed = parseStacktrace(raw, '/repo', { readExcerpt: null });
    expect(parsed).toBeDefined();
    expect(parsed?.lang).toBe('go');
    expect(parsed?.error.type).toBe('panic');
    expect(parsed?.frames[0]).toMatchObject({ fn: 'main.processItems', file: 'cmd/worker.go', line: 55, app: true });
  });

  test('returns undefined for plain logs without stack frames', () => {
    expect(parseStacktrace('Build succeeded in 1.2s\nAll 42 tests passed.', '/repo', { readExcerpt: null })).toBeUndefined();
  });

  test('detects structured JSON objects/arrays and skips stdout/stderr envelopes', () => {
    expect(parseStructuredJson('{"ok":true,"count":3}')).toEqual({ value: { ok: true, count: 3 } });
    expect(parseStructuredJson([{ id: 1 }, { id: 2 }])).toEqual({ value: [{ id: 1 }, { id: 2 }] });
    expect(parseStructuredJson({ stdout: 'hello', stderr: '' })).toBeUndefined();
    expect(parseStructuredJson('plain text')).toBeUndefined();
    expect(parseStructuredJson('{}')).toBeUndefined();
  });

  test('detects and strips ANSI escapes', () => {
    const colored = '\x1b[32mPASS\x1b[0m test/app.test.ts';
    expect(hasAnsiEscape(colored)).toBe(true);
    expect(hasAnsiEscape('PASS test/app.test.ts')).toBe(false);
    expect(stripAnsi(colored)).toBe('PASS test/app.test.ts');
  });

  test('extracts localhost dev server URLs and blocks unsafe schemes', () => {
    const output = '  ->  Local:   \x1b[36mhttp://localhost:5173/dashboard\x1b[0m\n  API: http://127.0.0.1:8080/health.';
    expect(extractLocalhostUrls(output)).toEqual([
      'http://localhost:5173/dashboard',
      'http://127.0.0.1:8080/health',
    ]);
    expect(isAllowedWebPreviewUrl('http://localhost:3000')).toBe(true);
    expect(isAllowedWebPreviewUrl('https://example.com')).toBe(true);
    expect(isAllowedWebPreviewUrl('http://example.com')).toBe(false);
    expect(isAllowedWebPreviewUrl('file:///etc/passwd')).toBe(false);
    expect(isAllowedWebPreviewUrl('javascript:alert(1)')).toBe(false);
  });
});
