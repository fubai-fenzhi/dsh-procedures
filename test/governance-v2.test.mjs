/**
 * governance-v2.test.mjs — 卡库治理 v2（2026-12-10）
 * 覆盖：applies_when/not_when 解析、分阶段 audit（新卡 error / 老卡 warn）、
 *       现象树别名检索、复核队列、rare 新判据（采纳率）。
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { auditCards, parseCard, searchCards } from '../lib/cards.mjs';
import { expandQuery, parsePhenomena } from '../lib/phenomena.mjs';
import { recordHitAt, recordOutcomeAt } from '../lib/stats.mjs';

function workspace() {
  const root = mkdtempSync(join(tmpdir(), 'procedures-v2-'));
  mkdirSync(join(root, 'cards'), { recursive: true });
  return root;
}

function card({ id = 'x-card', anchors = ['alpha', 'beta', 'gamma'], created = '2026-12-11', applies = null, notWhen = null, verifiedAt = '2026-01-01', rarity = 'common', body = '' } = {}) {
  const lines = [
    '---',
    `id: ${id}`,
    `title: ${id} 标题`,
    'type: trap',
    'triggers: [t1, t2]',
    `anchors: [${anchors.join(', ')}]`,
    'valid_until: null',
    `created: ${created}`,
    `verifiedAt: ${verifiedAt}`,
    `rarity: ${rarity}`,
  ];
  if (applies) lines.push(`applies_when: [${applies.join(', ')}]`);
  if (notWhen) lines.push(`not_when: [${notWhen.join(', ')}]`);
  lines.push('---', '', `# ${id}`, '', '## 现象', 'x', '', '## 首选', 'x', '', '## 被挡时', 'x', '', '## 别再来', 'x', '', '## 注意', body || 'x', '', '证据：test', '');
  return lines.join('\n');
}

test('parseCard reads applies_when / not_when from frontmatter', () => {
  const parsed = parseCard(card({ applies: ['a1', 'a2', 'a3'], notWhen: ['n1', 'n2', 'n3'] }), 'x.md');
  assert.deepEqual(parsed.appliesWhen, ['a1', 'a2', 'a3']);
  assert.deepEqual(parsed.notWhen, ['n1', 'n2', 'n3']);
});

test('phased audit: new card missing fields = error/exit2, legacy card = warn', () => {
  const root = workspace();
  writeFileSync(join(root, 'cards', 'new.md'), card({ id: 'new-card', created: '2026-12-11' }), 'utf8');
  const oldFile = join(root, 'cards', 'old.md');
  writeFileSync(oldFile, card({ id: 'old-card', created: '2026-12-01', anchors: ['old.one', 'old.two', 'old.three'] }), 'utf8');
  const oldTime = new Date('2026-12-01T00:00:00.000Z');
  utimesSync(oldFile, oldTime, oldTime);
  const result = auditCards(root, { legacyCutoff: '2026-12-10T00:00:00Z' });
  const byFile = (name) => result.issues.filter((issue) => issue.file === name);
  const newIssues = byFile('new.md');
  const oldIssues = byFile('old.md');
  assert.ok(newIssues.some((issue) => issue.severity === 'error' && issue.code === 'missing-applies-when'));
  assert.ok(oldIssues.some((issue) => issue.severity === 'warn' && issue.code === 'legacy-missing-applies-when'));
  assert.equal(result.exitCode, 2);
});

test('valid 3–6 fields pass; wrong count errors for new cards', () => {
  const root = workspace();
  writeFileSync(join(root, 'cards', 'ok.md'), card({ id: 'ok-card', applies: ['a', 'b', 'c'], notWhen: ['x', 'y', 'z'] }), 'utf8');
  writeFileSync(join(root, 'cards', 'bad.md'), card({ id: 'bad-card', applies: ['a', 'b'], notWhen: ['x', 'y', 'z'], anchors: ['bad.one', 'bad.two', 'bad.three'] }), 'utf8');
  const result = auditCards(root, { legacyCutoff: '2026-12-10T00:00:00Z' });
  assert.ok(!result.issues.some((issue) => issue.file === 'ok.md' && /applies/.test(issue.code)));
  assert.ok(result.issues.some((issue) => issue.file === 'bad.md' && issue.code === 'applies-count'));
});

test('phenomenon tree expands alias queries and keeps only nodes/aliases', () => {
  const tree = parsePhenomena(JSON.stringify({
    version: 1,
    nodes: [{ id: 'frontend-no-feedback', title: '前端无反馈', aliases: ['白屏', '点不动', '没反应'] }],
  }));
  assert.deepEqual(tree.errors, []);
  const expanded = expandQuery('页面白屏', tree);
  assert.equal(expanded.node.id, 'frontend-no-feedback');
  assert.ok(expanded.terms.includes('点不动'));

  const root = workspace();
  writeFileSync(join(root, 'phenomena.json'), JSON.stringify({ version: 1, nodes: [{ id: 'frontend-no-feedback', title: '前端无反馈', aliases: ['白屏', '点不动', '没反应'] }] }), 'utf8');
  writeFileSync(join(root, 'cards', 'click.md'), card({ id: 'click-card', anchors: ['点不动', '界面无反馈'], applies: ['a', 'b', 'c'], notWhen: ['x', 'y', 'z'] }), 'utf8');
  const hits = searchCards(root, '白屏');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, 'click-card');
  assert.equal(hits[0].phenomenon, 'frontend-no-feedback');
});

test('review queue: recent hit + verifiedAt>90d, sorted by hits, silent when no recent hit', () => {
  const root = workspace();
  writeFileSync(join(root, 'cards', 'stale.md'), card({ id: 'stale-card', verifiedAt: '2026-01-01', applies: ['a', 'b', 'c'], notWhen: ['x', 'y', 'z'] }), 'utf8');
  writeFileSync(join(root, 'cards', 'cold.md'), card({ id: 'cold-card', verifiedAt: '2026-01-01', anchors: ['cold.one', 'cold.two', 'cold.three'], applies: ['a', 'b', 'c'], notWhen: ['x', 'y', 'z'] }), 'utf8');
  const statsFile = join(root, '_stats.json');
  recordHitAt(statsFile, { id: 'stale-card' }, { now: new Date('2026-05-20T00:00:00.000Z') });
  const result = auditCards(root, { now: Date.parse('2026-06-01T00:00:00.000Z'), legacyCutoff: '2026-12-10T00:00:00Z' });
  assert.equal(result.reviewQueue.length, 1);
  assert.equal(result.reviewQueue[0].id, 'stale-card');
});

test('rare promotion needs adoption>=80% and repeated<=1', () => {
  const root = workspace();
  writeFileSync(join(root, 'cards', 'p.md'), card({ id: 'promo-card', applies: ['a', 'b', 'c'], notWhen: ['x', 'y', 'z'] }), 'utf8');
  const statsFile = join(root, '_stats.json');
  for (let i = 0; i < 3; i += 1) recordHitAt(statsFile, { id: 'promo-card' }, { now: new Date('2026-12-10T00:00:00.000Z') });
  recordOutcomeAt(statsFile, { id: 'promo-card' }, 'no_repeat', { now: new Date('2026-12-10T00:01:00.000Z') });
  recordOutcomeAt(statsFile, { id: 'promo-card' }, 'no_repeat', { now: new Date('2026-12-10T00:02:00.000Z') });
  let result = auditCards(root, { legacyCutoff: '2026-12-10T00:00:00Z' });
  assert.ok(result.issues.some((issue) => issue.code === 'promotion-candidate'));

  const root2 = workspace();
  writeFileSync(join(root2, 'cards', 'p.md'), card({ id: 'promo-card', applies: ['a', 'b', 'c'], notWhen: ['x', 'y', 'z'] }), 'utf8');
  const stats2 = join(root2, '_stats.json');
  for (let i = 0; i < 3; i += 1) recordHitAt(stats2, { id: 'promo-card' }, { now: new Date('2026-12-10T00:00:00.000Z') });
  result = auditCards(root2, { legacyCutoff: '2026-12-10T00:00:00Z' });
  assert.ok(result.issues.some((issue) => issue.code === 'promotion-blocked'));
  assert.ok(!result.issues.some((issue) => issue.code === 'promotion-candidate'));
});
