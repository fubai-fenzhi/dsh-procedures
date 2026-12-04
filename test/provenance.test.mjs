import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { auditCards, expiresAfterMs, needsReview } from '../lib/cards.mjs';
import { withPullProvenance } from '../lib/community.mjs';

const card = (extra = '') => `---
id: trap-001
title: 示例卡
type: trap
anchors: [a, b, c]
triggers: [x]
${extra}---

## 现象
x

## 根因
x

## 解法
x

## 证据
x

## 验证
x
`;

test('withPullProvenance inserts pulledFrom/pulledAt into frontmatter', () => {
  const out = withPullProvenance(card('code: trap-001\n'), {
    repo: 'fubai-fenzhi/dsh-procedures-community',
    branch: 'main',
    name: 'trap-001.md',
    at: new Date('2026-12-04T00:00:00Z'),
  });
  assert.match(out, /pulledFrom: fubai-fenzhi\/dsh-procedures-community@main\/cards\/trap-001\.md/);
  assert.match(out, /pulledAt: 2026-12-04/);
  // 仍在 frontmatter 内（第二个 --- 之前）
  const end = out.indexOf('\n---', 3);
  assert.ok(out.indexOf('pulledFrom') < end);
  assert.ok(out.includes('## 现象'));
});

test('withPullProvenance is idempotent and leaves cards without frontmatter untouched', () => {
  const first = withPullProvenance(card(), { name: 'a.md', at: new Date('2026-12-04T00:00:00Z') });
  const second = withPullProvenance(first, { name: 'a.md', at: new Date('2026-12-05T00:00:00Z') });
  assert.equal((second.match(/pulledFrom:/g) || []).length, 1);
  assert.equal(withPullProvenance('no frontmatter', { name: 'x.md' }), 'no frontmatter');
});

test('expiresAfterMs parses d/w/m/y with 90d fallback', () => {
  assert.equal(expiresAfterMs('90d'), 90 * 86400000);
  assert.equal(expiresAfterMs('2w'), 14 * 86400000);
  assert.equal(expiresAfterMs('bogus'), 90 * 86400000);
});

test('needsReview flags stale verifiedAt only', () => {
  const now = Date.parse('2026-12-04T00:00:00Z');
  assert.match(needsReview({ verifiedAt: '2026-01-01', expiresAfter: '90d' }, now), /待复核/);
  assert.equal(needsReview({ verifiedAt: '2026-12-01', expiresAfter: '90d' }, now), null);
  assert.equal(needsReview({ verifiedAt: null }, now), null);
});

test('auditCards reports needs-review as warning, not error', () => {
  const dir = mkdtempSync(join(tmpdir(), 'proc-review-'));
  mkdirSync(join(dir, 'cards'), { recursive: true });
  writeFileSync(join(dir, 'cards', 'old.md'), card('verifiedAt: 2026-01-01\nexpiresAfter: 90d\n'), 'utf8');
  const audit = auditCards(dir, { now: Date.parse('2026-12-04T00:00:00Z') });
  const hit = (audit.issues ?? []).find((issue) => issue.code === 'needs-review');
  assert.ok(hit, JSON.stringify(audit.issues));
  assert.equal(hit.severity, 'warn');
});
