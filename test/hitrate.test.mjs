import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { auditCards } from '../lib/cards.mjs';

const CARD = `---
id: 测试-命中率
title: 测试卡
type: trap
rarity: common
anchors: [alpha, beta, gamma]
created: 2026-12-01
---

# 测试-命中率

## 首选
do thing

## 别再来
| 弯路 | 为什么不通 |
| --- | --- |
| x | y |

## 注意
- 判据：done

证据：test
`;

function fixture(lastHit) {
  const dir = mkdtempSync(join(tmpdir(), 'procedures-hitrate-'));
  writeFileSync(join(dir, '测试-命中率.md'), CARD, 'utf8');
  writeFileSync(join(dir, '_stats.json'), JSON.stringify({ version: 1, cards: { '测试-命中率': { hits: 3, last_hit: lastHit, last_session: 's1' } } }), 'utf8');
  return dir;
}

test('audit without --days keeps hitRate null and no rows', () => {
  const dir = fixture(new Date().toISOString());
  const result = auditCards(dir);
  assert.equal(result.hitRate, null);
  assert.deepEqual(result.hitRows, []);
});

test('audit --days reports recent hit cards and rate', () => {
  const dir = fixture(new Date().toISOString());
  const result = auditCards(dir, { hitDays: 7 });
  assert.equal(result.hitRate.days, 7);
  assert.equal(result.hitRate.cards, 1);
  assert.equal(result.hitRate.cardsWithHits, 1);
  assert.equal(result.hitRate.percent, 100);
  assert.equal(result.hitRows[0].hits, 3);
});

test('audit --days excludes cards whose last hit is older than the window', () => {
  const old = new Date(Date.now() - 30 * 86400000).toISOString();
  const dir = fixture(old);
  const result = auditCards(dir, { hitDays: 7 });
  assert.equal(result.hitRate.cardsWithHits, 0);
  assert.equal(result.hitRate.percent, 0);
});
