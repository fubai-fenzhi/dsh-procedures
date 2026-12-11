import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';

import { hitsOf, outcomesOf, readStats, readStatsAt } from './stats.mjs';
import { expandQuery, loadPhenomena } from './phenomena.mjs';

export const CARD_LIMIT_BYTES = 2048;
export const RARE_LIMIT_BYTES = 3072;
const FRONT_MATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
const REQUIRED_SECTIONS = ['首选', '别再来', '注意'];

function unquote(value) {
  const text = String(value ?? '').trim();
  if (text.length >= 2) {
    const first = text[0];
    const last = text[text.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return text.slice(1, -1);
    }
  }
  return text;
}

/** Parse the small YAML subset used by card front matter. */
export function parseYamlLite(source) {
  const out = {};
  const lines = String(source ?? '').split(/\r?\n/);
  let key = null;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].replace(/\s+$/, '');
    if (!line.trim() || line.trimStart().startsWith('#')) continue;

    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item && key !== null) {
      if (!Array.isArray(out[key])) out[key] = [];
      out[key].push(unquote(item[1]));
      continue;
    }

    const pair = /^([A-Za-z0-9_.-]+):\s*(.*)$/.exec(line);
    if (!pair) continue;
    key = pair[1];
    const raw = pair[2].trim();
    if (raw === '|' || raw === '>') {
      const block = [];
      let cursor = index + 1;
      while (cursor < lines.length) {
        const next = lines[cursor];
        if (next.trim() === '') {
          block.push('');
          cursor += 1;
          continue;
        }
        if (!/^\s+/.test(next)) break;
        block.push(next);
        cursor += 1;
      }
      const nonEmpty = block.filter((row) => row.trim().length > 0);
      const indent = nonEmpty.length > 0
        ? Math.min(...nonEmpty.map((row) => /^\s*/.exec(row)[0].length))
        : 0;
      const content = block.map((row) => row.slice(indent)).join('\n');
      out[key] = raw === '|' ? content.replace(/\s+$/, '') : content.replace(/\s+/g, ' ').trim();
      index = cursor - 1;
      continue;
    }
    if (raw === '') {
      out[key] = [];
      continue;
    }
    if (raw === 'null' || raw === '~') {
      out[key] = null;
      continue;
    }
    if (raw.startsWith('[') && raw.endsWith(']')) {
      out[key] = raw
        .slice(1, -1)
        .split(',')
        .map((part) => unquote(part))
        .filter(Boolean);
      continue;
    }
    out[key] = unquote(raw);
  }
  return out;
}

export function parseFrontMatter(text) {
  const match = FRONT_MATTER_RE.exec(String(text ?? ''));
  if (!match) return { data: {}, body: String(text ?? ''), hasFrontMatter: false };
  return {
    data: parseYamlLite(match[1]),
    body: String(text ?? '').slice(match[0].length),
    hasFrontMatter: true,
  };
}

function normalizeList(value) {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  return String(value)
    .split(/[,，、;；\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function firstHeading(body) {
  const match = /^#\s+(.+)$/m.exec(body);
  return match ? match[1].trim() : '';
}

function legacyField(body, label) {
  const pattern = new RegExp(
    `^\\s*(?:>\\s*)?(?:\\*\\*)?${label}(?:\\*\\*)?\\s*[：:]\\s*(.+)$`,
    'm',
  );
  const match = pattern.exec(body);
  return match ? match[1].trim() : '';
}

function normalizeLegacyAnchors(raw) {
  return raw
    .split(/[,，、;；]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function firstFencedCode(body) {
  const match = /```([^\n`]*)\r?\n([\s\S]*?)```/.exec(body);
  if (!match) return { language: '', code: '' };
  return { language: match[1].trim(), code: match[2].trim() };
}

export function parseCard(text, filePath = '<memory>') {
  const source = String(text ?? '');
  const { data, body, hasFrontMatter } = parseFrontMatter(source);
  const legacyTrigger = legacyField(body, '触发');
  const legacyAnchor = legacyField(body, '锚点');

  const anchors = normalizeList(data.anchors ?? data.anchor)
    .concat(normalizeLegacyAnchors(legacyAnchor))
    .filter((item, index, list) => list.indexOf(item) === index);
  const triggers = normalizeList(data.triggers ?? data.trigger).concat(
    legacyTrigger ? [legacyTrigger] : [],
  );

  const file = basename(filePath);
  const id = String(data.id ?? file.replace(/\.md$/i, '')).trim();
  const title = String(data.title ?? firstHeading(body) ?? file).trim() || file;
  const type = String(data.type ?? 'trap').trim().toLowerCase() || 'trap';
  const rarity = String(data.rarity ?? 'common').trim().toLowerCase() || 'common';
  const fenced = firstFencedCode(body);
  const actionableCode = String(data.actionable_code ?? '').trim() || fenced.code;
  const language = String(data.language ?? fenced.language ?? '').trim();
  const requires = normalizeList(data.requires ?? data.require);
  const excludes = normalizeList(data.excludes ?? data.exclude);
  // 卡库治理 v2：适用面进 frontmatter（人读机器查同一份），正文不重复。
  const appliesWhen = normalizeList(data.applies_when ?? data.appliesWhen ?? data['适用条件']);
  const notWhen = normalizeList(data.not_when ?? data.notWhen ?? data['不适用条件']);
  const validUntil = data.valid_until ?? data.expires ?? null;
  const validUntilTime = (() => {
    if (validUntil === null || validUntil === undefined || validUntil === '') return null;
    const time = Date.parse(String(validUntil));
    return Number.isFinite(time) ? time : null;
  })();

  return {
    path: filePath,
    file,
    id,
    title,
    type,
    isSpell: type === 'spell',
    rarity,
    anchors,
    triggers,
    requires,
    excludes,
    appliesWhen,
    notWhen,
    anchorKeys: anchors.map((item) => item.toLowerCase()),
    triggerKeys: triggers.map((item) => item.toLowerCase()),
    requireKeys: requires.map((item) => item.toLowerCase()),
    excludeKeys: excludes.map((item) => item.toLowerCase()),
    actionableCode,
    language,
    validUntil,
    validUntilTime,
    environment: data.environment ?? null,
    code: data.code ?? null,
    summary: data.summary ?? null,
    created: data.created ?? null,
    lastHit: data.last_hit ?? null,
    // 卡片来源与时效（社区卡必填；老卡可为空）
    pulledFrom: data.pulledFrom ?? null,
    pulledAt: data.pulledAt ?? null,
    verifiedAt: data.verifiedAt ?? data.verified_at ?? null,
    expiresAfter: data.expiresAfter ?? data.expires_after ?? '90d',
    hits: Number.parseInt(String(data.hits ?? '0'), 10) || 0,
    body,
    text: source,
    hasFrontMatter,
    size: Buffer.byteLength(source, 'utf8'),
  };
}

/** 复核通过：只原子回写 verifiedAt（frontmatter），不动正文；返回新值。 */
export function reviewCard(dir, idOrFile, { now = Date.now() } = {}) {
  const target = String(idOrFile ?? '').trim();
  if (!target) throw new Error('review 需要卡 id 或文件名');
  const card = loadCards(dir, { refresh: true }).find((item) => item.id === target || item.file === target || item.path === target);
  if (!card) throw new Error(`找不到卡：${target}`);
  const text = readFileSync(card.path, 'utf8');
  const date = new Date(now).toISOString().slice(0, 10);
  const updated = /^verifiedAt:.*$/m.test(text)
    ? text.replace(/^verifiedAt:.*$/m, `verifiedAt: ${date}`)
    : text.replace(/^---\r?\n/, `---\nverifiedAt: ${date}\n`);
  const tmp = `${card.path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, updated, 'utf8');
  renameSync(tmp, card.path);
  clearCardCache();
  return { ok: true, file: card.file, id: card.id, verifiedAt: date };
}

function listMarkdownFiles(dir) {
  const files = [];
  if (!existsSync(dir)) return files;
  for (const name of readdirSync(dir)) {
    if (!name.toLowerCase().endsWith('.md')) continue;
    if (name.startsWith('_')) continue;
    if (name === 'INDEX.md' || name === 'README.md') continue;
    files.push(resolve(dir, name));
  }
  return files;
}

const CARD_CACHE = new Map();
const CARD_CACHE_TTL_MS = 750;

export function clearCardCache() {
  CARD_CACHE.clear();
}

function collectCardFiles(root) {
  const files = new Set();
  for (const file of listMarkdownFiles(join(root, 'cards'))) files.add(file);
  for (const file of listMarkdownFiles(root)) files.add(file);
  return [...files].sort();
}

function signatureOf(files) {
  return files.map((file) => {
    try {
      const stat = statSync(file);
      return `${file}:${stat.mtimeMs}:${stat.size}`;
    } catch {
      return `${file}:missing`;
    }
  }).join('|');
}

export function loadCards(dir, options = {}) {
  const root = resolve(dir);
  const scope = options.scope ?? 'workspace';
  const files = collectCardFiles(root);
  const key = `${root}\u0000${scope}`;
  const cached = CARD_CACHE.get(key);
  const now = Date.now();
  if (!options.refresh && cached !== undefined && now - cached.checkedAt < CARD_CACHE_TTL_MS) {
    return cached.cards;
  }

  const signature = signatureOf(files);
  if (!options.refresh && cached !== undefined && cached.signature === signature) {
    cached.checkedAt = now;
    return cached.cards;
  }

  const cards = files.map((file) => ({
    ...parseCard(readFileSync(file, 'utf8'), file),
    scope,
    mtimeMs: (() => {
      try { return statSync(file).mtimeMs; } catch { return 0; }
    })(),
  }));
  CARD_CACHE.set(key, { signature, cards, checkedAt: now });
  return cards;
}

export function isExpired(card, now = Date.now()) {
  if (Number.isFinite(card.validUntilTime)) return card.validUntilTime < now;
  if (card.validUntilTime === null) return false;
  if (card.validUntil === null || card.validUntil === undefined || card.validUntil === '') {
    return false;
  }
  const time = Date.parse(String(card.validUntil));
  return Number.isFinite(time) && time < now;
}

/** expiresAfter 支持 `90d` / `30` / `2w`；返回毫秒数，无法解析时用默认 90 天。 */
export function expiresAfterMs(value, fallbackDays = 90) {
  const text = String(value ?? '').trim().toLowerCase();
  const match = text.match(/^(\d+)\s*([dwmy]?)$/);
  if (!match) return fallbackDays * 86400000;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return fallbackDays * 86400000;
  const unit = match[2] || 'd';
  const factor = unit === 'w' ? 7 : unit === 'm' ? 30 : unit === 'y' ? 365 : 1;
  return amount * factor * 86400000;
}

/** verifiedAt 超过 expiresAfter → 返回「待复核」原因；未提供 verifiedAt 的老卡不报（兼容）。 */
export function needsReview(card, now = Date.now()) {
  const verified = card?.verifiedAt;
  if (!verified) return null;
  const time = Date.parse(String(verified));
  if (!Number.isFinite(time)) return null;
  const limit = expiresAfterMs(card?.expiresAfter);
  if (now - time > limit) {
    return `verifiedAt ${String(verified).slice(0, 10)} 已超 ${String(card?.expiresAfter ?? '90d')}（待复核，不删卡）`;
  }
  return null;
}

function tokens(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length >= 2);
}

function matchTrigger(trigger, triggerLower, query, lowerQuery) {
  const text = String(trigger ?? '').trim();
  if (!text) return false;
  const regex = /^\/(.+)\/([a-z]*)$/s.exec(text);
  if (regex) {
    try {
      return new RegExp(regex[1], regex[2]).test(query);
    } catch {
      return false;
    }
  }
  return triggerLower.length >= 2 && lowerQuery.includes(triggerLower);
}

/**
 * Rank cards against a task/error string. Anchors outrank triggers; body text
 * is only a last resort so a long error message does not match everything.
 * `strict` disables title/body fallback; `globalDir` adds a read-only library
 * where workspace cards with the same id win.
 */
export function searchCards(dir, query, options = {}) {
  const rawQuery = String(query ?? '').trim();
  if (!rawQuery) return [];
  const now = options.now ?? Date.now();
  const lowerQuery = rawQuery.toLowerCase();
  const max = Number.isInteger(options.max) ? options.max : 3;
  // 现象树：只存节点+别名；检索时把别名展开成同义词，不复制卡。
  const tree = loadPhenomena(dir);
  const expanded = expandQuery(rawQuery, tree);
  const expandedTerms = expanded.terms.filter((term) => term.length >= 2);
  const combinedQuery = [rawQuery, ...expandedTerms].join(' ');
  const lowerCombined = combinedQuery.toLowerCase();
  const scored = [];

  const workspaceCards = loadCards(dir, { scope: 'workspace' });
  let cards = workspaceCards;
  if (options.globalDir) {
    const workspaceIds = new Set(workspaceCards.map((card) => card.id));
    const globalCards = loadCards(options.globalDir, { scope: 'global' })
      .filter((card) => !workspaceIds.has(card.id));
    cards = workspaceCards.concat(globalCards);
  }

  for (const card of cards) {
    const expired = isExpired(card, now);
    if (expired && !options.includeExpired) continue;

    const excluded = card.excludeKeys.some(
      (term) => term.length >= 2 && lowerQuery.includes(term),
    );
    if (excluded) continue;
    const missingRequired = card.requireKeys.some(
      (term) => term.length >= 2 && !lowerQuery.includes(term),
    );
    if (missingRequired) continue;

    let score = 0;
    const matched = [];

    card.anchorKeys.forEach((anchorKey, index) => {
      if (anchorKey.length < 2) return;
      if (lowerQuery.includes(anchorKey)) {
        score += 3;
        matched.push({ on: 'anchor', value: card.anchors[index] });
        return;
      }
      const viaPhenomenon = expandedTerms.some((term) => {
        const needle = term.toLowerCase();
        return needle.includes(anchorKey) || anchorKey.includes(needle);
      });
      if (viaPhenomenon) {
        score += 2;
        matched.push({ on: 'phenomenon', value: card.anchors[index], node: expanded.node?.id ?? '' });
      }
    });
    card.triggers.forEach((trigger, index) => {
      if (matchTrigger(trigger, card.triggerKeys[index], combinedQuery, lowerCombined)) {
        score += 2;
        matched.push({ on: 'trigger', value: trigger });
      }
    });
    if (score === 0 && options.strict !== true) {
      for (const token of tokens(`${card.title} ${card.file}`)) {
        if (token.length >= 4 && lowerCombined.includes(token)) {
          score += 1;
          matched.push({ on: 'title', value: token });
        }
      }
    }
    // 1.10.0 / P-020 A：正文与触发词混合评分。正文命中即使已有触发词也计分（权重 1，
    // 低于 trigger 2 / anchor 3），避免「只写了触发词但正文没内容」的卡压过有正文证据的卡。
    if (options.strict !== true) {
      const queryTerms = [rawQuery, ...expandedTerms].map((term) => term.toLowerCase()).filter((term) => term.length >= 2);
      let bodyHits = 0;
      const bodyLower = card.body.toLowerCase();
      for (const term of queryTerms) {
        let at = 0;
        while ((at = bodyLower.indexOf(term, at)) !== -1) {
          bodyHits += 1;
          at += term.length;
          if (bodyHits >= 4) break;
        }
        if (bodyHits >= 4) break;
      }
      if (bodyHits > 0) {
        score += Math.min(2, bodyHits);
        matched.push({ on: 'body', value: rawQuery, hits: bodyHits });
      }
    }

    const penalty = card.scope === 'global' && Number.isFinite(Number(options.globalPenalty))
      ? Number(options.globalPenalty)
      : 0;
    const adjusted = score - penalty;
    if (adjusted > 0) scored.push({ ...card, score: adjusted, matched, expired, phenomenon: expanded.node?.id ?? null });
  }

  scored.sort((left, right) => right.score - left.score
    || (left.scope === right.scope ? 0 : left.scope === 'workspace' ? -1 : 1)
    || left.file.localeCompare(right.file));
  return scored.slice(0, max);
}

export function auditCards(dir, options = {}) {
  const now = options.now ?? Date.now();
  const staleDays = Number.isFinite(Number(options.staleDays)) && Number(options.staleDays) > 0
    ? Number(options.staleDays)
    : 90;
  // 卡库治理 v2：分阶段。传 legacyCutoff 时，cutoff 后新增/修改且缺 applies_when/not_when = error；
  // 之前的老卡只 warn（宽限到 12-31）。不传时全部按老卡 warn，保持旧测试/旧调用兼容。
  const cutoffMs = options.legacyCutoff ? Date.parse(String(options.legacyCutoff)) : NaN;
  const workspaceCards = loadCards(dir, { refresh: true, scope: 'workspace' });
  const workspaceStats = readStats(dir);
  const globalCards = options.globalDir
    ? loadCards(options.globalDir, { refresh: true, scope: 'global' })
    : [];
  const globalStats = options.globalStatsFile
    ? readStatsAt(options.globalStatsFile)
    : { version: 1, cards: {}, updated_at: null };

  const entries = [
    ...workspaceCards.map((card) => ({ card, scope: 'workspace', stats: workspaceStats })),
    ...globalCards.map((card) => ({ card, scope: 'global', stats: globalStats })),
  ];
  const issues = [];
  const explainRows = [];
  const seenIds = new Map();
  const seenCodes = new Map();

  for (const { card, scope, stats } of entries) {
    const report = (severity, code, message) => {
      issues.push({ severity, code, file: card.file, scope, message });
    };

    if (!card.hasFrontMatter) {
      report('warn', 'no-front-matter', '缺少 YAML front matter（按旧卡兼容读取）');
    }
    if (!card.id) report('error', 'no-id', '缺少 id');
    if (!card.title) report('error', 'no-title', '缺少 title');
    if (card.anchors.length === 0) {
      report('error', 'no-anchors', '缺少 anchors，失败时无法精确命中');
    } else if (card.anchors.length < 3) {
      report('warn', 'few-anchors', `只有 ${card.anchors.length} 个锚点，建议 3–8 个`);
    } else if (card.anchors.length > 8) {
      report('warn', 'many-anchors', `有 ${card.anchors.length} 个锚点，过多等于没筛`);
    }
    if (card.triggers.length === 0) report('warn', 'no-triggers', '缺少 triggers');
    // 适用面字段（3–6 条）：新/改卡缺失 = error；老卡 warn（宽限 2026-12-31）。
    const createdMs = card.created ? Date.parse(String(card.created)) : NaN;
    const touchedAfterCutoff = Number.isFinite(cutoffMs)
      && ((Number.isFinite(createdMs) && createdMs >= cutoffMs) || (card.mtimeMs || 0) >= cutoffMs);
    const schemaSeverity = touchedAfterCutoff ? 'error' : 'warn';
    const schemaPrefix = touchedAfterCutoff ? '' : 'legacy-';
    const missingApplies = card.appliesWhen.length === 0;
    const missingNot = card.notWhen.length === 0;
    if (missingApplies && missingNot) {
      report(schemaSeverity, schemaPrefix + 'missing-applies-when', '缺少 applies_when / not_when（各 3–6 条，进 frontmatter）');
    } else if (missingApplies || missingNot) {
      report(schemaSeverity, schemaPrefix + 'incomplete-applies', `适用面字段不全：applies_when ${card.appliesWhen.length} 条 / not_when ${card.notWhen.length} 条（各需 3–6 条）`);
    } else {
      for (const [name, list] of [['applies_when', card.appliesWhen], ['not_when', card.notWhen]]) {
        if (list.length < 3 || list.length > 6) {
          report(schemaSeverity, schemaPrefix + 'applies-count', `${name} 有 ${list.length} 条，需 3–6 条`);
        }
      }
    }
    if (Number.isFinite(cutoffMs)) {
      const exact = card.appliesWhen.length > 0 && card.notWhen.length > 0
        && card.appliesWhen.length >= 3 && card.appliesWhen.length <= 6
        && card.notWhen.length >= 3 && card.notWhen.length <= 6;
      explainRows.push({
        file: card.file,
        id: card.id,
        created: card.created ?? null,
        mtime: card.mtimeMs ? new Date(card.mtimeMs).toISOString() : null,
        cutoff: new Date(cutoffMs).toISOString(),
        decision: exact ? 'ok' : touchedAfterCutoff ? 'error' : 'warn',
        missing: missingApplies || missingNot,
      });
    }
    // env-bound（2026-12-11）：绝对路径 / 仅 Windows 命令 → 新卡 error、存量 warn。
    const envText = `${card.actionableCode ?? ''}\n${card.body ?? ''}`;
    const absolutePath = /[A-Za-z]:\\|\/Users\/|\/home\/|~[\\/]/.test(envText);
    const windowsOnly = /\b(?:powershell|pwsh|cmd\.exe)\b|\.ps1\b/i.test(envText);
    const hasCrossPlatform = /\b(?:bash|sh|node|node\.js)\b/i.test(envText) || /仅\s*Windows/.test(envText);
    if (absolutePath) {
      report(schemaSeverity, 'env-bound', '含绝对路径；改用 `<workspace>/…` 占位符');
    } else if (windowsOnly && !hasCrossPlatform) {
      report(schemaSeverity, 'env-bound', '仅 Windows 命令未给等价写法；补 bash/node 写法或明写「仅 Windows」');
    }
    if (card.type === 'spell') {
      if (!card.actionableCode) {
        report('error', 'spell-without-code', 'spell 卡缺少 actionable_code 或代码块');
      }
      if (!card.language) {
        report('warn', 'spell-without-language', 'spell 卡建议标注 language');
      }
      if (!card.body.includes('验证')) {
        report('error', 'spell-without-verify', 'spell 卡缺少「验证」段');
      }
    } else if (card.type !== 'trap') {
      report('warn', 'unknown-type', `未知 type「${card.type}」，按 trap 处理`);
    }
    const limit = card.rarity === 'rare' ? RARE_LIMIT_BYTES : CARD_LIMIT_BYTES;
    if (card.size > limit) {
      report('error', 'oversize', `${card.size} B 超过 ${limit} B 上限（${card.rarity}）`);
    }
    if (!['common', 'rare'].includes(card.rarity)) {
      report('warn', 'unknown-rarity', `未知 rarity「${card.rarity}」，按 common 处理`);
    }
    const hits = hitsOf(stats, card);
    const outcomes = outcomesOf(stats, card);
    const outcomeTotal = outcomes.repeated + outcomes.noRepeat;
    const adoption = outcomeTotal > 0 ? outcomes.noRepeat / outcomeTotal : null;
    // 升 rare 判据（2026-12-10）：hits≥3 且采纳率≥80% 且 repeated≤1；裸命中不再升级。
    const rareBar = hits >= 3 && adoption !== null && adoption >= 0.8 && outcomes.repeated <= 1;
    const fastLane = hits >= 3 && outcomes.repeated === 0 && adoption === 1;
    if (hits >= 3 && card.rarity !== 'rare') {
      if (rareBar) {
        report('info', 'promotion-candidate', `命中 ${hits} 次 / 采纳 ${Math.round(adoption * 100)}%（repeated ${outcomes.repeated}）${fastLane ? '，走快车道' : ''}，可考虑升 rare（需人工改 YAML）`);
      } else {
        const why = adoption === null
          ? '无采纳数据（no_repeat/repeated 都 0）'
          : `采纳 ${Math.round(adoption * 100)}% / repeated ${outcomes.repeated}`;
        report('info', 'promotion-blocked', `命中 ${hits} 次但未达升 rare 判据（${why}；需 hits≥3 + 采纳≥80% + repeated≤1）`);
      }
    }
    if (card.rarity === 'rare' && !rareBar) {
      report('warn', 'rare-below-bar', `rare 但未达判据（hits ${hits} / 采纳 ${adoption === null ? '无数据' : Math.round(adoption * 100) + '%'} / repeated ${outcomes.repeated}）`);
    }
    if (outcomes.repeated >= 2 && outcomes.repeated >= outcomes.noRepeat) {
      report(
        'warn',
        'repeat-after-hint',
        `命中后同类错误复发 ${outcomes.repeated} 次 / 未复发 ${outcomes.noRepeat} 次；检查锚点或解法`,
      );
    }
    for (const section of REQUIRED_SECTIONS) {
      if (!card.body.includes(section)) {
        report('error', 'missing-section', `缺少「${section}」段`);
      }
    }
    if (!card.body.includes('证据')) report('warn', 'no-evidence', '缺少「证据」段');
    if (isExpired(card, now)) {
      report('warn', 'expired', `valid_until ${card.validUntil} 已过期`);
    }
    // 时效：verifiedAt 超过 expiresAfter（如 90d）→ 警告级「待复核」，不 fail、不删卡
    const review = needsReview(card, now);
    if (review) {
      report('warn', 'needs-review', review);
    }
    if (scope === 'global') {
      const last = stats.cards?.[card.id]?.last_hit;
      const baselineText = typeof last === 'string' ? last : card.created;
      const baseline = baselineText ? Date.parse(String(baselineText)) : NaN;
      if (Number.isFinite(baseline) && now - baseline > staleDays * 86400000) {
        report('warn', 'stale-global', `global 卡最后活动 ${baselineText}，超过 ${staleDays} 天；考虑复核/退役`);
      }
    }
    const key = `${scope}\u0000${card.id}`;
    if (seenIds.has(key)) {
      report('error', 'duplicate-id', `id 与 ${seenIds.get(key)} 重复`);
    } else {
      seenIds.set(key, card.file);
    }
    if (card.code !== null && card.code !== undefined && String(card.code).trim() !== '') {
      const code = String(card.code).trim();
      if (!/^[a-z]{3,6}-\d{3}$/.test(code)) {
        report('error', 'bad-code', `code「${code}」不符合 <域>-<3位> 格式（域为 3–6 位小写字母）`);
      }
      const codeKey = `${scope}\u0000${code}`;
      if (seenCodes.has(codeKey)) {
        report('error', 'duplicate-code', `code 与 ${seenCodes.get(codeKey)} 重复`);
      } else {
        seenCodes.set(codeKey, card.file);
      }
    }
    if (card.summary !== null && card.summary !== undefined && String(card.summary).trim() !== '') {
      const length = [...String(card.summary).trim()].length;
      if (length > 60) {
        report('warn', 'summary-too-long', `summary 有 ${length} 字，超过 60 字上限`);
      }
    }
  }

  const order = { error: 0, warn: 1, info: 2 };
  // 过期复核搭便车：近 30 天有命中且 verifiedAt 超期才进队列；没人命中的老卡不催。
  const reviewQueue = entries.map(({ card, scope, stats }) => {
    const review = needsReview(card, now);
    if (!review) return null;
    const entry = stats.cards?.[card.id] ?? {};
    const hits = Number(entry.hits) || 0;
    const lastHit = typeof entry.last_hit === 'string' ? entry.last_hit : null;
    const lastAt = lastHit ? Date.parse(lastHit) : NaN;
    const within30d = Number.isFinite(lastAt) && lastAt >= now - 30 * 86400000;
    if (!within30d) return null;
    return { file: card.file, id: card.id, scope, hits, lastHit, verifiedAt: card.verifiedAt, reason: review };
  }).filter(Boolean).sort((left, right) => right.hits - left.hits || left.file.localeCompare(right.file));
  // 存量债务队列：缺字段且 hits≥3，按 hits 降序；补完字段自动出队。
  const backfillQueue = entries.map(({ card, scope, stats }) => {
    const missing = card.appliesWhen.length === 0 || card.notWhen.length === 0;
    const hits = hitsOf(stats, card);
    if (!missing || hits < 3) return null;
    return { file: card.file, id: card.id, scope, hits, missing: [card.appliesWhen.length === 0 ? 'applies_when' : null, card.notWhen.length === 0 ? 'not_when' : null].filter(Boolean) };
  }).filter(Boolean).sort((left, right) => right.hits - left.hits || left.file.localeCompare(right.file));
  // 现象树校验：只允许节点+别名；节点不得存 cardIds/cards；节点须命中 ≥1 张卡的 triggers/anchors。
  const tree = loadPhenomena(dir);
  const treeReport = (severity, code, message) => issues.push({ severity, code, file: 'phenomena.json', scope: 'workspace', message });
  for (const error of tree.errors ?? []) treeReport('warn', 'phenomena-invalid', error);
  for (const node of tree.nodes ?? []) {
    if (node.hasCardList) treeReport('error', 'phenomena-card-list', `节点 ${node.id} 含 cardIds/cards；树只存节点+别名`);
    const terms = [node.title, ...(node.aliases ?? [])].map((term) => String(term).toLowerCase()).filter((term) => term.length >= 2);
    const hit = entries.some(({ card }) => [...card.triggerKeys, ...card.anchorKeys].some((key) => terms.some((term) => key.includes(term) || term.includes(key))));
    if (!hit) treeReport('error', 'phenomena-node-nohit', `节点 ${node.id} 未命中任何卡的 triggers/anchors`);
  }
  issues.sort((left, right) => order[left.severity] - order[right.severity]
    || (left.scope === right.scope ? 0 : left.scope === 'workspace' ? -1 : 1)
    || left.file.localeCompare(right.file));
  const hitDays = Number.isFinite(Number(options.hitDays)) && Number(options.hitDays) > 0
    ? Number(options.hitDays)
    : 0;
  let hitRate = null;
  let hitRows = [];
  if (hitDays > 0) {
    const since = now - hitDays * 86400000;
    hitRows = entries.map(({ card, scope, stats }) => {
      const entry = stats.cards?.[card.id] ?? {};
      const hits = Number(entry.hits) || 0;
      const lastHit = typeof entry.last_hit === 'string' ? entry.last_hit : null;
      const lastAt = lastHit ? Date.parse(lastHit) : NaN;
      return {
        file: card.file,
        scope,
        id: card.id,
        hits,
        lastHit,
        within: Number.isFinite(lastAt) && lastAt >= since,
      };
    });
    const total = hitRows.length;
    const cardsWithHits = hitRows.filter((row) => row.within).length;
    hitRate = {
      days: hitDays,
      cards: total,
      cardsWithHits,
      percent: total > 0 ? Math.round((cardsWithHits / total) * 1000) / 10 : 0,
    };
  }
  return {
    dir: resolve(dir),
    globalDir: options.globalDir ? resolve(options.globalDir) : null,
    cards: entries.length,
    scopes: { workspace: workspaceCards.length, global: globalCards.length },
    stats: {
      tracked: Object.keys(workspaceStats.cards).length,
      globalTracked: Object.keys(globalStats.cards).length,
    },
    hitRate,
    hitRows,
    reviewQueue,
    backfillQueue,
    explain: explainRows,
    issues,
    ok: issues.every((issue) => issue.severity !== 'error'),
    // 缺 applies_when/not_when 的结构错误用 exit 2 区分其它结构错误（exit 1）。
    exitCode: issues.some((issue) => issue.severity === 'error')
      ? (issues.some((issue) => issue.severity === 'error' && /(^|-)applies-(when|count)$/.test(issue.code) || issue.code === 'incomplete-applies') ? 2 : 1)
      : 0,
  };
}

function oneLine(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

function timestamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Append one inbox line; duplicate signatures inside the tail are skipped. */
export function appendInbox(dir, entry = {}) {
  const root = resolve(dir);
  if (!existsSync(root)) return { added: false, reason: 'missing-dir' };
  const file = join(root, '_inbox.md');
  const tool = oneLine(entry.tool ?? 'tool') || 'tool';
  const message = oneLine(entry.message ?? '').slice(0, 160);
  if (!message) return { added: false, reason: 'empty-message' };
  const line = `- ${timestamp(entry.time instanceof Date ? entry.time : new Date())} [${tool}] ${message}`;

  let current = '';
  if (existsSync(file)) current = readFileSync(file, 'utf8');
  const tail = current.split(/\r?\n/).slice(-100);
  const duplicated = tail.some((row) => {
    const match = /^-\s+\S+ \S+\s+\[([^\]]+)\]\s+(.*)$/.exec(row);
    return match !== null
      && match[1] === tool
      && match[2].slice(0, 120) === message.slice(0, 120);
  });
  if (duplicated) {
    return { added: false, reason: 'duplicate' };
  }

  mkdirSync(root, { recursive: true });
  const prefix = current.length === 0
    ? ''
    : current.endsWith('\n\n')
      ? ''
      : current.endsWith('\n')
        ? '\n'
        : '\n\n';
  appendFileSync(file, `${prefix}${line}\n`, 'utf8');
  return { added: true, line, file };
}

export function readInbox(dir) {
  const file = join(resolve(dir), '_inbox.md');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((line) => /^-\s+(\d{4}-\d{2}-\d{2} \d{2}:\d{2})\s+\[([^\]]+)\]\s+(.*)$/.exec(line))
    .filter(Boolean)
    .map((match) => ({ time: match[1], tool: match[2], message: match[3] }));
}

/** Turn inbox lines into review drafts. No model call, no promotion. */
export function synthesizeDrafts(dir, options = {}) {
  const root = resolve(dir);
  const outDir = resolve(options.outDir ?? join(root, '_drafts'));
  const entries = readInbox(root);
  if (entries.length === 0) return { created: [], skipped: 0, outDir };

  const unique = [];
  const seen = new Set();
  for (const entry of entries) {
    const key = `${entry.tool}|${entry.message.slice(0, 100)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(entry);
  }

  mkdirSync(outDir, { recursive: true });
  const created = [];
  let skipped = 0;
  unique.slice(0, Number(options.max ?? 20)).forEach((entry, index) => {
    const date = entry.time.slice(0, 10).replaceAll('-', '');
    const name = `draft-${date}-${String(index + 1).padStart(2, '0')}.md`;
    const file = join(outDir, name);
    if (existsSync(file)) {
      skipped += 1;
      return;
    }
    const slug = `${entry.tool}-${entry.message.slice(0, 24)}`.replace(/[^\p{L}\p{N}-]+/gu, '-');
    const content = `---
id: draft-${date}-${index + 1}
title: TODO ${slug}
type: trap
triggers: []
anchors: []
valid_until: null
environment: ""
created: ${entry.time.slice(0, 10)}
last_hit: null
hits: 0
---

# TODO-${slug}

## 触发
- ${entry.message}

## 首选
TODO

## 被挡时
TODO

## 别再来
| 弯路 | 为什么不通 |
| --- | --- |
| TODO | TODO |

## 注意
- 先确认这是不是复发；孤例不要升成正式卡。

证据：_inbox.md ${entry.time}
`;
    writeFileSync(file, content, 'utf8');
    created.push(file);
  });

  return { created, skipped, outDir };
}

export function relativeCardPath(fromDir, cardPath) {
  return relative(resolve(fromDir), resolve(cardPath)).replaceAll('\\', '/');
}
