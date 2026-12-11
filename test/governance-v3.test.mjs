/**
 * governance-v3.test.mjs — 1.9.0：cutoff explain / env-bound / phenomena 校验 /
 * backfill 队列 / review 原子回写 / rare 快车道。
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { auditCards, reviewCard } from '../lib/cards.mjs';
import { recordHitAt, recordOutcomeAt } from '../lib/stats.mjs';

const CUTOFF = '2026-12-10T00:00:00Z';

function workspace() {
  const root = mkdtempSync(join(tmpdir(), 'procedures-v3-'));
  mkdirSync(join(root, 'cards'), { recursive: true });
  return root;
}

function card({ id = 'x-card', created = '2026-12-11', applies = ['a', 'b', 'c'], notWhen = ['x', 'y', 'z'], anchors = ['alpha', 'beta', 'gamma'], body = '' } = {}) {
  const lines = [
    '---', `id: ${id}`, `title: ${id} 标题`, 'type: trap', 'triggers: [t1, t2]',
    `anchors: [${anchors.join(', ')}]`, 'valid_until: null', `created: ${created}`, 'verifiedAt: 2026-01-01',
  ];
  if (applies) lines.push(`applies_when: [${applies.join(', ')}]`);
  if (notWhen) lines.push(`not_when: [${notWhen.join(', ')}]`);
  lines.push('---', '', `# ${id}`, '', '## 现象', 'x', '', '## 首选', 'x', '', '## 被挡时', 'x', '', '## 别再来', 'x', '', '## 注意', body || 'x', '', '证据：test', '');
  return lines.join('\n');
}

test('audit explain marks new error / legacy warn / complete ok', () => {
  const root = workspace();
  const oldFile = join(root, 'cards', 'old.md');
  writeFileSync(oldFile, card({ id: 'old', created: '2026-12-01', applies: null, notWhen: null }), 'utf8');
  const oldTime = new Date('2026-12-01T00:00:00Z');
  utimesSync(oldFile, oldTime, oldTime);
  writeFileSync(join(root, 'cards', 'new.md'), card({ id: 'new', applies: null, notWhen: null, anchors: ['n1', 'n2', 'n3'] }), 'utf8');
  writeFileSync(join(root, 'cards', 'ok.md'), card({ id: 'ok', anchors: ['o1', 'o2', 'o3'] }), 'utf8');
  const result = auditCards(root, { legacyCutoff: CUTOFF });
  const byId = Object.fromEntries(result.explain.map((row) => [row.id, row.decision]));
  assert.equal(byId.new, 'error');
  assert.equal(byId.old, 'warn');
  assert.equal(byId.ok, 'ok');
});

test('env-bound: absolute path / Windows-only command is an error on new cards, warn on legacy', () => {
  const root = workspace();
  writeFileSync(join(root, 'cards', 'new.md'), card({ id: 'env-new', body: '运行 E:\\Tools\\biliup\\cookies.json' }), 'utf8');
  const oldFile = join(root, 'cards', 'old.md');
  writeFileSync(oldFile, card({ id: 'env-old', created: '2026-12-01', anchors: ['e1', 'e2', 'e3'], body: '运行 E:\\Tools\\biliup\\cookies.json' }), 'utf8');
  const oldTime = new Date('2026-12-01T00:00:00Z');
  utimesSync(oldFile, oldTime, oldTime);
  const result = auditCards(root, { legacyCutoff: CUTOFF });
  assert.ok(result.issues.some((i) => i.file === 'new.md' && i.code === 'env-bound' && i.severity === 'error'));
  assert.ok(result.issues.some((i) => i.file === 'old.md' && i.code === 'env-bound' && i.severity === 'warn'));
});

test('backfill queue lists missing fields with hits>=3 and clears after fields added', () => {
  const root = workspace();
  writeFileSync(join(root, 'cards', 'debt.md'), card({ id: 'debt-card', applies: null, notWhen: null }), 'utf8');
  const stats = join(root, '_stats.json');
  for (let i = 0; i < 3; i += 1) recordHitAt(stats, { id: 'debt-card' }, { now: new Date('2026-12-10T00:00:00Z') });
  let result = auditCards(root, { legacyCutoff: CUTOFF });
  assert.ok(result.backfillQueue.some((row) => row.id === 'debt-card'));
  writeFileSync(join(root, 'cards', 'debt.md'), card({ id: 'debt-card' }), 'utf8');
  result = auditCards(root, { legacyCutoff: CUTOFF });
  assert.ok(!result.backfillQueue.some((row) => row.id === 'debt-card'));
});

test('phenomena audit rejects cardIds and nodes that hit no card', () => {
  const root = workspace();
  writeFileSync(join(root, 'cards', 'click.md'), card({ id: 'click-card', anchors: ['点不动', '界面无反馈'] }), 'utf8');
  writeFileSync(join(root, 'phenomena.json'), JSON.stringify({ version: 1, nodes: [
    { id: 'frontend-no-feedback', title: '前端无反馈', aliases: ['白屏', '点不动'], cardIds: ['click-card'] },
    { id: 'no-hit', title: '完全无关', aliases: ['无命中词'] },
  ] }), 'utf8');
  const result = auditCards(root, { legacyCutoff: CUTOFF });
  assert.ok(result.issues.some((i) => i.code === 'phenomena-card-list'));
  assert.ok(result.issues.some((i) => i.code === 'phenomena-node-nohit'));
});

test('reviewCard atomically updates verifiedAt and keeps body', () => {
  const root = workspace();
  const file = join(root, 'cards', 'review.md');
  writeFileSync(file, card({ id: 'review-card' }), 'utf8');
  const before = readFileSync(file, 'utf8');
  const result = reviewCard(root, 'review-card', { now: Date.parse('2026-12-11T12:00:00Z') });
  assert.equal(result.verifiedAt, '2026-12-11');
  const after = readFileSync(file, 'utf8');
  assert.match(after, /^verifiedAt: 2026-12-11$/m);
  assert.ok(after.includes('## 现象'));
});

test('rare fast lane: 3 hits + zero repeated + 100% adoption', () => {
  const root = workspace();
  writeFileSync(join(root, 'cards', 'fast.md'), card({ id: 'fast-card' }), 'utf8');
  const stats = join(root, '_stats.json');
  for (let i = 0; i < 3; i += 1) recordHitAt(stats, { id: 'fast-card' }, { now: new Date('2026-12-10T00:00:00Z') });
  for (let i = 0; i < 3; i += 1) recordOutcomeAt(stats, { id: 'fast-card' }, 'no_repeat', { now: new Date('2026-12-10T00:01:00Z') });
  const result = auditCards(root, { legacyCutoff: CUTOFF });
  const candidate = result.issues.find((i) => i.code === 'promotion-candidate');
  assert.ok(candidate);
  assert.match(candidate.message, /快车道/);
});
