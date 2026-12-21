# Changelog

## 1.11.0

- `platform-publish` 1.0.3: `platform_check` unified the WorkBuddy rule with `dsh-publish-helper` 0.26.0 — WorkBuddy 8 required fields (`name / display_name / display_name_en / description / description_zh / description_en / version / author`) are enforced only when the SKILL declares WorkBuddy fields or target platforms include `workbuddy`; added `--platforms workbuddy`; parity checks with the publish-helper tool now agree on 15 dirs + 15 zips (0 diff).

## 1.10.3

- `platform-publish` 1.0.2: ships bundled scripts `scripts/pack.mjs` (directory → POSIX zip) and `scripts/platform_check.mjs` (central-directory separator check, per-platform field limits, internal/sensitive word scan; PASS/FAIL) plus `test/platform-scripts.test.mjs` (scripts @5263 已嵌); rewrote the `Compress-Archive` note as platform scan warning / invalid entry names, with the 2026-12-13 measured source; added Xiaping file ≤10MB and required fields; readback uses `id` (creationId only WorkBuddy/TRAE); marked npm description 2000 as unverified; marked WorkBuddy/TRAE/npm upload interfaces as pending; added the skill's own MIT LICENSE.

## 1.10.2

- Fix `platform-publish` field table: 虾评 description is 50–300 (no `title`; only `name`); TRAE uses name ≤20 chars / short description ≤200; WorkBuddy lists the 8 required frontmatter fields and marks undocumented character limits as unconfirmed; npm unchanged.

## 1.10.1

- Ships a third bundled skill, `platform-publish`: multi-platform listing SOP (POSIX zip packaging, per-platform field limits, internal/sensitive word scan, creationId receipt, readback criteria), registered at runtime alongside the two existing skills.

## 1.10.0

- Search changes (P-020 A): body matches now score alongside triggers instead of only as a zero-score fallback. Body weight is 1 per hit (capped at 2), below trigger 2 / anchor 3; `strict` still ignores body.

## 1.9.0

- Governance v3 (2026-12-11): cutoff fixed in `coordination/_governance.json` (`legacyCutoff` / `legacyUntil`), CLI `--legacy-cutoff` overrides; `audit --explain` prints each card's mtime-vs-cutoff decision.
- `env-bound` audit check: absolute paths and Windows-only commands are errors on new/modified cards, warnings on legacy.
- Phenomenon tree validation: nodes may not carry `cardIds`/`cards`; each node must hit at least one card's triggers/anchors.
- `backfill-queue`: cards missing `applies_when`/`not_when` and with hits≥3, sorted by hits.
- `procedures review <card>` atomically rewrites `verifiedAt`; `review --queue` lists the review queue.
- Rare fast lane: 3 hits with zero repeated and 100% adoption is marked a fast-lane promotion candidate.

## 1.8.0

- Card governance v2 (2026-12-10): `applies_when` / `not_when` (3–6 entries each) move into frontmatter; `procedures list --json` exposes them so the card page and machine checks read one source.
- `audit` is phased: cards created/modified after `--legacy-cutoff` (default `2026-12-10T00:00:00Z`) and missing these fields are **errors** (exit 2); older cards only warn until 12-31.
- `phenomena.json`: a phenomenon tree of normalized nodes + aliases only; `search` expands aliases into synonyms (no cards duplicated into the tree) and reports the matched `phenomenon`.
- `audit` adds a review queue: cards hit in the last 30 days whose `verifiedAt` is past `expiresAfter`, sorted by hits; cards without recent hits are not nagged.
- `rare` promotion now requires hits≥3 **and** adoption (`no_repeat/(no_repeat+repeated)`) ≥80% **and** `repeated≤1`; bare hits report `promotion-blocked`.

## 1.7.0

- Community pull now stamps provenance into every pulled card's frontmatter: `pulledFrom` (repo@branch/cards/name) and `pulledAt` (YYYY-MM-DD), so shared cards can be judged against the version/environment they were written for.
- `audit` adds a warning-level `needs-review`: when `verifiedAt` is older than `expiresAfter` (default `90d`; supports d/w/m/y), the card is flagged for review — never fails, never deletes the card.
- Card parser exposes `verifiedAt` / `expiresAfter` / `pulledFrom` / `pulledAt`.

## 1.6.9

- Ships two skills inside the package and registers them at runtime: write-procedure-card and erify-dsh-procedures. Package runtime registrations take precedence over same-named skills in ~/.dsh/skills (runtime rank 250 vs user rank 400); missing skills service only warns.

## 1.6.6

- Card library update (workspace cards, no runtime change): three new DSH plugin traps — plugin reload does not invalidate the ESM module cache (restart DSH), tool output with undeclared fields is rejected as invalid output, and a missing `agents` inject leaves `ctx.agents` undefined (actor resolves to unknown).

## 1.6.5

- Panel: the community ticker no longer appends the card date after the title.

## 1.6.4

- Security: the `/dsh-procedures/contribute/open` route now enforces the Connection Host/Origin and browser-authentication checks (`ctx.connection.requestRejection`) and fails closed with 401/403, so local card content is not served to unauthenticated requests.

## 1.6.3

- One-click submit now opens the first card's GitHub issue page automatically (log in, click Create); remaining cards stay as links below, so the flow is a single click.

## 1.6.2

- Docs: add a token-cost section (resident hook ~440 tokens/turn, card bodies load on demand) and link the official DeepSeek pricing page; the npm description now mentions the resident cost. No runtime changes.

## 1.6.1

- One-click submission now skips cards that already have an open `[card]` issue and tells you how many are waiting for review — repeated clicks no longer create duplicate issues.

## 1.6.0

- One-click submission: the panel's **一键提交我的卡牌** button calls a host route (`/dsh-procedures/contribute/open`, separate `dsh-procedures-ui` row) that turns the current workspace's local cards into pre-filled GitHub issue links; no token needed.
- The UI route requires `webServer`; the core hook row is independent, so Electron/file:// profiles keep working.
- The panel also shows the plugin version and npm update check.

## 1.5.3

- Client: clicking **Procedures** (or **刷新**) also checks the npm registry for a newer `dsh-procedures` and shows "有新版 x.y.z → 去 设置 → 插件 → 插件市场 更新"; the check is cached for an hour.
- Version shown in the panel; no host route or `webServer` dependency.

## 1.5.2

- Client: the panel auto-refreshes once per day (24h) instead of every 5 minutes; clicking **Procedures** or **刷新** still forces an immediate refresh.
- Clarify: clicking Procedures refreshes community data only; plugin upgrades stay in Plugin Manager.

## 1.5.1

- Client: clicking the sidebar **Procedures** button (or the panel's 刷新 button) forces a fresh feed fetch, bypassing the hourly cache; the panel also auto-refreshes every 5 minutes.

## 1.5.0

- Client UI: a "Procedures" settings tab and a sidebar button that open a rolling community ticker (latest additions rotate every 3s, hourly cache in localStorage).
- The client reads the public community repo directly (no token, no host route); disabled gracefully when the browser has no network.
- Tests: unchanged host suite still passes.

## 1.4.0

- Community feed: the hook shows a rotating, real "community cards: N, latest …" line (hourly cache); add `procedures community feed` CLI and the `communityFeed` config (default true).
- Community library seeded 9 → 16 cards; three demo submissions were merged through the issue flow and closed.
- Tests for the feed cache and rotation.

## 1.3.3

- `contribute --open`: prints pre-filled GitHub issue links, so contributing no longer needs a token (submit in the browser).
- Hook text points at `contribute --open`; npm and market descriptions mention the community library.
- Docs (both READMEs): tokenless submission path and community entry points.

## 1.3.2

- Description: replace the conservative 50–85% token claim with the measured 83–90% per hit (`bench/tokens.mjs`).
- README (both): update the claim and the benchmark conclusion; no runtime changes.

## 1.3.1

- Add `bench/tokens.mjs`: measures the one-line hint vs the whole card (per hit ~83–90% fewer tokens) and the resident whole-library baseline (68–90% depending on cards loaded).
- README: add measured benchmark numbers and refresh the current version line.
- Workspace card `tool-app-asar-files` promoted to `rarity: rare` after 4 hits.

## 1.3.0

- Community submission policy: `procedures community policy off|ask|auto`, persisted in `~/.dsh/procedures/community.json`.
- `procedures contribute --auto`: validates cards, redacts tokens/emails/absolute paths/private IPs, enforces a daily cap (default 5), and logs submissions to `contribute-log.json`.
- Hook text reflects the auto policy.
- Tests for scrubbing, validation, caps and policy.

## 1.2.1

- Metadata: author/copyright updated to `fubai-fenzhi` (`package.json`, market `index.json`, `LICENSE`).
- Docs: refresh the README install/market notes and repository links; sync repository source with the published package.
- No runtime changes.

## 1.2.0

- Community card library, enabled by default: the hook mentions `community pull` / `contribute`; `community pull` downloads curated cards from the public community repo; `contribute` previews local cards and opens issues only with `--yes`.
- Config: `community` (default true), `communityRepo`, `communitySubmit` (default `ask`). No automatic upload; raw `_inbox.md` errors are never sent.
- Docs: community sections in both READMEs.

## 1.1.0

- `procedures sync init|pull|push|status`: self-hosted cross-machine sync of the global card library and stats through a private GitHub repo (no server).
- Stats merge keeps larger counts and later timestamps.
- Hook text: stop after two consecutive failures; load the related Skill instead of a third blind retry.
- Docs: README sync section and roadmap update.

## 1.0.2

- Docs: use the ghproxy mirror as the market index URL in both READMEs (GitHub raw can be reset on some networks).
- No runtime changes.

## 1.0.1

- Docs: add a self-hosted plugin market index (`index.json`) and an install-from-market section to both READMEs.
- No runtime changes.

## 1.0.0

- Release candidate: publishable package metadata (`private` removed, `engines.dsh`, author/homepage, publishConfig).
- Row id namespaced to `dsh-procedures` to avoid collisions in a shared market.
- **Market-safe default**: `autoInbox` is now `false`; autosaving raw errors is opt-in.
- Portable kit for non-DSH agents (`portable/setup.mjs`, `bin/hint.mjs`).
- English README summary.

## 0.6.0

- Portable local kit: AGENTS snippet, setup script, generic `bin/hint.mjs` adapter.
- `buildHint` moved to `lib/hint.mjs` so non-DSH harnesses can reuse it.

## 0.5.0

- Post-hint effect metric: `repeated` / `no_repeat` within a 5-result / 120 s window.
- `audit` reports `repeat-after-hint`; `list` shows rep/clear.

## 0.4.0

- Global hit stats aggregated in `~/.dsh/procedures/global-stats.json`.
- `audit --global-dir` reviews global cards and reports `stale-global`.
- Global-only workspaces attach even without a local `procedures/`.

## 0.3.1

- Fix: global-only workspaces (no local `procedures/`) now attach.
- `globalPenalty` (default 1) for merged local/global ranking.

## 0.3.0

- Search cache (mtime/size signature + 750 ms TTL); 2000-card warm ~6 ms.
- `_stats.json` hit counts, rarity (`rare` ≤3 KB), global card library.
- LICENSE, .gitignore, package metadata.

## 0.2.0

- Spell cards (`type: spell`, `actionable_code` / fenced block); suggest-only, never auto-execute.
- LLM-assisted `synthesize --llm` (draft-only, `_drafts/`).
- `requires` / `excludes` matching, strict auto-hints, 800-char error cap.

## 0.1.0

- Initial DSH bundle: conditional hook, failure hints, auto inbox, card engine, CLI, audit.
