# Stage 5 · CourtFlow v1.0.1 修复结果

日期：2026-11-26  
分支：`fix/v1.0.1`

## 第二节 1–8 项完成情况

### 1. fetch 调用方式
- `src/store/roomRepository.js`：构造函数改为 `this.fetch = (...args) => fetchImpl(...args)`，避免浏览器原生 `fetch` 被作为对象方法调用而触发 `Illegal invocation`。
- 全仓检索同类原生函数赋值写法，未发现其他需要修改的位置；业务源码中 `this.fetch(` 仅剩上述封装后的调用。

### 2. 提示看得见
- `src/style.css`：`.notice-bar` 改为 `position: sticky; top: 8px; z-index: 50`，高于内容与底部导航、低于 `.modal-backdrop` 的 60；沿用深浅色变量并限制在页面左右边距内。
- `src/App.jsx`：进入对阵视图时滚回顶部，覆盖建房、入房、示例局、历史球局、导入和只读分享入口；人数不足时聚焦并滚动到“微信群接龙一键粘贴”输入框。
- 操作错误与轮询同步提示分开保存，避免轮询立即清掉建房或写操作错误；补传冲突提示保留到用户关闭。

### 3. 错误码与中文提示
- `src/store/roomRepository.js`：`request()` 兼容字符串 `error`、对象 `error.code` 和根部 `code`，保留 HTTP 状态。
- `src/ui/helpers.js`：集中补齐 `functions/handler.js` 所有 `fail('…')` 代码及平台 `BOT_DETECTED` 的中文说明和下一步；`BOT_DETECTED` 明确建议直接用手机浏览器或微信打开链接。
- `functions/handler.js`：名单外等级 ID 返回明确的 `level_player_not_found`。

### 4. 云端建房不假装成功
- `src/store/roomRepository.js`：云端建房失败不再调用本机建房；非计分云端写操作不再自动写本机副本。
- `src/App.jsx`：云端建房失败显示原因及“改建本机离线球局”按钮，并明确说明本机球友不能用房间号加入。
- 建房拿到房间号和令牌后立即保存令牌、进入房间；后续等级或排程失败留在房间，可用“立即生成对阵”重试，不会重复建房。
- `src/ui/helpers.js`：`pickPlayerLevels()` 在建房前裁剪等级，只保留当前名单 ID。
- 邀请链接入口仅在 `roomState.mode === 'cloud'` 时显示，本机房统一显示“本机专属”。

### 5. 弱网规则
- `SPEC.md`：仅替换第 26 条“前端本地兜底”为严格云端写规则、只读缓存和计分/撤销待同步队列口径，其他规则未动。
- `src/store/roomRepository.js`：
  - 建房、配置、等级、排程、裁判认领/释放必须云端成功，失败不写本机副本。
  - `getRoom`/`joinRoom` 断网可读最近缓存并标注离线；无缓存返回 `cloud_unavailable`，不误报房间不存在。
  - 计分和撤销遇到网络错误、超时或 5xx 时写本机缓存，并按房间持久化到 `localStorage` 队列，保留原请求体、`clientMutationId` 和 `expectedVersion`。
  - 每次读房轮询先按序补传再读取云端；成功出队并提示补传数量，4xx 出队并展示云端/本机比分核对提示。
  - 队列未清空时，缓存云端状态会保留相关场次的本机比分，并重算积分榜与荣誉；补传成功但随后读房断网时仍保留补传结果提示。
  - 删除旧 `LOCAL_NOTICE`，本机离线球局原有行为不变。
- `src/App.jsx`：状态栏与房间操作区显示“N 场比分待同步”或真实离线状态；撤销请求携带 `clientMutationId`。

### 6. 避让平台角标
- `src/style.css`：底部导航可点区域距视口底部至少 `56px + env(safe-area-inset-bottom)`；主内容底部留白同步增加，底栏使用不透明背景，桌面端不留透明缝。
- 执裁台与战报弹窗底部统一预留相同安全距离并调整最大高度；2 秒倒计时条撤销按钮改为左侧独立行，不再位于右下角。
- 未隐藏、遮盖或移动平台角标。

### 7. 防回归测试
新增或更新的测试名：
- `默认 fetch 经无接收者封装调用，严格浏览器假 fetch 可完成建房`
- `三种云端错误体都保留真实错误码和 HTTP 状态`
- `云端建房网络失败不会产生本机房`
- `读房断网只显示最近缓存，无缓存时不误报房间不存在`
- `计分断网进入持久化队列，下轮先补传再读房且比分一致`
- `补传 409 后出队，展示云端与本机比分供核对`
- `待同步队列未清空时，云端旧数据不覆盖本机比分`
- `云端非计分写操作失败时本机缓存逐字段不变`
- `平台拦截与后端错误码均转换为用户可理解的中文提示`
- `建房前等级只保留当前名单内球友并补齐默认值`
- `保存等级遇到名单外球友返回明确错误码`
- 健康检查版本测试同步更新为 1.0.1。

涉及文件：`tests/store.test.js`、`tests/uiHelpers.test.js`、`tests/backend.test.js`。

### 8. 版本与说明
- 版本统一为 `1.0.1`：`package.json`、`package-lock.json` 根部两处、`functions/handler.js`、`src/App.jsx`。
- `VERSIONS.md` 新增面向使用者的 v1.0.1 变化说明。
- `src/core/scheduler.js` 与 `functions/core/scheduler.js`、`src/core/scoring.js` 与 `functions/core/scoring.js` 未修改；`git diff --no-index --stat` 两项均无差异输出。

## 自检输出摘要

最终执行 `npm run check`：
- 单元/回归测试：**57 passed，0 failed，0 skipped**。
- `vite build`：成功，26 个模块完成转换。
- `scripts/verify-project.mjs`：**通过 12，提醒 0，红灯 0**。
- 版本一致性：`package.json (1.0.1) === VERSIONS.md (1.0.1)`。
- 构建产物使用相对路径，含移动端 viewport，无可控性不足的外部字体/CDN。
- `git grep -n "已安全保存在本机"`：零命中。
- `git grep -n "this.fetch("`：业务源码仅剩封装调用；`验收记录.md` 还有一条原有历史问题描述，按“不得改验收记录”要求保留。
- 全程未调用任何 Qoder Sites 部署、数据库、迁移或访问策略操作。

## 未做或没把握的地方

- 当前环境未允许启动本地开发服务器，且没有可用浏览器控制工具；因此本次未完成 360/390/430/1280px 的真实浏览器交互与截图验收，相关结论仅来自自动化测试、生产构建和 CSS 静态核对。
- 按任务范围未处理第二批事项：裁判私有令牌、已完赛场次保护、重排原子性、草稿分刷新保留与“撤销回上一分”、导出快照脱敏、双标签页合并、`localStorage` 禁用防白屏、排程上限与极端反例、视觉抛光四项。
- 未修改 `evidence/` 下既有文件、`验收记录.md` 或站点描述文件；未将已有的 `step05_qoder_fix.log`、`step05_v1.0.1_prompt.md`、`step06_deploy_prompt.md` 纳入本次提交。

## 复审修正

- `src/store/roomRepository.js`：补传每轮重新读取当前队列，请求完成后仅按对象或 `clientMutationId` 移除当前记录；同房间复用进行中的补传 Promise，新记分不再被旧队列副本覆盖。
- `src/store/roomRepository.js`：统一将无状态码、5xx、408、425、429 和 `BOT_DETECTED` 识别为可重试错误；补传保留队列，记分和撤销进入待同步队列，读房使用最近缓存并标注离线，429 显示限流与稍后自动重试提示。409 等确定业务拒绝仍出队并保留核对提示。
- `src/ui/ScoringModal.jsx`：释放裁判增加异常处理，失败显示“释放未完成，请检查网络后重试。”。

新增测试名：
- `补传进行中新记分不会被旧队列副本覆盖，同房间补传保持单 flight`
- `记分与补传遇到 429、408、403 BOT_DETECTED 保留队列，恢复后比分一致`
- `读房遇到 429 显示最近缓存、离线状态和限流提示`
- 既有 `补传 409 后出队，展示云端与本机比分供核对` 回归通过，业务冲突行为不变。

自检摘要：
- 最终执行 `npm run check`：单元/回归测试 **60 passed，0 failed，0 skipped**。
- `vite build`：成功，26 个模块完成转换。
- `scripts/verify-project.mjs`：**通过 12，提醒 0，红灯 0**；版本一致性保持 `1.0.1`。
- 本次未修改 `SPEC.md`、`验收记录.md` 或站点描述文件，全程未调用任何 Qoder Sites 操作。
