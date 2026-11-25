# Qoder 分阶段施工手册（QODER_RUNBOOK.md）

> **适用入口**：支持两种零摩擦开工方式——
> - **方式 1（最省心，强烈推荐）**：您明早双击 `Qoder大赛\一键登录QoderCLI.cmd` 完成一次授权登录，然后在 Antigravity 里告诉我一句「Qoder CLI 登录好了」，我即可按本手册自动驱动 `qoderclicn` 全程跑完 Step 0 → Step 5。
> - **方式 2（直接在已登录的 Qoder CN 桌面客户端开工）**：用 Qoder CN 打开 `<项目目录>`，依次复制下方 Step 0 → Step 5 的指令发送给 Qoder。

---

## 控本与留痕铁律（全程遵守）

1. **模型与额度**：开工先跑 `/usage` 核对 2,000 Credits 余额、`/model` 查看可用模型。**日常脚手架和简单样式用 `Auto` 省额度；Step 1 模拟退火算法与复杂状态/并发修复再切 Kimi 最新模型**。
2. **飞行记录仪**：每完成一个阶段，立刻在 CLI 里执行 `/export` 导出原始会话（存至 `evidence/step0X_session.md`），并在桌面端/浏览器截取关键操作图（存至 `evidence/step0X_*.png`），同时完成一次 `git commit`。
3. **绝对不抄旧源码**：严禁把旧微信小程序代码直接贴进本目录，所有代码均由 Qoder 依据 `SPEC.md`、`ARCHITECTURE_CONTRACT.md` 与 `ACCEPTANCE.md` 从零生成。

---

## Step 0：5 分钟探路——验证 Qoder Sites 全栈能力与空壳上线

**发给 Qoder 的指令**：
> 请先阅读当前目录下的 `SPEC.md`、`AGENTS.md`、`ARCHITECTURE_CONTRACT.md` 和 `ACCEPTANCE.md`。
> 在写正式业务代码前，先帮我完成两项上线链路验证：
> 1. 用 Vite 初始化一个极简 Web 项目（确保构建输出使用相对路径 `base: './'`，不依赖外网字体和图片），并创建一个包含“羽球局主 · CourtFlow 环境探针”的首页。
> 2. 帮我实测当前账号在 **Qoder Sites** 上能否部署带数据库与 Server Functions 的 Agent App（注意避开保留路径 `/api`）：
>    - 如果支持全栈后端，请创建一个最小健康检查与房间读写测试函数并部署到 Qoder Sites，设为公开可访问，给我公网 URL 和后端实测结果；
>    - 如果当前账号不支持后端或后端配额不可用，请明确告诉我具体原因，改为把静态探针页部署到 Qoder Sites 并设为公开可访问，后续我们按 `ARCHITECTURE_CONTRACT.md` 立即采用纯前端 Local-First 模式。

**通过闸门**：拿到真实可访问的 `https://*.qoder.zone` 公网地址，手机 4G 未登录能打开；当天填交大赛微信群里的 Qoder Sites 白名单申请表。

---

## Step 1：从零实现纯函数核心引擎 + 自动化单元测试全绿

**发给 Qoder 的指令（此步可切 Kimi 模型）**：
> 请严格按照 `SPEC.md` 第三章和 `ACCEPTANCE.md` 第一章，在 `src/core/` 下从零实现以下零 DOM 依赖纯函数模块，并在 `tests/` 下编写完整的 Node 原生单元测试（`node --test`）：
> 1. `src/core/scoring.js`：参数化计分规则（15 分制默认 **14 平追 2 分、17 封顶**；21 分制 **20 平追 2 分、30 封顶**）、`isValidScore`、`isGameOver`、`getWinner`、`getPoints`、`buildStandings` 以及荣誉称号派生（MVP、铁血翻盘王、净胜分之王、黄金搭档）。
> 2. `src/core/signupParser.js`：微信群接龙解析器（跳标题行、去编号与 emoji、识别 `(女)/女/♀`、展开 `+1/+2`、去重、最多 13 人）。
> 3. `src/core/scheduler.js`：模拟退火多目标排程引擎（支持 4–13 人双打多人转与 2–12 人单打转，Mulberry32 可复现种子，3 档预设 `balance`/`rotation`/`random`，自适应迭代，输出 `fairness` 四维公平度体检指标与 `suggestedHandicap` 建议让分）。
> 4. 配置 `package.json` 的 `test`、`build`、`check`（调用 `node scripts/verify-project.mjs`）脚本，运行 `npm test` 直到所有边界用例与理论下界收敛测试 100% 通过。

**通过闸门**：`npm test` 全绿；`git commit -m "feat: implement pure scoring, signup parser and simulated annealing scheduler"`；保存 `/export` 至 `evidence/step01_engine.md`。

---

## Step 2：实现仓储与同步层（按 Step 0 实测结果二选一）

**若 Step 0 确认 Qoder Sites 全栈可用，发给 Qoder**：
> 请按 `ARCHITECTURE_CONTRACT.md` 第二、三章实现 `src/store/roomRepository.js`（默认走 `QoderSitesRoomRepository` + 本地缓存降级兜底）：
> - 实现 4 位房间号创建/加入、Server Function 侧隔离 `room_secrets` 隐藏实力等级（严禁返回给非房主）、并发裁判认领与释放乐观锁、幂等交分（带 `clientMutationId` 防连点重提交）；
> - 首屏示例局不走网络、0 延迟本地运行；若云端请求超时/断网，无缝暂存本机并显示非阻塞提示；
> - 编写仓储层并发/幂等单测并跑绿。

**若 Step 0 确认 Qoder Sites 后端不可用，发给 Qoder**：
> 按 `ARCHITECTURE_CONTRACT.md` 降级策略，实现 `src/store/roomRepository.js` 的 `LocalFirstRoomRepository`：
> - 所有球局、历史球友与房主本地隐藏实力等级自动持久化至 `localStorage`（带容量异常保护与多球局切换）；
> - 实现无后端「URL Hash 压缩分享只读战况链接 / 二维码」及「JSON 球局快照导入/导出」；
> - 编写持久化与序列化单测并跑绿。

**通过闸门**：单测全绿；`git commit`；留痕 `evidence/step02_store.md`。

---

## Step 3：打造移动端优先小清新 UI + 四维公平度仪 + 大字执裁台 + 战报长图

**发给 Qoder 的指令**：
> 请严格按照 `SPEC.md` 第四章和 `ACCEPTANCE.md` 第二章，完成全部前端界面与交互：
> 1. 色彩采用小清新薄荷青（`#5DC7B7`）+ 暖珊瑚（`#FF9E7D`）+ 纸白（`#F6F8FA`），支持深色模式一键切换与 `prefers-reduced-motion`，严禁使用外网字体或外链头像（用昵称生成柔和纯色首字 SVG 头像）。
> 2. 移动端 360/390/430px 单手竖屏优先，桌面端居中优雅展示；底部导航栏强制预留避让空间（`padding-bottom` 避开 Qoder Sites 平台浮动角标），零横向溢出。
> 3. 首屏提供醒目的「一键体验：高校社团周五 8 人局」（免登录 3 秒进局）与「微信群接龙一键粘贴建局」（带“填入示范接龙”按钮）。
> 4. 赛程页顶部常驻「四维公平度体检仪」卡片（重复搭档 vs 理论最优、场次极差、连续轮空、实力均衡分），切换策略或“换一批”时平滑刷新；每轮清晰展示对阵与「本轮轮空」。
> 5. 执裁台提供超大号清晰比分、单手 `+1/-1`、快捷分与交换比分；比分达到合法终局（如 15:13、16:14、17:16）无需点完成，自动弹出 **2 秒落库倒计时与撤销条**，防快速连点。
> 6. 排名页支持一键本地 Canvas 生成高颜值「赛后战报荣誉长图」（含 MVP / 铁血翻盘王 / 净胜分王 / 黄金搭档 + 完整排名表），支持下载 PNG 与复制文字战报；内置轻量“关于与开发历程”视图。
> 完成后运行 `npm run check` 确保零报错、全绿。

**通过闸门**：`npm run check` 全绿；`git commit`；留痕 `evidence/step03_ui.md`。

---

## Step 4：正式部署 Qoder Sites 公开访问

**发给 Qoder 的指令**：
> 请构建最新版本并部署到 Qoder Sites，确认执行正式发布并将访问权限设置为“任何人可访问（Public）”，最后给我公网访问链接。

**通过闸门**：公网 URL 在未登录的 PC 浏览器与手机 4G 均可秒开，无 404/白屏。

---

## Step 5：多端实测 + 代码审查回炉（最拉分的过程证据！）

1. 我（Neon）用内置浏览器实测 `360px / 390px / 430px / 1280px`、浅色/深色模式、60 秒五步全流程与控制台报错，并拍全套对比截图；
2. 派 Codex 只读审查代码安全、边界与并发防重，整理成具体问题清单；
3. **把截图与问题清单抛回 Qoder**，要求按最小改动修复、补充防回归单测、重新跑 `npm run check`、**重新发布 Qoder Sites**，并留存修复前后的对比截图与 `/export` 会话（放进 `evidence/`）——直接成为天池帖第 5 板块最硬核的得分素材！
