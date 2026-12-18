---
name: platform-publish
description: 多平台上架 SOP：POSIX zip、字段硬限、内部标识与敏感词扫描、回执与回读。Use when 上架或复核上传。
category: 发布
subcategory: 平台上架
version: 1.0.2
禁用边界: 不代登录/代注册/代签承诺；不填或外传令牌；不改平台账号权限
---

# platform-publish（多平台上架）

## 1. 打包（POSIX zip）
- 打包：`node scripts/pack.mjs <技能目录> [输出.zip] [--name <name>]`（POSIX，entry=`<name>/…`，目录须含 SKILL.md）。
- 或用 Python `zipfile`：`arcname="<name>/<子路径>/<文件>"`（正斜杠）。
- 别用 Windows `Compress-Archive` 的某些写法：entry 写 `\`，平台扫描报 warning、入口名不合法/解析不到（实测：2026-12-13 虾评 1.0.1 两包 `security_status=warning`）。
- entry=`<name>/SKILL.md`；zip ≤3MB（WorkBuddy）、≤10MB（虾评）。
- 查反斜杠：读 ZIP 中央目录（别用 `tar -tf`，Windows 归一化假 PASS）。

## 2. 字段口径（已核硬限）
- npm：name 214 / description 2000（未核）；无 title；repository、homepage 必填。
- 虾评：description **50–300 字**；只有 name、无 title；必填 name / description / trigger / category / tags / version / file；file ≤10MB（.zip）。
- TRAE：名称 **≤20 字符**、一句话描述 **≤200 字**；无 title。
- WorkBuddy：zip ≤3MB；必填 name / display_name(_en) / description(_zh/_en) / version / author；目录名=name；字符上限未公布。
- 按平台口径数字符，改完重打。
- 接口：虾评 `POST /api/skills`、更新 `POST /api/upload`；**WorkBuddy / TRAE / npm 接口待补**。

## 3. 上传前扫描（任一命中即停）
`node scripts/platform_check.mjs <目录|zip>`（或 `platform_check` 工具）须 PASS：
- zip entry 反斜杠 0；
- 已核字段不超限（未公布看平台回显）；
- 内部标识 0：本机盘符/绝对路径、内部目录名、内部人员名；
- 敏感词 0：令牌名、私钥、明文密钥、Bearer 值。
命中就改包重打，别指望平台兜底。

## 4. 上传与回执
- 平台管家（账号持有者）上传；作者只交包 + 证据。
- 更新=同名新版本；新建=新 name；先查同名，别重复建。
- 回执：**id（虾评）/ creationId（WorkBuddy/TRAE）/ 链接 / 平台版本 / zip sha256**；pending 写 pending。
- 虾评更新 `POST /api/upload`（file + skill_id + changelog）；平台常忽略包内 version、按自身 patch+1；承诺字段须主人同意，agent 不代签。

## 5. 回读判据（四验）
- 详情读回 id / creationId / current_version / security_status；
- version == current_version；security_status=safe_checked；
- 可搜到、链接能开、zip sha256 与本地一致；
- 任一不符=待上架，不报已上架。

## 别再来
| 弯路 | 为什么不通 |
| --- | --- |
| `tar -tf` 查分隔符 | Windows 归一化，坏包 PASS |
| 不记 id / creationId | 无法回执/回读 |
| 本机路径/人员名进公开包 | platform_check 命中 |
