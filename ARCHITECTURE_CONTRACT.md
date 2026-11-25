# 「羽球局主 · CourtFlow」全栈优先与降级架构契约（ARCHITECTURE_CONTRACT.md）

> **拍板依据**：优先落地 **Qoder Sites 全栈数据库与多机同步**；以项目稳健落地为第一要义——若实测 Sites 后端配额/控制台不可用，先评估可行替代，无可靠零运维替代则无缝切换纯前端 Local-First。

---

## 一、Step 0 实测决策树（开工前 5 分钟拍定运行模式）

在 `qoderclicn` 登录或 Qoder CN 客户端打开本项目后，第一件事跑通以下探测：

```text
[1] 检查 Qoder Sites 静态发布：发布最小静态页 → 设“任何人可访问” → 手机 4G 打开验证
       │
       ▼
[2] 探测 Qoder Sites Agent App（数据库 + Server Functions）配额与实测连通性：
    - 确认当前账号后端配额 > 0
    - 实测一个最小读写 Function（严禁占 `/api` 保留路径，按 Sites 官方路由规范走）
    - 实测写库 → 读库延迟 < 3 秒、公网免登录可访
       │
       ├──► 实测全部通过 ──► 【模式 A：Qoder Sites 全栈同步 + 本地兜底】（首选！）
       │
       └──► 实测受限/报错（如配额为 0、路径冲突或超时）
               │
               ▼
[3] 评估替代后端（严格按国内评委可达性 + 4 天工期 + 赛后零维护筛查）：
    - 海外免费 BaaS（如 Supabase / Firebase）：国内高校校园网与手机 4G 访问存在高延迟/波动风险，评委 3 分钟试玩一旦超时即直接失分 → 不推荐用于大赛关键路径
    - 自购服务器/备案：时间与维护成本不可接受 → 淘汰
               │
               ▼
       【模式 B：纯前端 Local-First + URL Hash 二维码分享 + JSON 快照】（保底永生！）
```

---

## 二、六边形仓储契约（核心解耦：UI 与算法绝不感知后端切换）

`src/core/`（纯函数引擎）与 UI 页面只调用统一抽象接口 `src/store/roomRepository.js`，不直接写死 `fetch` 或 `localStorage` 细节：

```ts
export interface RoomRepository {
  /** 运行模式：'cloud'（Qoder Sites 全栈）| 'local'（纯前端 Local-First） */
  readonly mode: 'cloud' | 'local';

  /** 创建房间并返回 4 位唯一房间号（如 '4829'）及房主令牌 ownerToken（仅存房主本机） */
  createRoom(payload: CreateRoomInput): Promise<{ roomCode: string; room: RoomPublicState; ownerToken: string }>;

  /** 凭 4 位房间号加入或读取房间（免注册，仅需昵称；绝不返回隐藏实力等级） */
  joinRoom(roomCode: string, nickname?: string): Promise<RoomPublicState>;

  /** 订阅房间状态变化（cloud 模式走轮询 2.5s/SSE 并带退避；local 模式走同端事件广播） */
  subscribeRoom(roomCode: string, onUpdate: (room: RoomPublicState) => void): () => void;

  /** 房主写入隐藏实力等级（1–9 级），仅校验 ownerToken；绝不出现在 RoomPublicState */
  saveSecretLevels(roomCode: string, ownerToken: string, levels: Record<string, number>): Promise<void>;

  /** 生成/重排轮次（cloud 模式由服务端读取机密等级并调用同一份纯函数 scheduler，客户端不拿等级） */
  generateRoomSchedule(roomCode: string, ownerToken: string, options: ScheduleOptions): Promise<RoomPublicState>;

  /** 认领/释放某场裁判（带乐观版本锁 version，防两人同时记分覆盖） */
  claimReferee(roomCode: string, matchId: string, clientId: string, nickname: string): Promise<MatchState>;
  releaseReferee(roomCode: string, matchId: string, clientId: string): Promise<MatchState>;

  /** 幂等提交比分（带 clientMutationId 防快速连点重复写入） */
  submitMatchScore(roomCode: string, matchId: string, payload: ScoreMutation): Promise<RoomPublicState>;

  /** 撤销刚自动落库的终局比分 */
  undoMatchScore(roomCode: string, matchId: string, clientId: string): Promise<RoomPublicState>;
}
```

---

## 三、数据模型契约（适用于 Qoder Sites Database 与 LocalStorage 同构）

### 1. `rooms`（公开可读，写操作走 Server Function 校验）
```json
{
  "roomCode": "4829",
  "title": "高校羽协周五夜场",
  "mode": "doubles",
  "courts": 2,
  "scoreRule": { "target": 15, "winBy": 2, "cap": 17, "sets": 1 },
  "preset": "rotation",
  "status": "signup",
  "scheduleSeed": 20261126,
  "version": 12,
  "players": [
    { "id": "p1", "name": "林羽", "gender": "M", "joinOrder": 1 }
  ],
  "fairness": {
    "dupPairs": 0,
    "theoreticalMinDupPairs": 0,
    "playCountRange": 0,
    "consecutiveByes": 0,
    "balanceScore": 96,
    "summaryTag": "理论最优 · 零重复搭档"
  },
  "updatedAt": "2026-11-26T12:00:00Z"
}
```

### 2. `room_secrets`（严格机密，仅服务端 Function 与房主 `ownerToken` 校验可访问）
```json
{
  "roomCode": "4829",
  "ownerTokenHash": "sha256(...)",
  "levels": { "p1": 7, "p2": 5, "p3": 6 }
}
```
- **安全铁律**：任何公开读取或订阅接口都必须过滤掉 `levels` 与 `ownerTokenHash`；前端只拿到计算好的 `suggestedHandicap` 整数，拿不到个人实力星级。

### 3. `matches`（单场对局与裁判并发锁）
```json
{
  "id": "m-r1-c1",
  "roomCode": "4829",
  "round": 1,
  "court": 1,
  "teamA": ["p1", "p2"],
  "teamB": ["p3", "p4"],
  "suggestedHandicap": 0,
  "status": "pending",
  "refereeClientId": null,
  "refereeName": null,
  "scoreA": 0,
  "scoreB": 0,
  "winner": null,
  "version": 1,
  "lastMutationId": null,
  "updatedAt": "2026-11-26T12:00:00Z"
}
```
- **并发防撞规则**：
  - 认领裁判时校验 `refereeClientId === null || refereeClientId === req.clientId`（房主凭 `ownerToken` 可强制接管）；
  - 提交比分携带 `clientMutationId` 与 `expectedVersion`，重复连点直接幂等返回当前最新状态，不重复计分、不回滚。

---

## 四、评委与弱网兜底规则（两种模式共同必守）

1. **评委示例局永不依赖网络**：首屏「一键体验：高校社团周五 8 人局」直接走纯内存/本地即时演示模式，**0ms 秒开、无需创建云端房间、永不因后端限流卡住评委**！
2. **弱网无缝降级**：全栈模式下每次本地交互都有即时响应；若云端同步请求失败（球馆地下室断网/超时），页面顶部仅出现一条非阻塞轻提示「当前网络较慢，已暂存本机，恢复后自动同步」，绝不弹报错遮挡计分。
3. **无后端分享能力常驻**：无论全栈还是纯前端，均提供「一键导出战报长图（PNG）」「复制文字战报」与「导出/导入球局 JSON」，纯前端模式下额外提供「URL Hash 二维码分享只读战况」。
