# 版本记录（VERSIONS.md）

> 约定：版本号与 `package.json` 保持严格一致（由 `node scripts/verify-project.mjs` 自动核验）。

---

## v0.1.0（2026-11-26 · 洁净室规格预注册）
- 建立全新独立仓库并完成赛前规格预注册：`SPEC.md`、`AGENTS.md`、`CLAUDE.md`、`ACCEPTANCE.md`、`ARCHITECTURE_CONTRACT.md`、`QODER_RUNBOOK.md`。
- 明确拍板规则：15 分制默认 **14 平追 2 分、17 封顶**；21 分制 **20 平追 2 分、30 封顶**；架构优先 Qoder Sites 全栈同步，按落地第一要义预留 Local-First 仓储降级接口。
- 落地自动化监理体检脚本 `scripts/verify-project.mjs`（安全扫描 + 版本一致性 + 单测 + 静态相对路径防白屏检查）。
- 等待 Qoder 登录后开启 `v0.2.0` 核心引擎与全量开发。
