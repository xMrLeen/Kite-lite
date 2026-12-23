// node --test test/
const test = require('node:test');
const assert = require('node:assert');
const S = require('../ui/status.js');

const box = ['─'.repeat(40), 'Bash command', '', '   rm -rf build/', '', 'Do you want to proceed?', '❯ 1. Yes', "  2. Yes, and don't ask again", '  3. No (esc)'];

test('reads a permission prompt and what it would run', () => {
  const q = S.parsePrompt(box);
  assert.deepStrictEqual(q.command, ['rm -rf build/']);
  assert.deepStrictEqual(S.roles(q), { once: 1, always: 2, deny: 3 });
  assert.strictEqual(S.keysFor(q, 3), '\x1b[B\x1b[B\r');
  assert.deepStrictEqual(S.analyse(q.command.join('\n')).risks, ['deletes recursively']);
});

test('a waiting prompt needs you', () => {
  assert.strictEqual(S.classify({ lines: box, quietMs: 1000 }), 'needs');
});

test('a menu without numbers is a question, not work', () => {
  const lines = [' Trust this folder?', ' ❯ No, exit', '   Yes, I trust this folder', ' enter to confirm · esc to cancel'];
  assert.strictEqual(S.classify({ lines, quietMs: 3000 }), 'needs');
  assert.strictEqual(S.classify({ lines, quietMs: 100 }), 'needs'); // just redrawn
});

test('the busy line means working, silence afterwards means done', () => {
  assert.strictEqual(S.classify({ lines: ['Editing… (4s · esc to interrupt)'], quietMs: 200 }), 'working');
  assert.strictEqual(S.classify({ lines: ['All tests pass.'], quietMs: 30000, worked: true }), 'done');
});
