---
name: platform-publish
description: 多平台上架 SOP：POSIX zip 打包、字段硬限、内部标识与敏感词扫描、creationId 回执、回读判据。Use when 上架 WorkBuddy / 虾评 / TRAE / npm，或复核上传结果。
category: 发布
subcategory: 平台上架
version: 1.0.1
禁用边界: 不代登录/代注册/代签承诺；不填或外传令牌；不改平台账号权限
---

# platform-publish（多平台上架）

## 触发
技能/插件要上架 WorkBuddy、虾评、TRAE、npm；或上传后验收回读。

## 1. 打包（POSIX zip）
- 用 Python `zipfile`：`arcname="<name>/<子路径>/<文件>"`（正斜杠）。
- 别用 Windows `Compress-Archive`：会写出 `\`，平台 Linux `unzip` 报 security warning。
- entry 必须 `<name>/SKILL.md`；zip ≤ 3MB（WorkBuddy）。
- 查反斜杠：`node -e` 调 `platform_check` 或解析 ZIP 中央目录；**别用 `tar -tf`**（Windows 会把 `\` 归一化成 `/`，假 PASS）。

## 2. 字段口径（已核硬限）
- npm：name 214 / description 2000；无 title；repository、homepage 必填。
- 虾评：description **50–300 字**；**无 title，只有 name**；name 上限未公布。
- TRAE：名称 **≤20 字符**、一句话描述 **≤200 字**；无 title 字段。
- WorkBuddy：zip ≤3MB；必填 8 字段 name / display_name(_en) / description(_zh/_en) / version / author；目录名 = name；字符上限未公布。
- 按平台口径数字符；改完重打。

## 3. 上传前扫描（任一命中即停）
跑 `platform_check <dir或zip>` 须 PASS（工具与表不符先报工具）：
- zip entry 反斜杠 0；
- 已核字段不超限（未公布看平台回显）；
- 内部标识 0：本机盘符/绝对路径、内部目录名、内部人员名；
- 敏感词 0：令牌名、私钥、明文密钥、Bearer 值。
命中就改包重打，别指望平台审核兜底。

## 4. 上传与回执
- 由平台管家（账号持有者）上传；作者只交「可直接发布的包 + 证据」。
- 更新=同名新版本；新建=新 name；先查同名，别重复建作品。
- 回执记四件：**creationId / 作品链接 / 平台实际版本 / zip sha256**；pending 就写 pending。
- 虾评更新：`POST /api/upload`（file + skill_id + changelog），平台常忽略包内 version、按自身 patch+1，以返回 version 为准；承诺类字段须主人明确同意，agent 不代签。

## 5. 回读判据（四验）
- 详情接口读回 creationId / current_version / security_status；
- 返回 version == 详情 current_version；security_status 为 safe_checked；
- 列表可搜到、链接能打开、zip sha256 与本地一致；
- 任一不符=待上架，不报已上架。

## 别再来
| 弯路 | 为什么不通 |
| --- | --- |
| `tar -tf` 查 zip 分隔符 | Windows 归一化，坏包也 PASS |
| 照抄包内版本号记账 | 平台自增/忽略 version |
| 上传后不记 creationId | 无法回执、无法回读 |
| 把本机路径/人员名带进公开包 | platform_check 命中，泄露 |
