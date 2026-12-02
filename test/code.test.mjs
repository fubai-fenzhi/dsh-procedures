import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { auditCards } from '../lib/cards.mjs';

function card({ id = '测试-编码', code, summary } = {}) {
  const meta = [
    '---',
    `id: ${id}`,
    'title: 测试卡',
    'type: trap',
    'rarity: common',
    'anchors: [alpha, beta, gamma]',
    'created: 2026-12-02',
    ...(code !== undefined ? [`code: ${code}`] : []),
    ...(summary !== undefined ? [`summary: ${summary}`] : []),
    '---',
    '',
    '# 测试卡',
    '',
    '## 首选',
    'x',
    '',
    '## 别再来',
    '| a | b |',
    '| --- | --- |',
    '| c | d |',
    '',
    '## 注意',
    '- 判据：done',
    '',
    '证据：test',
  ].join('\n');
  return meta;
}

function fixture(cards) {
  const dir = mkdtempSync(join(tmpdir(), 'procedures-code-'));
  for (const [name, content] of Object.entries(cards)) writeFileSync(join(dir, name), content, 'utf8');
  return dir;
}

const codes = (result) => result.issues.map((issue) => issue.code);

test('valid code and short summary pass audit', () => {
  const dir = fixture({ 'a.md': card({ code: 'env-001', summary: '一句话' }) });
  const result = auditCards(dir);
  assert.equal(codes(result).includes('bad-code'), false);
  assert.equal(codes(result).includes('duplicate-code'), false);
  assert.equal(codes(result).includes('summary-too-long'), false);
});

test('bad code format is an error', () => {
  const dir = fixture({ 'a.md': card({ code: 'env1' }) });
  assert.ok(codes(auditCards(dir)).includes('bad-code'));
});

test('duplicate code across cards is an error', () => {
  const dir = fixture({
    'a.md': card({ id: 'a', code: 'env-001' }),
    'b.md': card({ id: 'b', code: 'env-001' }),
  });
  assert.ok(codes(auditCards(dir)).includes('duplicate-code'));
});

test('summary longer than 60 chars is a warning', () => {
  const dir = fixture({ 'a.md': card({ code: 'env-001', summary: '字'.repeat(61) }) });
  assert.ok(codes(auditCards(dir)).includes('summary-too-long'));
});
