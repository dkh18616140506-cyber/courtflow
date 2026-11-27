# 羽球局主 · CourtFlow

面向高校羽毛球社团和球友群的网页小工具：把微信群接龙一粘，自动排出公平的双打轮转；满手汗也能单手大字记分；打完一键生成战报长图发回群里。组织者建一个“云端房”，球友输入 4 位房间号就能在自己手机上看对阵、帮忙记分。

- **线上体验**（部署在 Qoder Sites，公开访问，免登录）：https://courtflow-c9b2fz63e3p.qoder.zone
- **参赛**：2026 Qoder 高校创造力大赛 · LifeHack 赛道。团队：高欣雅（组长）、杜玉亭
- **当前版本**：v1.0.3（每一版改了什么见 [VERSIONS.md](VERSIONS.md)）

## 能做什么

- **接龙一键整理名单**：去掉编号、公告和表情，识别“(女)”，把“张三+1”展开成两个人。
- **公平排阵**：4–13 人双打或单打轮转、1–4 片场地；“轮换优先 / 势均力敌 / 随机大乱斗”三种策略一键重排；顶部“四维公平度体检仪”直接显示重复搭档、上场次数极差、连续轮空、实力均衡分。房主可以给每人设 1–9 级隐藏实力，只有房主看得到。
- **单手大字记分**：15 分制（14 平追 2 分、17 封顶）和 21 分制（20 平追 2 分、30 封顶）；打到合法终局自动弹出 2 秒保存倒计时，手滑可以“撤销”退回上一分；没记完的比分关掉或刷新也不会丢。
- **排名与战报**：实时积分榜，自动评出 MVP、铁血翻盘王、净胜分之王、黄金搭档，生成高清竖版战报长图。
- **云端房与离线**：云端房用 4 位房间号多机同步、认领裁判；网络不好时比分先记在本机、排队补传。也可以开“本机离线球局”，完全不依赖网络。还支持只读战况分享链接和 JSON 快照换机交接。

## 目录

| 路径 | 是什么 |
|---|---|
| `src/core/` | 纯函数：计分规则 `scoring.js`、排阵算法 `scheduler.js`（圆周法搭档覆盖 + 可复现的模拟退火）、接龙解析 `signupParser.js`、示例局 `demoData.js` |
| `src/store/` | 数据层：本机球局、云端房同步与待同步队列 `roomRepository.js`，本机存储安全读写 `safeStorage.js` |
| `src/ui/`、`src/App.jsx` | 界面：执裁台、战报、头像等 |
| `functions/` | Qoder Sites 服务端函数（Deno）：`handler.js` 是全部接口；`core/` 与 `src/core/` 共用的 `scoring.js`、`scheduler.js` 逐字节一致，保证前后端算法相同 |
| `db/migrations/` | 数据库建表 SQL（`rooms`、`room_secrets`、`matches`） |
| `tests/` | 80 项单元与回归测试（`node:test`），`tests/helpers/mockDb.js` 在本地模拟数据库 |
| `scripts/verify-project.mjs` | 项目体检：版本号一致、构建产物用相对路径、无外链字体、隐私扫描等 12 项 |
| `evidence/` | 开发记录：各阶段给 Qoder 的指令、Qoder 运行日志、Qoder Sites 部署记录 |
| `acceptance/` | 两套真浏览器验收脚本：`线上冒烟测试.mjs`（建房请求有没有发出、提示在不在屏幕内、底部按钮有没有被平台角标挡住）和 `演示流程测试.mjs`（按评委 5 步演示走一遍，并检查四种宽度的布局）。只用于验收，不属于产品代码，由 Claude 编写 |
| `SPEC.md`、`ACCEPTANCE.md`、`ARCHITECTURE_CONTRACT.md` | 需求规格、验收标准、架构约定 |
| `验收记录.md` | v1.0.0 的验收记录 |

## 本地运行与自检

本项目在 Node.js 24 下开发和测试。

```bash
npm install
npm run dev      # 本机预览：示例局和本机球局可直接用；云端房要部署到 Qoder Sites 才能用
npm test         # 80 项单元与回归测试
npm run check    # 测试 + 构建 + 项目体检
```

`functions/index.ts` 引用的 `_qoder/backend.mjs` 由 Qoder Sites 部署时生成，不在仓库里；本地测试用模拟数据库代替。

真浏览器验收（需要本机装有 Chrome）：

```bash
node acceptance/演示流程测试.mjs --origin https://courtflow-c9b2fz63e3p.qoder.zone
node acceptance/线上冒烟测试.mjs --origin https://courtflow-c9b2fz63e3p.qoder.zone
```

Qoder Sites 的网关会拦截自动化浏览器调用后端，所以冒烟测试里“云端建房成功”“球友入房成功”两项会显示“以真人手机实测为准”，这是平台限制，不是失败。

## 开发记录

- **v0.1.0 → v1.0.0**：用 Qoder CLI（`qoderclicn`，模型 Kimi-K3.1-Pro，账号 nick7900786466）按 `SPEC.md` 分阶段实现，并部署到 Qoder Sites。
- **v1.0.1 → v1.0.2**：换到另一位组员的 Qoder 账号（aliyun-1058495444551507）修复云端建房、提示看不见、弱网丢分等问题，并在该账号下新建站点部署（即上面的线上地址）。
- **v1.0.3**：由 Qoder 开始实现，两个 Qoder 账号额度用尽后由 Codex 补完，交由 Claude 审查。
- 提交历史按阶段记录每一版的改动；`evidence/` 里 `stepNN_*prompt*` 是给 Qoder 的指令，`stepNN_*qoder*.log` 是 Qoder 运行日志，其余 `stepNN_*.json` 是 Qoder Sites 部署各步的输入输出。

## 公开版说明

本仓库公开前做过脱敏：本机文件路径换成 `<项目目录>` 等占位，个人姓名换成“项目负责人”，Qoder Sites 部署接口的内部引用串换成 `<已省略>`。代码与测试不受影响，`npm run check` 全部通过。
