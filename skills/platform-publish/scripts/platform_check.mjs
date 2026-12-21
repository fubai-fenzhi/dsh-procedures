#!/usr/bin/env node
/**
 * platform_check — 多平台上架前的只读预检（Node >= 18，零第三方依赖）。
 *
 * 用法：node platform_check.mjs <目录|zip> [--platforms workbuddy,...] [--json] [--help]
 * 退出码：0 = PASS，1 = FAIL / 参数错误。
 *
 * 检查项：
 *   1) zip：读中央目录（不依赖 tar/unzip）查 entry 反斜杠；entry 必须在 <name>/ 下；
 *      本地头可读；≤3MB（WorkBuddy）/ ≤10MB（虾评）。
 *   2) 字段上限：npm name 214 / description 2000（未核，按 2000 保守拦截）；
 *      虾评 description 50–300；TRAE name ≤20 / description ≤200；
 *      WorkBuddy 必填字段仅在包声明了 WorkBuddy 字段（display_name 等）或目标平台含 WorkBuddy 时才强制；
 *      WorkBuddy 字数上限官方未公布，只报 WARN。
 *   3) 内部标识：本机盘符/绝对路径、内部目录名、内部人员名。
 *   4) 敏感词：令牌名、私钥块、明文密钥赋值、Bearer 值、常见令牌前缀。
 *
 * 命中任一 FAIL 即不可上传；WARN 仅提示。
 * 规则正则以 base64 内嵌：避免“检查器扫到自己源码里的规则字样”而自命中。
 */
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { basename, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

export const PLATFORM_LIMITS = {
  npm: { name: 214, description: 2000 },
  workbuddy: {
    zipBytes: 3 * 1024 * 1024,
    name: 64,
    displayName: 80,
    description: 1000,
    required: ['name', 'display_name', 'display_name_en', 'description', 'description_zh', 'description_en', 'version', 'author'],
  },
  xiaping: { descriptionMax: 300, descriptionMin: 50, fileBytes: 10 * 1024 * 1024 },
  trae: { name: 20, description: 200 },
};

const WORKBUDDY_MARKERS = ['display_name', 'display_name_en', 'description_zh', 'description_en'];

function normalizePlatforms(value) {
  const list = Array.isArray(value) ? value : String(value ?? '').split(/[\s,]+/);
  return new Set(list.map((item) => String(item).trim().toLowerCase()).filter(Boolean));
}
const TEXT_EXT = new Set([
  '.md', '.json', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.txt', '.yml', '.yaml',
  '.py', '.sh', '.toml', '.xml', '.html', '.css', '.csv', '.ini', '.cfg',
]);
const SKIP_DIRS = new Set(['node_modules', '.git']);
const MAX_SCAN_BYTES = 300 * 1024;

const b64 = (value) => Buffer.from(value, 'base64').toString('utf8');
const rx = (value) => new RegExp(b64(value));

// 内部标识：盘符/绝对路径、内部目录、内部人员名（规则串 base64 内嵌，防自命中）
const INTERNAL_WORDS = [
  { code: 'E_INTERNAL_PATH', re: rx('KD86XnxbXkEtWmEtel0pW0EtWmEtel06XFx8fi9cLmRzaFxifC9Vc2Vycy98L2hvbWUv') },
  { code: 'E_INTERNAL_DIR', re: rx('XGJjb29yZGluYXRpb25cLw==') },
  {
    code: 'E_INTERNAL_NAME',
    re: rx('KD866Zi/6KGhfOWQrOa+nHzpnZLnpr585YGc5LqRfOingeW+rnzop4Lmvpx85Y+45ZmofOaLvuefpXzmi77pgZd86ZO46KGhfOmYv+egunznoJroiJ986bK45aKofOacm+a9rnzlj7jniYh85Y+46JePfOWPuOWNl3zpmL/nrZZ86Zi/5p6ifOWwj+W8gCk='),
  },
];
// 敏感词：令牌名、私钥、明文密钥赋值、Bearer 值、常见令牌前缀
const SENSITIVE_WORDS = [
  { code: 'E_SENSITIVE_TOKEN', re: rx('XGIoPzpTRVNTREFUQXxiaWxpX2pjdHxOUE1fVE9LRU58R0hfVE9LRU58RFNIX1BVQkxJU0hfSEVMUEVSX1RPS0VOKVxi') },
  { code: 'E_SENSITIVE_PRIVATE_KEY', re: rx('LS0tLS1CRUdJTiBbQS1aIF0rUFJJVkFURSBLRVktLS0tLQ==') },
  { code: 'E_SENSITIVE_ASSIGN', re: rx('KD86cGFzc3dvcmR8cGFzc3dkfHNlY3JldHxhcGlbXy1dP2tleXx0b2tlbnxhY2Nlc3NbXy1dP2tleSlccypbOj1dXHMqWyciXVteJyJdezYsfVsnIl0=') },
  { code: 'E_SENSITIVE_BEARER', re: rx('XGJCZWFyZXJccytbQS1aYS16MC05Ll9+Ky89LV17MTIsfQ==') },
  { code: 'E_SENSITIVE_PREFIX', re: rx('XGIoPzpnaHB8Z2hvfGdodXxnaHN8Z2hyKV9bQS1aYS16MC05XXsyMCx9XGJ8XGJnaXRodWJfcGF0X1tBLVphLXowLTlfXXszMCx9XGJ8XGJucG1fW0EtWmEtejAtOV17MjAsfVxifFxic2stW0EtWmEtejAtOV8tXXsxNix9XGI=') },
];
const WORD_RULES = [...INTERNAL_WORDS, ...SENSITIVE_WORDS];

function readAt(fd, offset, length) {
  const buffer = Buffer.alloc(length);
  const read = readSync(fd, buffer, 0, length, offset);
  return buffer.subarray(0, read);
}

function readUInt64(buffer, offset) {
  const low = buffer.readUInt32LE(offset);
  const high = buffer.readUInt32LE(offset + 4);
  return high * 0x100000000 + low;
}

/**
 * 读 ZIP 中央目录（不依赖 tar/unzip：Windows 的 tar 会把 `\` 归一化成 `/`，假 PASS）。
 * 返回 [{ name, method, crc, compSize, uncompSize, localOffset }]。
 */
export function readZipCentral(zip) {
  const fd = openSync(zip, 'r');
  try {
    const size = statSync(zip).size;
    if (size < 22) throw new Error('ZIP 太小，缺 EOCD（不是合法 zip）');
    const tailLength = Math.min(size, 22 + 65535);
    const tail = readAt(fd, size - tailLength, tailLength);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i -= 1) {
      if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('ZIP 缺 EOCD（不是合法 zip）');
    let count = tail.readUInt16LE(eocd + 10);
    let cdSize = tail.readUInt32LE(eocd + 12);
    let cdOffset = tail.readUInt32LE(eocd + 16);
    if (count === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) {
      let locator = -1;
      for (let i = eocd - 20; i >= 0; i -= 1) {
        if (tail.readUInt32LE(i) === 0x07064b50) { locator = i; break; }
      }
      if (locator < 0) throw new Error('ZIP64 缺 EOCD locator');
      const zip64Offset = readUInt64(tail, locator + 8);
      const zip64 = readAt(fd, zip64Offset, 56);
      if (zip64.length < 56 || zip64.readUInt32LE(0) !== 0x06064b50) throw new Error('ZIP64 EOCD 无效');
      count = readUInt64(zip64, 32);
      cdSize = readUInt64(zip64, 40);
      cdOffset = readUInt64(zip64, 48);
    }
    if (!count) return [];
    const cd = readAt(fd, cdOffset, cdSize || size - cdOffset);
    const entries = [];
    let offset = 0;
    for (let index = 0; index < count; index += 1) {
      if (offset + 46 > cd.length || cd.readUInt32LE(offset) !== 0x02014b50) {
        throw new Error(`中央目录第 ${index + 1} 条无效`);
      }
      const nameLength = cd.readUInt16LE(offset + 28);
      const extraLength = cd.readUInt16LE(offset + 30);
      const commentLength = cd.readUInt16LE(offset + 32);
      const name = cd.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
      const method = cd.readUInt16LE(offset + 10);
      const crc = cd.readUInt32LE(offset + 16);
      const compSize = cd.readUInt32LE(offset + 20);
      const uncompSize = cd.readUInt32LE(offset + 24);
      const localOffset = cd.readUInt32LE(offset + 42);
      entries.push({
        name,
        method,
        crc,
        compSize: compSize === 0xffffffff ? null : compSize,
        uncompSize: uncompSize === 0xffffffff ? null : uncompSize,
        localOffset: localOffset === 0xffffffff ? null : localOffset,
      });
      offset += 46 + nameLength + extraLength + commentLength;
    }
    return entries;
  } finally {
    closeSync(fd);
  }
}

/** 只取 entry 名（保留中央目录原始分隔符字节）。 */
export function listZipEntriesCentral(zip) {
  return readZipCentral(zip).map((entry) => entry.name);
}

function readEntryData(fd, entry) {
  if (entry.localOffset === null || entry.compSize === null) return null;
  const local = readAt(fd, entry.localOffset, 30);
  if (local.length < 30 || local.readUInt32LE(0) !== 0x04034b50) {
    throw new Error(`本地文件头无效：${entry.name}`);
  }
  const nameLength = local.readUInt16LE(26);
  const extraLength = local.readUInt16LE(28);
  const start = entry.localOffset + 30 + nameLength + extraLength;
  const raw = readAt(fd, start, entry.compSize);
  if (raw.length < entry.compSize) throw new Error(`数据截断：${entry.name}`);
  if (entry.method === 0) return raw;
  if (entry.method === 8) {
    return inflateRawSync(raw, { maxOutputLength: MAX_SCAN_BYTES });
  }
  return null; // 其它压缩方法：跳过内容扫描
}

function isTextName(name) {
  const base = name.replace(/\\/g, '/').split('/').pop() || '';
  if (/^(LICENSE|LICENCE|README|CHANGELOG|NOTICE|AUTHORS)(\..*)?$/i.test(base)) return true;
  const ext = extname(base).toLowerCase();
  return ext !== '' && TEXT_EXT.has(ext);
}

function walkTextFiles(root, out = []) {
  for (const name of readdirSync(root)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(root, name);
    const stat = statSync(full);
    if (stat.isDirectory()) walkTextFiles(full, out);
    else if (stat.isFile() && isTextName(name) && stat.size <= MAX_SCAN_BYTES) out.push(full);
  }
  return out;
}

function scanLines(text, label, items) {
  const lines = text.split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    for (const rule of WORD_RULES) {
      if (rule.re.test(line)) {
        items.push({
          code: rule.code,
          level: 'FAIL',
          file: label,
          line: index + 1,
          message: `${label}:${index + 1} ${line.trim().slice(0, 160)}`,
        });
      }
    }
  }
}

function scanLabel(label, items) {
  for (const rule of WORD_RULES) {
    if (rule.re.test(label)) {
      items.push({ code: rule.code, level: 'FAIL', file: label, line: 0, message: `路径名命中：${label}` });
    }
  }
}

function parseSkillFrontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match) return null;
  const out = {};
  for (const line of match[1].split(/\r?\n/)) {
    const hit = /^([A-Za-z_][\w-]*):\s*(.*?)\s*$/.exec(line);
    if (!hit) continue;
    out[hit[1]] = hit[2].replace(/^['"]|['"]$/g, '');
  }
  return out;
}

function isWorkbuddyTargeted(skill, targetPlatforms = new Set()) {
  return Boolean(skill) && (targetPlatforms.has('workbuddy') || WORKBUDDY_MARKERS.some((key) => String(skill[key] ?? '').trim().length > 0));
}

function fieldChecks(pkg, skill, rootName, targetPlatforms = new Set()) {
  const items = [];
  const hasText = (value) => String(value ?? '').trim().length > 0;
  const add = (platform, field, value, { max = 0, min = 0, level = 'FAIL', note = '' } = {}) => {
    const length = String(value ?? '').length;
    if (max && length > max) {
      items.push({
        platform,
        code: level === 'WARN' ? 'W_WORKBUDDY_FIELD_LENGTH' : 'E_FIELD_LENGTH',
        level,
        field,
        length,
        max,
        message: `${platform}.${field} 长度 ${length} > ${max}${note}`,
      });
    }
    if (min && length < min) {
      items.push({
        platform,
        code: 'E_FIELD_LENGTH',
        level,
        field,
        length,
        min,
        message: `${platform}.${field} 长度 ${length} < ${min}${note}`,
      });
    }
  };

  if (pkg) {
    add('npm', 'name', pkg.name, { max: PLATFORM_LIMITS.npm.name });
    add('npm', 'description', pkg.description, {
      max: PLATFORM_LIMITS.npm.description,
      note: '（上限未公布/未核，按 2000 保守拦截）',
    });
  }

  if (skill) {
    const targeted = isWorkbuddyTargeted(skill, targetPlatforms);
    if (targeted) {
      for (const field of PLATFORM_LIMITS.workbuddy.required) {
        if (!hasText(skill[field])) {
          items.push({
            code: 'E_WORKBUDDY_FIELDS',
            level: 'FAIL',
            platform: 'workbuddy',
            message: `WorkBuddy 双语/必填字段缺失：${field}`,
          });
        }
      }
      // WorkBuddy 字数上限官方未公布：只告警；zip 大小仍是 FAIL。
      add('workbuddy', 'name', skill.name, { max: PLATFORM_LIMITS.workbuddy.name, level: 'WARN', note: '（官方未公布，仅告警）' });
      add('workbuddy', 'display_name', skill.display_name, { max: PLATFORM_LIMITS.workbuddy.displayName, level: 'WARN', note: '（官方未公布，仅告警）' });
      add('workbuddy', 'description', skill.description, { max: PLATFORM_LIMITS.workbuddy.description, level: 'WARN', note: '（官方未公布，仅告警）' });
      if (rootName && skill.name && rootName !== skill.name) {
        items.push({
          code: 'E_WORKBUDDY_DIR_NAME',
          level: 'FAIL',
          platform: 'workbuddy',
          message: `目录名 ${rootName} != SKILL name ${skill.name}（WorkBuddy 要求）`,
        });
      }
    } else {
      items.push({
        code: 'SKIP_WORKBUDDY_FIELDS',
        level: 'PASS',
        message: '未声明 WorkBuddy 字段（display_name 等）且未指定 WorkBuddy 为目标平台，跳过 WorkBuddy 必填检查（若上 WorkBuddy 需补齐）',
      });
      if (rootName && skill.name && rootName !== skill.name) {
        items.push({
          code: 'W_DIR_NAME',
          level: 'WARN',
          message: `目录名 ${rootName} != SKILL name ${skill.name}（WorkBuddy 要求，其它平台仅告警）`,
        });
      }
    }

    add('xiaping', 'description', skill.description, {
      max: PLATFORM_LIMITS.xiaping.descriptionMax,
      min: PLATFORM_LIMITS.xiaping.descriptionMin,
    });
    add('trae', 'name', skill.name, { max: PLATFORM_LIMITS.trae.name });
    add('trae', 'description', skill.description, { max: PLATFORM_LIMITS.trae.description });
  }

  return items;
}

function summarize(items) {
  const failed = items.filter((item) => item.level === 'FAIL');
  return {
    result: failed.length ? 'FAIL' : 'PASS',
    items,
    failed,
    counts: {
      pass: items.filter((item) => item.level === 'PASS').length,
      warn: items.filter((item) => item.level === 'WARN').length,
      fail: failed.length,
    },
  };
}

/** 检查一个包目录或 zip。只读，不写任何文件。 */
export function platformCheck(target, options = {}) {
  const targetPlatforms = normalizePlatforms(options.platforms);
  if (!target) throw new Error('缺少 <目录|zip> 参数');
  if (!existsSync(target)) throw new Error(`目录/zip 不存在：${target}`);
  const stat = statSync(target);
  const items = [];
  const isZip = stat.isFile();

  if (isZip) {
    let entries = [];
    try {
      entries = readZipCentral(target);
      items.push({ code: 'ZIP_READ_OK', level: 'PASS', message: `zip 中央目录可读，entries ${entries.length} 条` });
    } catch (error) {
      items.push({ code: 'E_ZIP_READ', level: 'FAIL', message: String(error.message).slice(-300) });
      return summarize(items);
    }
    if (!entries.length) items.push({ code: 'E_ZIP_EMPTY', level: 'FAIL', message: 'zip 内没有任何 entry' });

    const bad = entries.filter((entry) => entry.name.includes('\\'));
    if (bad.length) {
      items.push({
        code: 'E_ZIP_BACKSLASH',
        level: 'FAIL',
        count: bad.length,
        message: `${bad.length} 个 zip entry 含反斜杠（平台会报 warning/入口名不合法）`,
        entries: bad.slice(0, 20).map((entry) => entry.name),
      });
    } else {
      items.push({ code: 'ZIP_SEPARATOR_OK', level: 'PASS', message: `zip entries ${entries.length} 条，反斜杠 0` });
    }

    const unsafe = entries.filter((entry) => entry.name.startsWith('/') || /(^|\/)\.\.(\/|$)/.test(entry.name));
    if (unsafe.length) {
      items.push({ code: 'E_ZIP_UNSAFE_PATH', level: 'FAIL', message: `${unsafe.length} 个 entry 为绝对路径或含 ..`, entries: unsafe.slice(0, 20).map((entry) => entry.name) });
    }

    const fileEntries = entries.filter((entry) => !entry.name.endsWith('/'));
    const tops = new Set();
    let rootOk = fileEntries.length > 0;
    for (const entry of fileEntries) {
      if (entry.name.startsWith('/') || !entry.name.includes('/')) { rootOk = false; continue; }
      tops.add(entry.name.split('/')[0]);
    }
    if (tops.size !== 1) rootOk = false;
    const root = rootOk ? [...tops][0] : null;
    if (!rootOk) {
      items.push({
        code: 'E_ZIP_ROOT',
        level: 'FAIL',
        message: 'zip entry 必须都在 <name>/ 目录下（如 <name>/SKILL.md）',
      });
    } else {
      items.push({ code: 'ZIP_ROOT_OK', level: 'PASS', message: `zip 根目录 = ${root}/` });
    }

    const bytes = stat.size;
    if (bytes > PLATFORM_LIMITS.workbuddy.zipBytes) {
      items.push({ code: 'E_ZIP_SIZE', level: 'FAIL', platform: 'workbuddy', message: `zip ${bytes}B > 3MB（WorkBuddy 上限）` });
    } else {
      items.push({ code: 'ZIP_SIZE_OK', level: 'PASS', platform: 'workbuddy', message: `zip ${bytes}B ≤ 3MB` });
    }
    if (bytes > PLATFORM_LIMITS.xiaping.fileBytes) {
      items.push({ code: 'E_ZIP_SIZE', level: 'FAIL', platform: 'xiaping', message: `zip ${bytes}B > 10MB（虾评上限）` });
    } else {
      items.push({ code: 'ZIP_SIZE_OK', level: 'PASS', platform: 'xiaping', message: `zip ${bytes}B ≤ 10MB` });
    }

    // 逐条读内容：扫描内部词/敏感词 + 取 SKILL.md/package.json
    let skill = null;
    let pkg = null;
    const fd = openSync(target, 'r');
    try {
      for (const entry of fileEntries) {
        scanLabel(entry.name, items);
        if (!isTextName(entry.name) || entry.uncompSize === null || entry.uncompSize > MAX_SCAN_BYTES) continue;
        let data;
        try {
          data = readEntryData(fd, entry);
        } catch (error) {
          items.push({ code: 'E_ZIP_DATA', level: 'FAIL', message: `${entry.name}: ${String(error.message).slice(-160)}` });
          continue;
        }
        if (!data) continue;
        const text = data.toString('utf8');
        scanLines(text, entry.name, items);
        if (root && entry.name === `${root}/SKILL.md`) skill = parseSkillFrontmatter(text);
        if (root && entry.name === `${root}/package.json`) {
          try {
            pkg = JSON.parse(text);
            items.push({ code: 'PACKAGE_JSON_OK', level: 'PASS', message: 'package.json 可解析' });
          } catch (error) {
            items.push({ code: 'E_PACKAGE_JSON', level: 'FAIL', message: String(error.message).slice(0, 200) });
          }
        }
      }
    } finally {
      closeSync(fd);
    }

    const skillEntry = root ? `${root}/SKILL.md` : null;
    if (skillEntry && !entries.some((entry) => entry.name === skillEntry)) {
      items.push({ code: 'E_NO_SKILL_MD', level: 'FAIL', message: `缺入口 ${skillEntry}（entry 必须是 <name>/SKILL.md）` });
    } else if (skill) {
      items.push({ code: 'SKILL_FRONTMATTER_OK', level: 'PASS', message: `SKILL.md name=${skill.name || '(empty)'}` });
    } else if (skillEntry) {
      items.push({ code: 'E_SKILL_FRONTMATTER', level: 'FAIL', message: `${skillEntry} 缺 YAML frontmatter` });
    }
    items.push(...fieldChecks(pkg, skill, root, targetPlatforms));
    return summarize(items);
  }

  // 目录输入
  const pkgPath = join(target, 'package.json');
  let pkg = null;
  if (existsSync(pkgPath)) {
    try {
      pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
      items.push({ code: 'PACKAGE_JSON_OK', level: 'PASS', message: 'package.json 可解析' });
    } catch (error) {
      items.push({ code: 'E_PACKAGE_JSON', level: 'FAIL', message: String(error.message).slice(0, 200) });
    }
  } else {
    items.push({ code: 'SKIP_NPM_FIELDS', level: 'PASS', message: '未发现 package.json，跳过 npm 字段检查' });
  }

  const skillPath = join(target, 'SKILL.md');
  const skill = existsSync(skillPath) ? parseSkillFrontmatter(readFileSync(skillPath, 'utf8')) : null;
  if (!existsSync(skillPath)) {
    items.push({ code: 'E_NO_SKILL_MD', level: 'FAIL', message: '缺入口 SKILL.md（entry 必须是 <name>/SKILL.md）' });
  } else if (!skill) {
    items.push({ code: 'E_SKILL_FRONTMATTER', level: 'FAIL', message: 'SKILL.md 缺 YAML frontmatter' });
  } else {
    items.push({ code: 'SKILL_FRONTMATTER_OK', level: 'PASS', message: `SKILL.md name=${skill.name || '(empty)'}` });
  }

  const rootName = basename(resolve(target));
  items.push(...fieldChecks(pkg, skill, rootName, targetPlatforms));

  for (const file of walkTextFiles(target)) {
    const label = relative(target, file).split('\\').join('/');
    scanLabel(label, items);
    let text;
    try { text = readFileSync(file, 'utf8'); } catch { continue; }
    scanLines(text, label, items);
  }
  return summarize(items);
}

export function platformCheckText(report) {
  const lines = [`platform_check: ${report.result}（PASS ${report.counts.pass} / WARN ${report.counts.warn} / FAIL ${report.counts.fail}）`];
  for (const item of report.items) {
    lines.push(`${item.level} ${item.code}${item.platform ? ` [${item.platform}]` : ''}：${item.message}`);
  }
  return lines.join('\n');
}

const USAGE = `platform_check — 多平台上架前预检（只读，Node >= 18，零第三方依赖）

用法:
  node platform_check.mjs <目录|zip> [--platforms workbuddy,...] [--json]
  node platform_check.mjs --help

检查:
  zip   读中央目录查 entry 反斜杠；entry 必须在 <name>/ 下；≤3MB（WorkBuddy）/≤10MB（虾评）
  字段  npm name≤214 / description≤2000（未核）；虾评 description 50–300；
        TRAE name≤20 / description≤200；WorkBuddy 必填仅当包声明了 display_name 等字段
        或 --platforms 含 workbuddy；WorkBuddy 字数上限官方未公布 → 仅 WARN
  词    内部标识（盘符/绝对路径、内部目录名、内部人员名）与敏感词（令牌名、私钥、
        明文密钥赋值、Bearer 值、令牌前缀）任一命中 → FAIL

退出码: 0=PASS, 1=FAIL。任何 FAIL 都别上传；WARN 仅提示。
提示: zip 也要能被本脚本读中央目录（打包请用 scripts/pack.mjs）。
`;

function main(argv) {
  const args = argv.slice(2);
  if (!args.length || args.includes('--help') || args.includes('-h')) {
    process.stdout.write(USAGE);
    process.exitCode = args.length ? 0 : 1;
    return;
  }
  const wantJson = args.includes('--json');
  let target = '';
  let platforms = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--json') continue;
    if (arg === '--platforms') {
      if (args[i + 1] && !args[i + 1].startsWith('--')) {
        platforms = args[i + 1].split(',');
        i += 1;
      }
      continue;
    }
    if (arg.startsWith('--platforms=')) {
      platforms = arg.slice('--platforms='.length).split(',');
      continue;
    }
    if (!arg.startsWith('--') && !target) target = arg;
  }
  if (!target) {
    process.stderr.write('缺少 <目录|zip> 参数。\n\n' + USAGE);
    process.exitCode = 1;
    return;
  }
  try {
    const report = platformCheck(target, { platforms });
    process.stdout.write((wantJson ? JSON.stringify(report, null, 2) : platformCheckText(report)) + '\n');
    process.exitCode = report.result === 'PASS' ? 0 : 1;
  } catch (error) {
    process.stderr.write(`platform_check: FAIL（${error.message}）\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv);
}
