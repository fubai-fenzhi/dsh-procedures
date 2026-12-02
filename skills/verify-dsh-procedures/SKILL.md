---
name: verify-dsh-procedures
description: 在任意对话里检查 dsh-procedures 经验卡插件是否完好可用（钩子、失败提示、inbox、CLI），并给出不生效时的排查顺序。
whenToUse: 用户问“这个功能在别的对话里还正常吗 / 怎么自检 procedures 插件”时。
---

# 检查 dsh-procedures 插件是否完好可用

## 前提
- 同一个 profile（默认 desktop）
- 当前工作区有 procedures/ 目录（或配置了 globalDir）

## 步骤
1. 先 pwd，确认工作区里有 procedures/。
2. 触发一条含已知锚点的失败：用 read 读一个路径里含 app.asar 或 chat.deepseek.com 的不存在文件。
3. 看是否出现以 [procedures] 开头的提示；出现 → 钩子挂载、检索、注入都正常。
4. 触发一条不含任何锚点的失败，再读 procedures/_inbox.md 最后几行，确认新增一行（仅 autoInbox 开启时）。
5. 跑 CLI：
   node "E:\Documents\deepseek-harness\default-workspace\dsh-procedures\bin\procedures.mjs" audit --dir procedures
   预期 issues: 0。
6. 清掉测试产生的 _inbox.md 行和 _stats.json。

## 验证
第 3 步出现 [procedures] 提示；第 5 步 audit 0 issue。

## 注意
- 第 3 步没提示，按顺序查：① 工作区有没有 procedures/；② 插件是否 enabled；③ 禁用/启用或新会话重载；④ dsh-procedures 目录（junction）是否被删。
- CLI 能命中但提示不弹 = attach 问题，重载插件或新会话。