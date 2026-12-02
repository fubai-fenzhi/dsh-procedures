---
name: write-procedure-card
description: 按规范写一张 dsh-procedures 经验卡（trap / spell），含 YAML frontmatter、锚点与触发、六段正文、体积与失效纪律，并跑 audit 校验。
whenToUse: 踩到新坑要沉淀成卡，或要把 _inbox.md 里的行升级成正式卡时。
---

# 写一张规范的经验卡

## 步骤
1. 判断够不够格：复发过或代价大的坑才成卡；孤例留在 _inbox.md。
2. 文件名 = 分类-现象（抓取- / 文件- / 脚本- / 工具- / 环境-）。
3. 写 YAML frontmatter：
   - 必有：id（kebab-case）、title、type（trap|spell）、triggers、anchors
   - 可选：requires、excludes、valid_until、environment、created、rarity
4. 写正文段落：触发 / 首选 / 被挡时 / 别再来 / 注意 / 证据；spell 再加「可执行」「验证」。
5. 锚点只写任务/报错里会“原样出现”的英文或符号，3–8 个；中文描述放 triggers。
6. 正文 ≤ 2 KB（rare ≤ 3 KB）；删叙述、留命令/报错原文/判据。
7. 跑 audit 确认无 error。

## 验证
node "E:\Documents\deepseek-harness\default-workspace\dsh-procedures\bin\procedures.mjs" audit --dir procedures
→ issues 里没有 error。

## 注意
- 多步 SOP（怎么做）不要写进卡，做成 DSH Skill 放 ~/.dsh/skills/，卡里「首选」写「去加载 xxx skill」。
- 锚点太宽用 excludes 压误报（例：桌面卡 excludes: [out of range]）。
- valid_until 到期要复核/退役。