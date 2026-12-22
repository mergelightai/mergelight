import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isKnownModel, KNOWN_MODELS } from '../../src/dashboard/models.ts';

test('every listed model is a name the server and the action accept, listed once', () => {
  for (const [provider, models] of Object.entries(KNOWN_MODELS)) {
    const names = models.map((m) => m.value);
    assert.equal(new Set(names).size, names.length, `${provider} lists a model twice`);
    for (const m of models) {
      assert.match(m.value, /^[\w.:/@[\]-]{1,100}$/, `${m.value} is a name the server accepts`);
      // These two values mean something else in the menu.
      assert.ok(!['auto', 'other'].includes(m.value));
      assert.ok(m.label && m.note);
    }
  }
});

test('Codex names are lowercase with dashes, which is the spelling Codex takes', () => {
  for (const m of KNOWN_MODELS.codex) assert.match(m.value, /^gpt-\d+(\.\d+)?-[a-z]+$/);
  assert.ok(isKnownModel('codex', 'gpt-6.2-sol'));
  assert.ok(!isKnownModel('codex', 'gpt62sol'));
  assert.ok(!isKnownModel('codex', 'opus'), 'a Claude model is not offered for Codex');
});

test('Antigravity names carry no effort, which agy refuses next to the one a review passes', () => {
  assert.ok(KNOWN_MODELS.antigravity.length);
  for (const m of KNOWN_MODELS.antigravity) assert.doesNotMatch(m.value, /-(low|medium|high|xhigh)$/);
});
