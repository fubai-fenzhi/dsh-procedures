#!/usr/bin/env node
/**
 * pack — 把技能包目录打成 POSIX zip（Node >= 18，零第三方依赖）。
 *
 * 用法：node pack.mjs <目录> [输出.zip] [--name <arcname>] [--help]
 *   arcname 默认 = 目录名；entry = <arcname>/<相对路径>，分隔符一律 `/`。
 *   输出默认 = 当前目录下 <arcname>.zip。
 *   会跳过 .git / node_modules / .DS_Store / Thumbs.db / __pycache__ / 符号链接 / 输出文件本身。
 *
 * 与平台口径对齐：
 *   - entry 必须是 <name>/SKILL.md（目录缺 SKILL.md 直接报错）；
 *   - UTF-8 文件名（通用位 11），不写数据描述符；deflate 无收益时用 stored；
 *   - 写完回读中央目录自检：entry 数一致且反斜杠 0；>3MB 打 WARN（WorkBuddy 上限）。
 */
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

import { listZipEntriesCentral } from './platform_check.mjs';

const SKIP_NAMES = new Set(['.git', 'node_modules', '.DS_Store', 'Thumbs.db', '__pycache__']);
const MAX_ZIP_BYTES = 3 * 1024 * 1024;

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date(2020, 0, 1);
  const year = Math.max(1980, Math.min(2107, d.getFullYear()));
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const day = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, day };
}

function validateArcname(name) {
  if (!name || name === '.' || name === '..') throw new Error('arcname 不能为空或 . / ..');
  if (/[\\/:*?"<>|\u0000-\u001f]/.test(name)) throw new Error(`arcname 含非法字符：${name}`);
  if (name.trim() !== name) throw new Error(`arcname 首尾不能有空白：${name}`);
  if (name.length > 200) throw new Error('arcname 过长（>200）');
}

function collectFiles(base, current, out, skipAbs, skipped) {
  const names = readdirSync(current).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const name of names) {
    if (SKIP_NAMES.has(name)) continue;
    const full = join(current, name);
    const st = lstatSync(full);
    if (st.isSymbolicLink()) { skipped.push(relative(base, full).split(sep).join('/')); continue; }
    if (st.isDirectory()) {
      collectFiles(base, full, out, skipAbs, skipped);
    } else if (st.isFile()) {
      if (resolve(full) === skipAbs) continue;
      out.push({ abs: full, rel: relative(base, full).split(sep).join('/'), st });
    }
  }
}

function makeRecord(arcname, data, mtime) {
  const { time, day } = dosDateTime(mtime);
  const deflated = deflateRawSync(data, { level: 9 });
  const method = deflated.length < data.length ? 8 : 0;
  const payload = method === 8 ? deflated : data;
  return {
    arcname,
    nameBuf: Buffer.from(arcname, 'utf8'),
    method,
    crc: crc32(data),
    compSize: payload.length,
    uncompSize: data.length,
    payload,
    time,
    day,
  };
}

function buildZip(records) {
  if (records.length > 0xffff) throw new Error('entry 超过 65535 个，需 Zip64（本脚本不支持）');
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const record of records) {
    if (record.uncompSize > 0xffffffff || offset > 0xffffffff) throw new Error('包超过 4GB，需 Zip64（本脚本不支持）');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 文件名
    local.writeUInt16LE(record.method, 8);
    local.writeUInt16LE(record.time, 10);
    local.writeUInt16LE(record.day, 12);
    local.writeUInt32LE(record.crc, 14);
    local.writeUInt32LE(record.compSize, 18);
    local.writeUInt32LE(record.uncompSize, 22);
    local.writeUInt16LE(record.nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, record.nameBuf, record.payload);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x031e, 4); // made by Unix 3.0
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(record.method, 10);
    central.writeUInt16LE(record.time, 12);
    central.writeUInt16LE(record.day, 14);
    central.writeUInt32LE(record.crc, 16);
    central.writeUInt32LE(record.compSize, 20);
    central.writeUInt32LE(record.uncompSize, 24);
    central.writeUInt16LE(record.nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0x81a40000, 38); // 100644
    central.writeUInt32LE(offset, 42);
    centrals.push(central, record.nameBuf);

    offset += 30 + record.nameBuf.length + record.payload.length;
  }
  const centralBuffer = Buffer.concat(centrals);
  if (offset + centralBuffer.length > 0xffffffff) throw new Error('包超过 4GB，需 Zip64（本脚本不支持）');
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(records.length, 8);
  eocd.writeUInt16LE(records.length, 10);
  eocd.writeUInt32LE(centralBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, centralBuffer, eocd]);
}

function readSkillName(dir) {
  const skillPath = join(dir, 'SKILL.md');
  let text;
  try { text = readFileSync(skillPath, 'utf8'); } catch { return null; }
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match) return null;
  const hit = /^name:\s*(.*?)\s*$/m.exec(match[1]);
  return hit ? hit[1].replace(/^['"]|['"]$/g, '') : null;
}

/**
 * 打包目录。返回 { zipPath, bytes, entries, sha256, name, skipped, warnings }。
 * 不调用外部命令；写完回读中央目录自检，失败会抛错。
 */
export function packDirectory(dir, outPath, options = {}) {
  if (!dir) throw new Error('缺少 <目录> 参数');
  const root = resolve(dir);
  let stat;
  try { stat = statSync(root); } catch { throw new Error(`目录不存在：${dir}`); }
  if (!stat.isDirectory()) throw new Error(`不是目录：${dir}`);
  if (!existsSync(join(root, 'SKILL.md')) || !statSync(join(root, 'SKILL.md')).isFile()) {
    throw new Error(`目录缺 SKILL.md：${root}（entry 必须是 <name>/SKILL.md，先补入口文件）`);
  }
  const name = options.name || basename(root);
  validateArcname(name);
  const zipPath = resolve(outPath || join(process.cwd(), `${name}.zip`));
  if (statSync(zipPath, { throwIfNoEntry: false })?.isDirectory?.()) {
    throw new Error(`输出路径是目录，请给 .zip 文件路径：${zipPath}`);
  }
  mkdirSync(dirname(zipPath), { recursive: true });

  const skipped = [];
  const files = [];
  collectFiles(root, root, files, zipPath, skipped);
  if (!files.length) throw new Error(`目录里没有可打包的文件：${root}`);
  files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));

  const records = files.map((file) => {
    if (file.rel.includes('\\')) throw new Error(`相对路径含反斜杠：${file.rel}`);
    return makeRecord(`${name}/${file.rel}`, readFileSync(file.abs), file.st);
  });

  // 自检入口：必须恰好是 <name>/SKILL.md
  if (!records.some((record) => record.arcname === `${name}/SKILL.md`)) {
    throw new Error(`entry 缺 ${name}/SKILL.md（arcname 与目录结构不一致）`);
  }

  const buffer = buildZip(records);
  writeFileSync(zipPath, buffer);

  const warnings = [];
  const skillName = readSkillName(root);
  if (skillName && skillName !== name) {
    warnings.push(`SKILL.md name=${skillName} 与 arcname=${name} 不一致（WorkBuddy 要求目录名=name；可用 --name ${skillName}）`);
  }
  if (skipped.length) warnings.push(`跳过符号链接 ${skipped.length} 个：${skipped.slice(0, 5).join(', ')}`);
  if (buffer.length > MAX_ZIP_BYTES) warnings.push(`zip ${buffer.length}B > 3MB（WorkBuddy 上限）`);

  // 回读中央目录自检：反斜杠 0、entry 数一致、全部在 <name>/ 下
  const readBack = listZipEntriesCentral(zipPath);
  if (readBack.length !== records.length) throw new Error(`自检失败：写 ${records.length} 条、回读 ${readBack.length} 条`);
  const bad = readBack.filter((entry) => entry.includes('\\'));
  if (bad.length) throw new Error(`自检失败：回读 zip 有反斜杠 ${bad.length} 条`);
  const outside = readBack.filter((entry) => !entry.startsWith(`${name}/`));
  if (outside.length) throw new Error(`自检失败：有 entry 不在 ${name}/ 下：${outside.slice(0, 3).join(', ')}`);

  const sha256 = createHash('sha256').update(buffer).digest('hex');
  return { zipPath, bytes: buffer.length, entries: readBack.length, sha256, name, skipped, warnings };
}

const USAGE = `pack — 把目录打成 POSIX zip（Node >= 18，零第三方依赖）

用法:
  node pack.mjs <目录> [输出.zip] [--name <arcname>] [--help]

  entry = <arcname>/<相对路径>，分隔符一律 /；arcname 默认 = 目录名；
  输出默认 = ./<arcname>.zip。目录必须含 SKILL.md。
  跳过 .git / node_modules / .DS_Store / Thumbs.db / __pycache__ / 符号链接 / 输出文件。

打包后请再跑预检（任一 FAIL 别上传）:
  node platform_check.mjs <输出.zip>
`;

function main(argv) {
  const args = argv.slice(2);
  if (!args.length || args.includes('--help') || args.includes('-h')) {
    process.stdout.write(USAGE);
    process.exitCode = args.length ? 0 : 1;
    return;
  }
  let name = null;
  const positional = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--name') {
      name = args[i + 1];
      i += 1;
    } else if (args[i].startsWith('--')) {
      process.stderr.write(`未知参数：${args[i]}\n\n${USAGE}`);
      process.exitCode = 1;
      return;
    } else {
      positional.push(args[i]);
    }
  }
  try {
    const result = packDirectory(positional[0], positional[1], { name });
    process.stdout.write([
      'pack: OK',
      `zip: ${result.zipPath}`,
      `bytes: ${result.bytes}`,
      `entries: ${result.entries}`,
      `arcname: ${result.name}/`,
      `sha256: ${result.sha256}`,
      ...result.warnings.map((warning) => `WARN ${warning}`),
      '',
    ].join('\n'));
  } catch (error) {
    process.stderr.write(`pack: FAIL（${error.message}）\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv);
}
