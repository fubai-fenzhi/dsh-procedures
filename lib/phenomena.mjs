/**
 * 现象树（卡库治理 v2，2026-12-10）。
 *
 * 文件：`procedures/phenomena.json`（兼容 `_phenomena.json`）
 * 结构：{ version:1, nodes:[{ id, title, aliases:[...] }] }
 * 约束：节点=归一化现象；别名挂节点下；树只存节点+别名（不存卡），检索时把别名展开成同义词。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const PHENOMENA_FILE = 'phenomena.json';

export function phenomenaPath(dir) {
  const root = resolve(dir);
  for (const name of [PHENOMENA_FILE, '_phenomena.json']) {
    const file = join(root, name);
    if (existsSync(file)) return file;
  }
  return null;
}

function normalizeAliases(value) {
  const list = Array.isArray(value) ? value : String(value ?? '').split(/[,，、]/);
  return [...new Set(list.map((item) => String(item ?? '').trim()).filter(Boolean))];
}

/** Parse a tree payload and validate ids/aliases. Returns { version, nodes, errors }. */
export function parsePhenomena(text) {
  const errors = [];
  let data;
  try {
    data = JSON.parse(String(text ?? ''));
  } catch (error) {
    return { version: 1, nodes: [], errors: ['JSON 解析失败：' + error.message] };
  }
  const rawNodes = Array.isArray(data?.nodes) ? data.nodes : Array.isArray(data) ? data : [];
  if (!rawNodes.length) errors.push('nodes 为空');
  const ids = new Set();
  const aliasOwner = new Map();
  const nodes = [];
  for (const raw of rawNodes) {
    if (!raw || typeof raw !== 'object') { errors.push('节点不是对象'); continue; }
    const id = String(raw.id ?? '').trim();
    const title = String(raw.title ?? raw.name ?? '').trim();
    const aliases = normalizeAliases(raw.aliases);
    if (!id) { errors.push('节点缺 id'); continue; }
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) errors.push(`节点 id 不是 kebab-case：${id}`);
    if (ids.has(id)) errors.push(`节点 id 重复：${id}`);
    ids.add(id);
    if (!title) errors.push(`节点 ${id} 缺 title`);
    if (!aliases.length) errors.push(`节点 ${id} 至少 1 个别名`);
    for (const alias of aliases) {
      const key = alias.toLowerCase();
      if (aliasOwner.has(key) && aliasOwner.get(key) !== id) errors.push(`别名「${alias}」同时挂在 ${aliasOwner.get(key)} 和 ${id}`);
      aliasOwner.set(key, id);
    }
    nodes.push({ id, title: title || id, aliases, hasCardList: Boolean(raw.cardIds || raw.cards) });
  }
  return { version: Number(data?.version) || 1, nodes, errors };
}

export function loadPhenomena(dir) {
  const file = phenomenaPath(dir);
  if (!file) return { ...parsePhenomena('{"nodes":[]}'), file: null };
  try {
    return { ...parsePhenomena(readFileSync(file, 'utf8')), file };
  } catch (error) {
    return { version: 1, nodes: [], errors: ['读取失败：' + error.message], file };
  }
}

/**
 * 把一次检索词展开成「节点标题 + 全部别名」。
 * 命中规则：检索词包含某节点标题/别名（或反之）；取命中别名最多的节点。
 */
export function expandQuery(query, tree = { nodes: [] }) {
  const raw = String(query ?? '').trim();
  const lower = raw.toLowerCase();
  if (!raw) return { query: raw, node: null, terms: [] };
  let best = null;
  let bestHits = 0;
  for (const node of tree.nodes ?? []) {
    const candidates = [node.title, ...(node.aliases ?? [])].filter((item) => String(item ?? '').trim().length >= 2);
    const hits = candidates.filter((term) => {
      const needle = String(term).toLowerCase();
      return lower.includes(needle) || (needle.length >= 4 && needle.includes(lower));
    });
    if (hits.length > bestHits) {
      bestHits = hits.length;
      best = { node, hits };
    }
  }
  if (!best) return { query: raw, node: null, terms: [] };
  return {
    query: raw,
    node: best.node,
    terms: [...new Set([best.node.title, ...(best.node.aliases ?? [])].filter((item) => String(item ?? '').trim()))],
  };
}
