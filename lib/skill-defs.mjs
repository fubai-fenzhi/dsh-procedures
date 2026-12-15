import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const SKILLS_ROOT = join(HERE, '..', 'skills');

/** Skills shipped inside this package and registered at runtime. */
export const PACKAGED_SKILLS = ['write-procedure-card', 'verify-dsh-procedures', 'platform-publish'];

/** Parse the flat `key: value` YAML frontmatter used by SKILL.md files. */
export function parseFrontmatter(raw) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) return { fields: {}, body: raw.trim(), hasFrontmatter: false };
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (kv) fields[kv[1]] = kv[2].trim();
  }
  return { fields, body: raw.slice(match[0].length).trim(), hasFrontmatter: true };
}

/** Load one packaged skill; throws when the file or required frontmatter is missing. */
export function loadPackagedSkill(name, root = SKILLS_ROOT) {
  const file = join(root, name, 'SKILL.md');
  const { fields, body, hasFrontmatter } = parseFrontmatter(readFileSync(file, 'utf8'));
  if (!hasFrontmatter) throw new Error(`${name}: SKILL.md 缺少 frontmatter`);
  for (const key of ['name', 'description']) {
    if (!fields[key]) throw new Error(`${name}: SKILL.md frontmatter 缺少 ${key}`);
  }
  return {
    name: fields.name,
    description: fields.description,
    whenToUse: fields.whenToUse || fields.description,
    source: 'custom',
    content: body,
  };
}

/** Load every packaged skill in manifest order. */
export function loadPackagedSkills(root = SKILLS_ROOT) {
  return PACKAGED_SKILLS.map((name) => loadPackagedSkill(name, root));
}
