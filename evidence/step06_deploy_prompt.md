# Stage 6 · CourtFlow v1.0.1 部署到当前账号的新 Qoder Sites 站点

背景：原站点 `courtflow-uzm5nb9qlrf.qoder.zone` 归另一个队员账号所有，该账号额度已用完。项目负责人已明确要求：**用当前登录的账号新建一个站点发布 v1.0.1，网址会变，接受。** 原站点不动（当前账号也无权操作它）。

## 要做的事（按顺序，用 Qoder Sites 技能完成，每步记录输入输出到 `evidence/step06_*.json`，不写任何凭据）
1. 先跑 `npm run check`，必须全绿；不绿就停下汇报，不部署。
2. 新建站点：`prepare_site`，`createNewSite: true`（这是用户的明确要求），`displayName: "羽球局主 CourtFlow"`，`slug: "courtflow"`，`webDirectory: "dist"`。参照 `evidence/step01_prepare_input.json` 的写法（其中的 ID 属于旧账号，不要复用）。
3. 开通后端：`ensure_backend`，`capabilities: ["database", "functions"]`，`databaseAccessModel: "function_backend"`（参照 `evidence/step01_ensure_backend_input.json`）。
4. 建表：先 `get_database_schema` 取 `schemaRef`，再 `create_database_migration`，SQL 用仓库里的 `db/migrations/001_init.sql` 原文，`displayName: "Initialize CourtFlow rooms, secrets and matches"`；然后 `apply_database_migration`，`confirm: true`（参照 `evidence/step02_migration_input.json`、`step02_apply_migration_input.json`）。完成后再读一次结构，确认 `rooms`、`room_secrets`、`matches` 三张表都在，且没有匿名公开读写策略。
5. 带后端准备：`prepare_site`（新 actionId），`projectId` 用第 2 步得到的新项目，`spa: true`，`functionDirectory: "functions"`，`databaseAccess: "read_write"`，`schemaRef` 用第 4 步之后最新的（参照 `evidence/step02_prepare_input.json`）。等 `descriptorStatus` 就绪。
6. 发布：`publish_site`，再用 `get_publish_status` 确认已发布并拿到新网址。
7. 设为公开：先 `get_site_access` 取 `accessRef`，再 `update_access_policy`，`mode: "public"`，`confirmPublic: true`（这是参赛规则的要求，用户已同意）。
8. 核实：访问 `<新网址>/functions/v1/app/health`，应返回 `ok: true`、`version: "1.0.1"`、`dbReady: true`；访问首页应为 200。
9. 写 `evidence/step06_deploy_result.json`：新网址、siteId、projectId、各步 actionId 和 operationId、health 原文、首页状态码、完成时间。仓库根目录的 `.羽球局主 CourtFlow.qoder.site` 会切到新项目，属正常现象。
10. 提交一次 commit：`chore: v1.0.1 部署到新 Qoder Sites 站点`，只含 `evidence/` 下 `step05*`、`step05b*`、`step06*` 文件（修复指令、运行日志、部署记录）和站点描述文件的变化。

## 不许做的事
- 不改 `src/`、`functions/`、`tests/` 等业务代码和测试；不改 `SPEC.md`、`验收记录.md`。
- 不删除、不释放任何站点、项目、后端或数据（不调用 `delete_project`、`release_backend`、`delete_*`）。
- 不往数据库写业务数据，不做压力测试。
- 不 `git push`。

完成后用中文汇报：新网址、每一步结果、遇到的问题。
