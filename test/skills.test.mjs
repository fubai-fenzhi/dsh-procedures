import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  PACKAGED_SKILLS,
  SKILLS_ROOT,
  loadPackagedSkill,
  loadPackagedSkills,
  parseFrontmatter,
} from '../lib/skill-defs.mjs';

test('both packaged skills load with frontmatter name/description', () => {
  const skills = loadPackagedSkills();
  assert.deepEqual(skills.map((skill) => skill.name), PACKAGED_SKILLS);
  for (const skill of skills) {
    assert.ok(skill.description.length > 0, skill.name + ' description');
    assert.ok(skill.content.length > 0, skill.name + ' content');
    assert.equal(typeof skill.whenToUse, 'string');
    assert.equal(skill.source, 'custom');
  }
});

test('each packaged skill file exists under the package skills/ directory', () => {
  for (const name of PACKAGED_SKILLS) {
    assert.ok(existsSync(join(SKILLS_ROOT, name, 'SKILL.md')), name + '/SKILL.md');
  }
});

test('frontmatter name matches the skill directory name', () => {
  for (const name of PACKAGED_SKILLS) {
    const raw = readFileSync(join(SKILLS_ROOT, name, 'SKILL.md'), 'utf8');
    assert.equal(parseFrontmatter(raw).fields.name, name);
  }
});

test('a skill without frontmatter or with missing fields throws', () => {
  const root = mkdtempSync(join(tmpdir(), 'procedures-skills-'));
  writeFileSync(join(root, 'broken.md'), 'no frontmatter here', 'utf8');
  mkdirSync(join(root, 'broken'), { recursive: true });
  writeFileSync(join(root, 'broken', 'SKILL.md'), 'no frontmatter here', 'utf8');
  assert.throws(() => loadPackagedSkill('broken', root), /frontmatter/);
  assert.throws(() => loadPackagedSkill('missing', root), /ENOENT|no such file/i);
});
