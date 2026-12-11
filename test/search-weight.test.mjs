/**
 * search-weight.test.mjs — 1.10.0 / P-020 A：正文 + 触发词混合评分。
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { searchCards } from '../lib/cards.mjs';

function card(id, { trigger = '', body = '', anchors = ['a.one', 'a.two', 'a.three'] } = {}) {
  return [
    '---', `id: ${id}`, `title: ${id}`, 'type: trap',
    `triggers: [${trigger}]`, `anchors: [${anchors.join(', ')}]`,
    'valid_until: null', 'created: 2026-12-11', 'verifiedAt: 2026-12-11',
    'applies_when: [a, b, c]', 'not_when: [x, y, z]', '---', '',
    `# ${id}`, '', '## 现象', body || 'x', '', '## 首选', 'x', '', '## 被挡时', 'x', '', '## 别再来', 'x', '', '## 注意', 'x', '', '证据：test', '',
  ].join('\n');
}

test('body evidence scores even when another card has a trigger match', () => {
  const root = mkdtempSync(join(tmpdir(), 'search-weight-'));
  mkdirSync(join(root, 'cards'), { recursive: true });
  writeFileSync(join(root, 'cards', 'trigger.md'), card('trigger-card', { trigger: 'needle', body: '无关正文' }), 'utf8');
  writeFileSync(join(root, 'cards', 'body.md'), card('body-card', { trigger: 'other', body: '正文里有 needle 的实测证据' }), 'utf8');

  const hits = searchCards(root, 'needle', { max: 5 });
  assert.equal(hits.length, 2);
  assert.equal(hits[0].id, 'trigger-card');
  const body = hits.find((item) => item.id === 'body-card');
  assert.ok(body);
  assert.ok(body.matched.some((match) => match.on === 'body'));

  const strict = searchCards(root, 'needle', { max: 5, strict: true });
  assert.deepEqual(strict.map((item) => item.id), ['trigger-card'], 'strict 不靠正文兜底');
});
