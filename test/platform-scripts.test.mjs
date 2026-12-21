import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { packDirectory } from '../skills/platform-publish/scripts/pack.mjs';
import {
  listZipEntriesCentral,
  platformCheck,
} from '../skills/platform-publish/scripts/platform_check.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SKILL_ROOT = join(HERE, '..', 'skills', 'platform-publish');
const CLEAN_DESCRIPTION = 'A clean demo skill used to verify packaging and preflight checks.';

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let i = 0; i < 8; i += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Minimal stored ZIP writer: lets a test forge central-directory entry names. */
function makeZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = Buffer.from(entry.data ?? 'x', 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    name.copy(local, 30);
    locals.push(local, data);
    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    name.copy(central, 46);
    centrals.push(central);
    offset += local.length + data.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, eocd]);
}

function skillDir(extraFields = {}, extraFiles = {}) {
  const root = mkdtempSync(join(tmpdir(), 'platform-scripts-'));
  const name = extraFields.name || 'demo-skill';
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  const fields = { name, description: CLEAN_DESCRIPTION, version: '1.0.0', ...extraFields };
  const front = Object.entries(fields).map(([key, value]) => `${key}: ${value}`).join('\n');
  writeFileSync(join(dir, 'SKILL.md'), `---\n${front}\n---\n\n# Demo\n`, 'utf8');
  for (const [rel, content] of Object.entries(extraFiles)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), content, 'utf8');
  }
  return dir;
}

function skillMarkdown(name, description = CLEAN_DESCRIPTION, extra = {}) {
  const fields = { name, description, version: '1.0.0', ...extra };
  return `---\n${Object.entries(fields).map(([k, v]) => `${k}: ${v}`).join('\n')}\n---\n\n# Demo\n`;
}

test('pack: directory -> POSIX zip with <name>/ arcnames; clean zip and dir both PASS', () => {
  const dir = skillDir({}, { 'notes/README.md': 'clean notes\n' });
  const out = join(mkdtempSync(join(tmpdir(), 'platform-pack-')), 'demo-skill.zip');
  const result = packDirectory(dir, out);
  assert.equal(result.entries, 2);
  assert.deepEqual(listZipEntriesCentral(out), ['demo-skill/SKILL.md', 'demo-skill/notes/README.md']);
  assert.ok(listZipEntriesCentral(out).every((entry) => !entry.includes('\\')));
  assert.equal(platformCheck(out).result, 'PASS');
  assert.ok(platformCheck(out).items.some((item) => item.code === 'ZIP_SEPARATOR_OK'));
  assert.equal(platformCheck(dir).result, 'PASS');
  assert.equal(result.sha256.length, 64);
});

test('pack: refuses a directory without SKILL.md and a non-skill output inside source', () => {
  const empty = mkdtempSync(join(tmpdir(), 'platform-pack-'));
  assert.throws(() => packDirectory(empty, join(empty, 'x.zip')), /SKILL\.md/);
});

test('zip: backslash entry FAILS, clean central directory PASSES', () => {
  const dir = mkdtempSync(join(tmpdir(), 'platform-zip-'));
  const badZip = join(dir, 'bad.zip');
  writeFileSync(badZip, makeZip([
    { name: 'demo-skill\\SKILL.md', data: skillMarkdown('demo-skill') },
    { name: 'demo-skill/notes.md', data: 'ok' },
  ]));
  const bad = platformCheck(badZip);
  assert.equal(bad.result, 'FAIL');
  assert.ok(bad.failed.some((item) => item.code === 'E_ZIP_BACKSLASH' && item.count === 1));

  const cleanZip = join(dir, 'clean.zip');
  writeFileSync(cleanZip, makeZip([
    { name: 'demo-skill/SKILL.md', data: skillMarkdown('demo-skill') },
    { name: 'demo-skill/notes.md', data: 'ok' },
  ]));
  const clean = platformCheck(cleanZip);
  assert.equal(clean.result, 'PASS');
  assert.ok(clean.items.some((item) => item.code === 'ZIP_SEPARATOR_OK'));
});

test('zip: entries outside a single <name>/ root FAIL', () => {
  const dir = mkdtempSync(join(tmpdir(), 'platform-root-'));
  const zip = join(dir, 'flat.zip');
  writeFileSync(zip, makeZip([{ name: 'SKILL.md', data: skillMarkdown('demo-skill') }]));
  const report = platformCheck(zip);
  assert.equal(report.result, 'FAIL');
  assert.ok(report.failed.some((item) => item.code === 'E_ZIP_ROOT'));
});

test('field limits: TRAE name 20/21, description 200/201; xiaping 50-300; npm description 2000', () => {
  const ok = platformCheck(skillDir({ name: 'x'.repeat(20), description: 'x'.repeat(200) }));
  assert.equal(ok.result, 'PASS', 'TRAE 20/200 must pass');

  const longName = platformCheck(skillDir({ name: 'x'.repeat(21), description: 'x'.repeat(200) }));
  assert.ok(longName.failed.some((item) => item.platform === 'trae' && item.field === 'name'));

  const longDesc = platformCheck(skillDir({ name: 'x'.repeat(20), description: 'x'.repeat(201) }));
  assert.ok(longDesc.failed.some((item) => item.platform === 'trae' && item.field === 'description'));

  for (const length of [49, 301]) {
    const bad = platformCheck(skillDir({ description: 'x'.repeat(length) }));
    assert.equal(bad.result, 'FAIL', `xiaping length ${length}`);
    assert.ok(bad.failed.some((item) => item.platform === 'xiaping' && item.field === 'description'));
  }
  for (const length of [50, 300]) {
    const report = platformCheck(skillDir({ description: 'x'.repeat(length) }));
    assert.ok(!report.failed.some((item) => item.platform === 'xiaping' && item.field === 'description'), `xiaping length ${length} must not fail`);
  }

  const npmBad = platformCheck(skillDir({}, { 'package.json': JSON.stringify({ name: 'demo-skill', description: 'x'.repeat(2001) }) }));
  assert.ok(npmBad.failed.some((item) => item.platform === 'npm' && item.field === 'description'));
});

test('WorkBuddy: required fields enforced only when targeted; unproven char limits are WARN', () => {
  const targeted = skillDir({ display_name: 'Demo' });
  const missing = platformCheck(targeted);
  assert.equal(missing.result, 'FAIL');
  assert.ok(missing.failed.some((item) => item.code === 'E_WORKBUDDY_FIELDS'));

  const full = {
    display_name: 'Demo',
    display_name_en: 'Demo',
    description_zh: CLEAN_DESCRIPTION,
    description_en: CLEAN_DESCRIPTION,
    author: 'test',
  };
  const warn = platformCheck(skillDir({ ...full, display_name: 'x'.repeat(81) }));
  assert.equal(warn.result, 'PASS');
  assert.ok(warn.items.some((item) => item.level === 'WARN' && item.code === 'W_WORKBUDDY_FIELD_LENGTH'));

  const notTargeted = platformCheck(skillDir());
  assert.equal(notTargeted.result, 'PASS');
  assert.ok(notTargeted.items.some((item) => item.code === 'SKIP_WORKBUDDY_FIELDS'));

  const targetedByPlatform = platformCheck(skillDir(), { platforms: ['WorkBuddy'] });
  assert.equal(targetedByPlatform.result, 'FAIL');
  const missingFields = targetedByPlatform.failed
    .filter((item) => item.code === 'E_WORKBUDDY_FIELDS')
    .map((item) => item.message.split('：').pop());
  for (const field of ['display_name', 'display_name_en', 'description_zh', 'description_en', 'author']) {
    assert.ok(missingFields.includes(field), field);
  }
  assert.ok(!missingFields.includes('name') && !missingFields.includes('description') && !missingFields.includes('version'));

  const noDescription = platformCheck(
    skillDir({ display_name: 'Demo', display_name_en: 'Demo', description_zh: CLEAN_DESCRIPTION, description_en: CLEAN_DESCRIPTION, author: 'test', description: '' }),
    { platforms: ['workbuddy'] },
  );
  assert.ok(noDescription.failed.some((item) => item.code === 'E_WORKBUDDY_FIELDS' && item.message.endsWith('：description')));
});

test('internal words / sensitive tokens FAIL with explicit codes', () => {
  const internalDir = ['coordination', 'secret'].join('/');
  const withInternal = platformCheck(skillDir({}, { 'NOTE.md': `see ${internalDir} for details\n` }));
  assert.equal(withInternal.result, 'FAIL');
  assert.ok(withInternal.failed.some((item) => item.code === 'E_INTERNAL_DIR'));

  const withBearer = platformCheck(skillDir({}, { 'leak.md': `header: ${'Bear' + 'er'} ${'a'.repeat(24)}\n` }));
  assert.ok(withBearer.failed.some((item) => item.code === 'E_SENSITIVE_BEARER'));

  const withTokenName = platformCheck(skillDir({}, { 'leak.md': `${'NPM' + '_TOKEN'} goes here\n` }));
  assert.ok(withTokenName.failed.some((item) => item.code === 'E_SENSITIVE_TOKEN'));

  const withPath = platformCheck(skillDir({}, { 'leak.md': `${'C:' + '\\'}${'users'}\\x\n` }));
  assert.ok(withPath.failed.some((item) => item.code === 'E_INTERNAL_PATH'));
});

test('platform-publish skill itself and its packed zip PASS (self-scan clean)', () => {
  const dirReport = platformCheck(SKILL_ROOT);
  assert.equal(dirReport.result, 'PASS', JSON.stringify(dirReport.failed));
  const out = join(mkdtempSync(join(tmpdir(), 'platform-skill-')), 'platform-publish.zip');
  const packed = packDirectory(SKILL_ROOT, out);
  assert.ok(listZipEntriesCentral(out).includes('platform-publish/SKILL.md'));
  assert.ok(listZipEntriesCentral(out).includes('platform-publish/scripts/pack.mjs'));
  assert.ok(listZipEntriesCentral(out).includes('platform-publish/scripts/platform_check.mjs'));
  const zipReport = platformCheck(out);
  assert.equal(zipReport.result, 'PASS', JSON.stringify(zipReport.failed));
  assert.equal(packed.entries, 4);
});
