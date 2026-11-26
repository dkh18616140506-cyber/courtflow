# Stage 5b · v1.0.1 复审修正（3 处，基于提交 8179f75）

复审结论：第一批 8 项基本到位，`npm run check` 复跑全绿，本机浏览器 390px 实测通过（提示吸顶可见、云端失败给出改建本机按钮、本机房无邀请链接）。下面 3 处必须修，修完补测试、自检全绿后在 `fix/v1.0.1` 再提交一次。只改这 3 处，其他不动。

## 1. 补传与新记分并发时会丢分（必须）
- 位置：`src/store/roomRepository.js` 的 `flushPendingMutations`。
- 问题：循环开头取了一份 `mutations` 副本，每补传一条就 `setPending(code, mutations.slice(1))`，用旧副本覆盖整个队列。补传请求还在路上时，裁判又记了一分（`submitOrUndo` → `offlineMutation` 追加入队），补传完成后这条新记录被覆盖掉；下次 `cacheCloudState` 不再保护该场，本机比分被云端旧数据覆盖，静默丢分。
- 修法：每次只从**当前**队列里删掉刚处理的那一条（按 `body.clientMutationId` 或对象本身识别），循环每轮重新读取当前队列；同一房间同一时间只允许一个补传在跑（例如用 `this.flushing[code]` 记住进行中的 Promise，重复调用直接复用）。

## 2. 可重试的失败不能当成冲突出队（必须）
- 位置：`flushPendingMutations` 的 `if (!error.status || error.status >= 500) break; conflicts.push(mutation);`，以及 `readCloudOrCache`、`submitOrUndo` 里同样的 `< 500` 判断。
- 问题：429（访问太频繁）、408（超时）、425，以及平台网关的 403 `BOT_DETECTED`，现在都被当成“比分冲突”出队丢弃；紧接着读房也失败时，核对提示也一起丢失。Qoder Sites 有每日访问次数限制，限流是现实场景。
- 修法：写一个判断函数，**可重试** = 没有状态码、≥500、408、425、429，或错误码为 `BOT_DETECTED`。可重试时：补传停下、队列保留；读房按离线处理，显示最近缓存，并给出如实提示（429 写“云端访问太频繁，先显示最近一次同步的内容，稍后自动重试。”）；记分进入待同步队列。只有确定的业务拒绝（如 409 `version_conflict`、400 `invalid_score`、403 `referee_required`/`owner_required`、404）才出队，并保留现有的核对提示。

## 3. “释放裁判”失败没有任何提示（必须）
- 位置：`src/ui/ScoringModal.jsx` 中 `onClick={isReferee ? onRelease : claim}`。
- 问题：释放现在只走云端，失败时 Promise 被拒、无人处理，界面没有任何反应。
- 修法：和认领一样包 `try/catch`，失败时显示“释放未完成，请检查网络后重试。”

## 4. 测试（加在 `tests/store.test.js` 和相应文件）
- 补传第一条请求进行中时再记一分：补传完成后新记的这一分仍在队列（或已被补传），本机比分不丢。
- 补传遇到 429、408、403 `BOT_DETECTED`：队列原样保留、不出现“没有上传”的核对提示；下次补传成功后队列清空、比分与云端一致。
- 补传遇到 409 `version_conflict`：出队并给出核对提示（现有行为不变）。
- 读房遇到 429：显示最近缓存并标为离线，提示文字如实。

## 5. 收尾
- `npm run check` 全绿；把新增测试名和自检摘要追加到 `evidence/step05_result.md` 末尾的“复审修正”一节。
- 提交：`fix: v1.0.1 补传队列并发不丢分、限流可重试、释放裁判失败有提示`。
- 不调用任何 Qoder Sites 操作，不改 `SPEC.md`、`验收记录.md`、站点描述文件。
