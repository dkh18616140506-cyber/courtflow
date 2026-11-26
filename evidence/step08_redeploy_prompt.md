# Stage 8 · CourtFlow v1.0.2 重新发布到同一站点

站点已在当前账号下建好并公开：`https://courtflow-c9b2fz63e3p.qoder.zone`（`siteId` `01a21837-7a55-7999-b1ca-0ac92ee119c0`，`projectId` `01a21837-7a54-7a56-818a-188bb5c2ded5`，详见 `evidence/step06_deploy_result.json`）。这次只把 v1.0.2 重新发布到这个站点，网址不变。数据库结构没有变化，不需要迁移。

## 按顺序做（每步输入输出存为 `evidence/step08_*.json`，不写任何凭据）
1. `npm run check` 必须全绿，健康检查版本号应为 `1.0.2`；不绿就停下汇报。
2. `get_database_schema`（`siteId` 同上）取最新 `schemaRef`，确认 `rooms`、`room_secrets`、`matches` 三张表都在。
3. `prepare_site`：新 `actionId`，`projectRoot` 为本仓库，`webDirectory: "dist"`，`projectId` 同上，`spa: true`，`functionDirectory: "functions"`，`databaseAccess: "read_write"`，`schemaRef` 用第 2 步的。**不要传 `createNewSite`。** 等 `descriptorStatus` 就绪。
4. `publish_site`，再用 `get_publish_status` 确认已发布。
5. `get_site_access` 确认访问模式仍是 `public`；如果不是，再用 `update_access_policy` 设回 `public`（`confirmPublic: true`，用户已同意）。
6. 核实：`<网址>/functions/v1/app/health` 返回 `ok: true`、`version: "1.0.2"`、`dbReady: true`；首页 200。平台偶尔临时返回 `sites_unavailable`，按原 actionId 和原输入重试即可。
7. 写 `evidence/step08_redeploy_result.json`（网址、各步 actionId 和 operationId、health 原文、首页状态码、完成时间）。
8. 提交一次：`chore: v1.0.2 重新发布到同一站点`，只含 `evidence/` 下 `step07*`、`step08*` 文件和站点描述文件的变化。

## 不许做的事
- 不新建站点，不删除、不释放任何站点、项目、后端或数据，不做数据库迁移，不往数据库写数据。
- 不改 `src/`、`functions/`、`tests/`、`SPEC.md`、`验收记录.md`。
- 不 `git push`。

完成后用中文汇报每一步结果。
