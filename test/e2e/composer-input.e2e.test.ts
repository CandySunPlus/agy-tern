import { afterEach, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { createIsolatedEnv } from './harness/cli-runner';
import { TspHarness } from './harness/tsp-emulator';

const id = 'dock.shell.composer.line.draft';
const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function launch(args: string[] = []) {
  const isolatedEnv = await createIsolatedEnv();
  cleanups.push(() => isolatedEnv.cleanup());
  const harness = await TspHarness.launch({
    agyPath: resolve(import.meta.dir, 'fixtures/e2e-agent.ts'),
    isolatedEnv,
    args,
  });
  cleanups.push(() => harness.close());
  await harness.waitForReady();
  return harness;
}

// One PTY write can contain both raw keystrokes and native TSP events.
function composerEvent(sf: string, event: Record<string, string | number>) {
  return `\x1b_tsp;e;${JSON.stringify({ sf, id, ...event })}\x1b\\`;
}

function edit(sf: string, from: number, to: number, len: number, text = '') {
  return composerEvent(sf, { ev: 'edit', from, to, len, text, cursor: from + text.length });
}

for (const native of [false, true]) {
  test(`keeps dictation edits in PTY order (${native ? 'inline with surrounding draft' : 'screen'})`, async () => {
    const harness = await launch(native ? ['--native-chat'] : []);
    const sf = harness.getTree().id;
    const prefix = native ? '𠮷前文：' : '';
    const suffix = native ? '【后文】' : '';
    const preview = '今天我们一起去河边散步然后在小桥旁边看看红色的花朵';
    const final = '今天我们一起去河边散步，再到小桥旁边看看白色的花。';
    if (native) {
      harness.sendPaste(prefix + suffix);
      await harness.waitForNode(n => n.id === id && n.p.text === prefix + suffix);
      harness.sendEdit(id, prefix.length, prefix.length, '', prefix.length);
      await harness.waitForNode(n => n.id === id && n.p.cursor === prefix.length);
    }
    harness.sendText(preview);
    await harness.waitForNode(n => n.id === id && n.p.text === prefix + preview + suffix);

    // Retract one character at a time by deleting two and retyping one.
    // Each length accounts for the previous key, even before the next render.
    let burst = '';
    for (let i = preview.length; i > 1; i--) {
      const end = prefix.length + i;
      const pair = edit(sf, end - 2, end, end + suffix.length) + preview.charAt(i - 2);
      if (!native && i > preview.length - 2) {
        // The first two pairs arrive separately before the rapid final burst.
        harness.sendRawBytes(pair);
        await harness.waitForNode(n => n.id === id && n.p.text === preview.slice(0, i - 1));
      } else {
        burst += pair;
      }
    }
    burst += edit(sf, prefix.length, prefix.length + 1, prefix.length + 1 + suffix.length) + final;
    harness.sendRawBytes(burst);
    const node = await harness.waitForNode(n => n.id === id && String(n.p.text).includes('。'));
    expect(String(node.p.text).length).toBe(prefix.length + final.length + suffix.length);
    expect(node.p.text).toBe(prefix + final + suffix);
    expect(node.p.cursor).toBe(prefix.length + final.length);
    harness.assertWireInvariants();
  }, 15_000);
}

test('preserves rapid repeated keys and paste, ignores stale and unrelated edits', async () => {
  const harness = await launch();
  const sf = harness.getTree().id;
  const pasted = '哈哈哈哈，中文粘贴';
  const typed = '好好好'.repeat(10);
  const len = pasted.length + typed.length;
  harness.sendRawBytes(
    `\x1b[200~${pasted}\x1b[201~` + typed +
    edit(sf, len - 1, len, len, '对') +
    edit(sf, 0, 2, len - 1) + edit('other', 0, 2, len) + '！',
  );
  const node = await harness.waitForNode(n => n.id === id && String(n.p.text).endsWith('！'));
  expect(node.p.text).toBe(pasted + typed.slice(0, -1) + '对！');
  harness.assertWireInvariants();
}, 15_000);

test('undo and editor send act on the preceding edits and keys', async () => {
  const harness = await launch();
  const sf = harness.getTree().id;
  const draft = '/echo 甲乙';
  harness.sendRawBytes(
    draft + edit(sf, draft.length - 1, draft.length, draft.length, '丙') +
    composerEvent(sf, { ev: 'undo' }) + '丁' + composerEvent(sf, { ev: 'action', act: 'send' }),
  );
  await harness.waitForText('Local fixture echo: 甲乙丁', 'main');
  await harness.waitForReady();
  expect(harness.findById(id)?.p.text).toBe('');
  harness.assertWireInvariants();
}, 15_000);
