import { describe, expect, test } from 'bun:test';
import {
  applyDocWireEvent,
  buildDocReviewPrompt,
  createDocReviewState,
  isMarkdownFilePath,
} from '../src/doc-review';

describe('doc-review', () => {
  test('applies comment, edit comment, uncomment, editing, and text change events', () => {
    let state = createDocReviewState('Architecture Plan', '# Plan\n\nStep 1: init', 'docs/plan.md');
    state = applyDocWireEvent(state, { ev: 'editing', on: true })!;
    expect(state.editing).toBe(true);

    state = applyDocWireEvent(state, { ev: 'change', text: '# Plan\n\nStep 1: bootstrap' })!;
    expect(state.text).toBe('# Plan\n\nStep 1: bootstrap');

    state = applyDocWireEvent(state, { ev: 'comment', quote: 'Step 1: bootstrap', at: 8, note: 'Add timeout guard' }, () => 'c-1')!;
    expect(state.comments).toEqual([{ id: 'c-1', quote: 'Step 1: bootstrap', at: 8, note: 'Add timeout guard' }]);

    state = applyDocWireEvent(state, { ev: 'comment', comment: 'c-1', note: 'Add 5s timeout guard' })!;
    expect(state.comments[0]?.note).toBe('Add 5s timeout guard');

    const prompt = buildDocReviewPrompt(state);
    expect(prompt).toContain('docs/plan.md');
    expect(prompt).toContain('1. On "Step 1: bootstrap" (offset 8):');
    expect(prompt).toContain('Add 5s timeout guard');
    expect(prompt).toContain('Updated document text (edited inline):');

    state = applyDocWireEvent(state, { ev: 'uncomment', comment: 'c-1' })!;
    expect(state.comments).toHaveLength(0);
  });

  test('detects markdown file paths', () => {
    expect(isMarkdownFilePath('README.md')).toBe(true);
    expect(isMarkdownFilePath('docs/spec.mdx')).toBe(true);
    expect(isMarkdownFilePath('src/ui.tsx')).toBe(false);
  });
});
