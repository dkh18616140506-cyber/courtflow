import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LocalFirstRoomRepository,
  QoderSitesRoomRepository,
  encodeShareSnapshot,
  decodeShareSnapshot,
  createShareUrl,
  readShareFromHash,
  generateConfiguredSchedule,
  rescheduleRoom,
  serializeRoomSnapshot,
} from '../src/store/roomRepository.js';

class TestStorage {
  constructor() { this.values = new Map(); }
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
}

const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `本机球友${index + 1}`, gender: 'U', joinOrder: index + 1 }));

function localSetup(storage = new TestStorage()) {
  const repository = new LocalFirstRoomRepository({ storage });
  const created = repository.createRoom({ title: '本机测试局', players, courts: 2, scheduleSeed: 123 });
  repository.generateSchedule(created.roomCode, {}, created.ownerToken);
  return { repository, storage, ...created };
}

test('本机球局自动持久化，新实例可恢复完整房间与赛程', () => {
  const { repository, storage, roomCode } = localSetup();
  const restored = new LocalFirstRoomRepository({ storage });
  assert.deepEqual(restored.getRoom(roomCode), repository.getRoom(roomCode));
  assert.equal(restored.getRoom(roomCode).matches.length, 14);
});

test('多球局相互隔离且房主等级仅能通过持有令牌读取', () => {
  const { repository, roomCode, ownerToken } = localSetup();
  const second = repository.createRoom({ title: '第二局', players: players.slice(0, 4) });
  assert.notEqual(second.roomCode, roomCode);
  assert.equal(repository.getRoom(roomCode).matches.length, 14);
  assert.equal(repository.getRoom(second.roomCode).matches.length, 0);
  repository.saveLevels(roomCode, { p1: 8 }, ownerToken);
  assert.deepEqual(repository.getLevels(roomCode, ownerToken).levels.p1, 8);
  assert.throws(() => repository.getLevels(roomCode, 'wrong-token'), /owner_required/);
  assert.equal(JSON.stringify(repository.getRoom(roomCode)).includes('levels'), false);
});

test('localStorage 容量异常不中断当前会话并给出备份提示', () => {
  const storage = new TestStorage();
  storage.setItem = () => { throw new Error('QuotaExceededError'); };
  const repository = new LocalFirstRoomRepository({ storage });
  const created = repository.createRoom({ players: players.slice(0, 4) });
  assert.equal(created.room.players.length, 4);
  assert.match(created.notice, /存储空间不足/);
  assert.equal(repository.getRoom(created.roomCode).room.title, '高校羽毛球局');
});

test('待同步队列写入失败时保留内存队列并显示存储不足警告', async () => {
  const storage = new TestStorage();
  const { repository: fallback, roomCode, ownerToken } = localSetup(storage);
  const matchId = fallback.getRoom(roomCode).matches[0].id;
  const repository = new QoderSitesRoomRepository({
    fetchImpl: async () => { throw new TypeError('network offline'); },
    fallback,
  });
  const setItem = storage.setItem.bind(storage);
  storage.setItem = (key, value) => {
    if (key === 'courtflow:v1:pendingMutations') throw new Error('QuotaExceededError');
    setItem(key, value);
  };
  const result = await repository.submitScore(roomCode, matchId, {
    clientId: 'client-local', expectedVersion: 1, scoreA: 15, scoreB: 13, clientMutationId: 'mutation-storage1',
  }, ownerToken);
  assert.equal(result.pendingCount, 1);
  assert.equal(repository.pendingFor(roomCode).length, 1);
  assert.equal(repository.persistPendingMutations(), false);
  assert.match(result.notice, /手机存储空间不足，待同步比分刷新页面后会丢失，请不要刷新，联网后会自动补传。/);
});

test('默认 JSON 快照脱敏，交接快照含机密且导入后可继续排程执裁', () => {
  const { repository, roomCode, ownerToken } = localSetup();
  repository.saveLevels(roomCode, { p1: 9 }, ownerToken);
  const exported = repository.exportSnapshot(roomCode);
  assert.equal(JSON.parse(exported).levels, undefined);
  assert.equal(JSON.parse(exported).ownerToken, undefined);
  const handover = JSON.parse(repository.exportSnapshot(roomCode, { includeSecrets: true }));
  assert.equal(handover.levels.p1, 9);
  assert.equal(handover.ownerToken, ownerToken);
  const restored = new LocalFirstRoomRepository({ storage: new TestStorage() });
  const imported = restored.importSnapshot(exported);
  assert.equal(imported.matches.length, 14);
  assert.equal(imported.room.roomCode, roomCode);
  const match = imported.matches[0];
  restored.claimMatch(roomCode, match.id, { clientId: 'client-local', nickname: '本机裁判' }, imported.ownerToken);
  const scored = restored.submitScore(roomCode, match.id, {
    clientId: 'client-local', expectedVersion: 2, scoreA: 15, scoreB: 13, clientMutationId: 'mutation-local1',
  }, imported.ownerToken);
  assert.equal(scored.matches[0].status, 'finished');
});

test('同房间号快照导入分配新本机房间号且不覆盖原球局', () => {
  const { repository, roomCode } = localSetup();
  const original = structuredClone(repository.getRoom(roomCode));
  const imported = repository.importSnapshot(repository.exportSnapshot(roomCode));
  assert.notEqual(imported.room.roomCode, roomCode);
  assert.deepEqual(repository.getRoom(roomCode), original);
  assert.equal(imported.matches.every((match) => match.roomCode === imported.room.roomCode && match.id.startsWith(`${imported.room.roomCode}:`)), true);
  assert.equal(repository.getRoom(imported.room.roomCode).matches.length, 14);
});

test('云端快照默认脱敏且同号只读分享另存后原房间不变', async () => {
  const { repository, roomCode, ownerToken } = localSetup();
  const original = structuredClone(repository.getRoom(roomCode));
  const state = { ...original, mode: 'cloud', levels: { p1: 9 }, ownerToken };
  const exported = JSON.parse(serializeRoomSnapshot(state));
  assert.equal(Object.hasOwn(exported, 'levels'), false);
  assert.equal(Object.hasOwn(exported, 'ownerToken'), false);
  const handover = JSON.parse(serializeRoomSnapshot(state, { includeSecrets: true }));
  assert.deepEqual(handover.levels, state.levels);
  assert.equal(handover.ownerToken, ownerToken);
  const shared = await decodeShareSnapshot(await encodeShareSnapshot(state));
  const imported = repository.importSnapshot(shared);
  assert.notEqual(imported.room.roomCode, roomCode);
  assert.deepEqual(repository.getRoom(roomCode), original);
  assert.deepEqual(imported.matches.map(({ id, roomCode, ...match }) => match), original.matches.map(({ id, roomCode, ...match }) => match));
  assert.ok(imported.matches.every((match) => match.id.startsWith(`${imported.room.roomCode}:`)));
});

test('本机已完赛场次拒绝非房主认领与再次交分，房主撤销后可重记', () => {
  const { repository, roomCode, ownerToken } = localSetup();
  const matchId = repository.getRoom(roomCode).matches[0].id;
  repository.submitScore(roomCode, matchId, {
    clientId: 'owner-local', expectedVersion: 1, scoreA: 15, scoreB: 13, clientMutationId: 'mutation-local-finish-owner1',
  }, ownerToken);
  assert.throws(() => repository.claimMatch(roomCode, matchId, { clientId: 'client-other', nickname: '其他球友' }), (error) => error.message === 'match_finished' && error.status === 409);
  assert.throws(() => repository.submitScore(roomCode, matchId, {
    clientId: 'owner-local', expectedVersion: 2, scoreA: 16, scoreB: 14, clientMutationId: 'mutation-local-after-finish1',
  }, ownerToken), (error) => error.message === 'match_finished' && error.status === 409);
  const takeover = repository.claimMatch(roomCode, matchId, { clientId: 'owner-local', nickname: '房主' }, ownerToken);
  assert.equal(takeover.match.status, 'finished');
  repository.undo(roomCode, matchId, { clientId: 'owner-local', expectedVersion: 3, clientMutationId: 'mutation-local-owner-undo1' }, ownerToken);
  const rescored = repository.submitScore(roomCode, matchId, {
    clientId: 'owner-local', expectedVersion: 4, scoreA: 16, scoreB: 14, clientMutationId: 'mutation-local-owner-rescore1',
  }, ownerToken);
  assert.equal(rescored.matches[0].scoreA, 16);
});

test('本机完赛后同编号交分重试成功且不改写比分和版本', () => {
  const { repository, roomCode, ownerToken } = localSetup();
  const matchId = repository.getRoom(roomCode).matches[0].id;
  const body = { clientId: 'client-local', expectedVersion: 1, scoreA: 15, scoreB: 13, clientMutationId: 'mutation-local-replay1' };
  const saved = structuredClone(repository.submitScore(roomCode, matchId, body, ownerToken));
  assert.equal(saved.matches[0].status, 'finished');
  assert.throws(() => repository.submitScore(roomCode, matchId, body), /referee_required/);
  assert.deepEqual(repository.submitScore(roomCode, matchId, body, ownerToken), saved);
  assert.deepEqual(repository.submitScore(roomCode, matchId, { ...body, scoreB: 12 }, ownerToken), saved);
});

test('本机撤销重复提交同一操作编号直接成功且版本不变', () => {
  const { repository, roomCode, ownerToken } = localSetup();
  const matchId = repository.getRoom(roomCode).matches[0].id;
  repository.submitScore(roomCode, matchId, {
    clientId: 'client-local', expectedVersion: 1, scoreA: 15, scoreB: 13, clientMutationId: 'mutation-local-finish1',
  }, ownerToken);
  const body = { clientId: 'client-local', expectedVersion: 2, clientMutationId: 'mutation-local-undo1' };
  const undone = repository.undo(roomCode, matchId, body, ownerToken);
  const undoneMatch = undone.matches.find((match) => match.id === matchId);
  assert.equal(undoneMatch.version, 3);
  assert.equal(undoneMatch.lastMutationId, body.clientMutationId);
  const replayed = repository.undo(roomCode, matchId, body, ownerToken);
  const replayedMatch = replayed.matches.find((match) => match.id === matchId);
  assert.equal(replayedMatch.version, 3);
  assert.equal(replayedMatch.scoreA, 0);
  assert.equal(replayedMatch.scoreB, 0);
});

test('URL Hash 分享采用压缩编码且往返一致，不包含 levels 或房主令牌', async () => {
  const { repository, roomCode } = localSetup();
  const state = repository.getRoom(roomCode);
  const encoded = await encodeShareSnapshot(state);
  assert.match(encoded, /^v1\./);
  assert.equal(encoded.includes('levels'), false);
  const decoded = await decodeShareSnapshot(encoded);
  assert.deepEqual(decoded, {
    room: state.room,
    matches: state.matches,
    standings: state.standings,
    awards: state.awards,
  });
  assert.equal(JSON.stringify(decoded).includes('ownerToken'), false);
});

test('完整分享 URL 可从 Hash 恢复只读战况', async () => {
  const { repository, roomCode } = localSetup();
  const url = await repository.createShareUrl(roomCode, 'https://courtflow.example/room?from=test');
  const hash = new URL(url).hash;
  const decoded = await readShareFromHash(hash);
  assert.equal(decoded.room.roomCode, roomCode);
  assert.equal(decoded.matches.length, 14);
  assert.equal(new URL(url).searchParams.get('from'), 'test');
});

test('默认 fetch 经无接收者封装调用，严格浏览器假 fetch 可完成建房', async () => {
  const { repository: source, roomCode, ownerToken } = localSetup();
  const created = { roomCode, ownerToken, ...source.getRoom(roomCode) };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async function strictFetch() {
    if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
    return Response.json(created, { status: 201 });
  };
  try {
    const repository = new QoderSitesRoomRepository({ fallback: new LocalFirstRoomRepository({ storage: new TestStorage() }) });
    const result = await repository.createRoom({ players: players.slice(0, 4) });
    assert.equal(result.roomCode, roomCode);
    assert.equal(result.mode, 'cloud');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('三种云端错误体都保留真实错误码和 HTTP 状态', async () => {
  for (const body of [{ error: 'room_not_found' }, { error: { code: 'version_conflict' } }, { code: 'BOT_DETECTED' }]) {
    const repository = new QoderSitesRoomRepository({ fetchImpl: async () => Response.json(body, { status: 409 }) });
    const expected = typeof body.error === 'string' ? body.error : body.error?.code ?? body.code;
    await assert.rejects(repository.request('/rooms/1234'), (error) => error.message === expected && error.status === 409);
  }
});

test('云端 4xx 原样返回，不降级掩盖权限或版本冲突', async () => {
  const repository = new QoderSitesRoomRepository({
    fetchImpl: async () => Response.json({ code: 'version_conflict' }, { status: 409 }),
    fallback: { getRoom() { throw new Error('不应进入本机降级'); } },
  });
  await assert.rejects(repository.getRoom('1234'), (error) => error.status === 409 && error.message === 'version_conflict');
});

test('云端建房网络失败不会产生本机房', async () => {
  const fallback = new LocalFirstRoomRepository({ storage: new TestStorage() });
  let localCreates = 0;
  const originalCreate = fallback.createRoom.bind(fallback);
  fallback.createRoom = (...args) => { localCreates += 1; return originalCreate(...args); };
  const repository = new QoderSitesRoomRepository({
    fetchImpl: async () => { throw new TypeError('network offline'); },
    fallback,
  });
  await assert.rejects(repository.createRoom({ players: players.slice(0, 4) }), (error) => error.status === 503);
  assert.equal(localCreates, 0);
  assert.deepEqual(fallback.state.rooms, {});
});

test('读房断网只显示最近缓存，无缓存时不误报房间不存在', async () => {
  const { repository: fallback, roomCode } = localSetup();
  let online = true;
  const repository = new QoderSitesRoomRepository({
    fetchImpl: async () => {
      if (!online) throw new TypeError('network offline');
      return Response.json(fallback.getRoom(roomCode));
    },
    fallback,
  });
  await repository.joinRoom(roomCode);
  online = false;
  const offline = await repository.getRoom(roomCode);
  assert.equal(offline.mode, 'cloud');
  assert.equal(offline.offline, true);
  assert.match(offline.notice, /离线，显示的是最近一次同步的内容/);
  const empty = new QoderSitesRoomRepository({
    fetchImpl: async () => { throw new TypeError('network offline'); },
    fallback: new LocalFirstRoomRepository({ storage: new TestStorage() }),
  });
  await assert.rejects(empty.getRoom(roomCode), /cloud_unavailable/);
});

test('读房遇到 429 显示最近缓存、离线状态和限流提示', async () => {
  const { repository: fallback, roomCode } = localSetup();
  let rateLimited = false;
  const repository = new QoderSitesRoomRepository({
    fetchImpl: async () => rateLimited
      ? Response.json({ error: 'rate_limited' }, { status: 429 })
      : Response.json(fallback.getRoom(roomCode)),
    fallback,
  });
  const cached = await repository.joinRoom(roomCode);
  rateLimited = true;
  const result = await repository.getRoom(roomCode);
  assert.equal(result.mode, 'cloud');
  assert.equal(result.offline, true);
  assert.equal(result.room.title, cached.room.title);
  assert.match(result.notice, /云端访问太频繁，先显示最近一次同步的内容，稍后自动重试。/);
});

test('计分断网进入持久化队列，下轮先补传再读房且比分一致', async () => {
  const { repository: fallback, roomCode, ownerToken } = localSetup();
  const cloudState = structuredClone(fallback.getRoom(roomCode));
  const matchId = cloudState.matches[0].id;
  let online = true;
  const requests = [];
  const fetchImpl = async (url, options = {}) => {
    if (!online) throw new TypeError('network offline');
    if (url.endsWith('/score')) {
      requests.push('score');
      const body = JSON.parse(options.body);
      const match = cloudState.matches.find((item) => item.id === matchId);
      Object.assign(match, { scoreA: body.scoreA, scoreB: body.scoreB, status: 'finished', winner: 'A', version: match.version + 1, lastMutationId: body.clientMutationId });
    } else if (options.method === 'GET') requests.push('get');
    return Response.json(cloudState);
  };
  const repository = new QoderSitesRoomRepository({ fetchImpl, fallback });
  await repository.joinRoom(roomCode);
  online = false;
  const body = { clientId: 'client-local', expectedVersion: 1, scoreA: 15, scoreB: 13, clientMutationId: 'mutation-offline1' };
  const pending = await repository.submitScore(roomCode, matchId, body, ownerToken);
  assert.equal(pending.matches[0].scoreA, 15);
  assert.equal(pending.pendingCount, 1);
  assert.match(pending.notice, /1 笔比分待同步/);
  const restored = new QoderSitesRoomRepository({ fetchImpl, fallback });
  assert.equal(restored.pendingFor(roomCode).length, 1);
  assert.equal(restored.pendingFor(roomCode)[0].body.clientMutationId, body.clientMutationId);
  online = true;
  const synced = await restored.getRoom(roomCode);
  assert.equal(synced.pendingCount, 0);
  assert.equal(synced.matches[0].scoreA, 15);
  assert.equal(synced.matches[0].scoreB, 13);
  assert.match(synced.notice, /1 笔比分已补传/);
  assert.equal(restored.pendingFor(roomCode).length, 0);
  assert.ok(requests.indexOf('score') < requests.lastIndexOf('get'));
});

test('补传进行中新记分不会被旧队列副本覆盖，同房间补传保持单 flight', async () => {
  const { repository: fallback, roomCode, ownerToken } = localSetup();
  const cloudState = structuredClone(fallback.getRoom(roomCode));
  const matchId = cloudState.matches[0].id;
  let online = true;
  let scoreRequests = 0;
  let releaseFirstScore;
  let markFirstScoreStarted;
  const firstScoreGate = new Promise((resolve) => { releaseFirstScore = resolve; });
  const firstScoreStarted = new Promise((resolve) => { markFirstScoreStarted = resolve; });
  const repository = new QoderSitesRoomRepository({
    fetchImpl: async (url, options = {}) => {
      if (!online) throw new TypeError('network offline');
      if (url.endsWith('/score')) {
        scoreRequests += 1;
        const body = JSON.parse(options.body);
        if (scoreRequests === 1) {
          markFirstScoreStarted();
          await firstScoreGate;
        }
        const match = cloudState.matches.find((item) => item.id === matchId);
        Object.assign(match, {
          scoreA: body.scoreA,
          scoreB: body.scoreB,
          status: 'scoring',
          winner: null,
          version: match.version + 1,
          lastMutationId: body.clientMutationId,
        });
      }
      return Response.json(cloudState);
    },
    fallback,
  });
  await repository.joinRoom(roomCode);
  online = false;
  await repository.submitScore(roomCode, matchId, {
    clientId: 'client-local', expectedVersion: 1, scoreA: 1, scoreB: 0, clientMutationId: 'mutation-concurrent1',
  }, ownerToken);
  online = true;
  const flushing = repository.flushPendingMutations(roomCode);
  await firstScoreStarted;
  assert.strictEqual(repository.flushPendingMutations(roomCode), flushing);
  const second = await repository.submitScore(roomCode, matchId, {
    clientId: 'client-local', expectedVersion: 2, scoreA: 2, scoreB: 0, clientMutationId: 'mutation-concurrent2',
  }, ownerToken);
  assert.equal(second.matches[0].scoreA, 2);
  assert.equal(repository.pendingFor(roomCode).length, 2);
  releaseFirstScore();
  const flushed = await flushing;
  assert.equal(flushed.synced, 2);
  assert.equal(scoreRequests, 2);
  assert.equal(repository.pendingFor(roomCode).length, 0);
  const synced = repository.cacheCloudState(roomCode, cloudState);
  assert.equal(synced.matches[0].scoreA, 2);
  assert.equal(cloudState.matches[0].scoreA, 2);
});

test('记分与补传遇到 429、408、403 BOT_DETECTED 保留队列，恢复后比分一致', async () => {
  const cases = [
    { label: '429', status: 429, body: { error: 'rate_limited' } },
    { label: '408', status: 408, body: { error: 'request_timeout' } },
    { label: '403 BOT_DETECTED', status: 403, body: { code: 'BOT_DETECTED' } },
  ];
  for (const testCase of cases) {
    const { repository: fallback, roomCode, ownerToken } = localSetup();
    const cloudState = structuredClone(fallback.getRoom(roomCode));
    const matchId = cloudState.matches[0].id;
    let failuresRemaining = 2;
    const repository = new QoderSitesRoomRepository({
      fetchImpl: async (url, options = {}) => {
        if (url.endsWith('/score')) {
          if (failuresRemaining > 0) {
            failuresRemaining -= 1;
            return Response.json(testCase.body, { status: testCase.status });
          }
          const body = JSON.parse(options.body);
          const match = cloudState.matches.find((item) => item.id === matchId);
          Object.assign(match, {
            scoreA: body.scoreA,
            scoreB: body.scoreB,
            status: 'finished',
            winner: 'A',
            version: match.version + 1,
            lastMutationId: body.clientMutationId,
          });
        }
        return Response.json(cloudState);
      },
      fallback,
    });
    await repository.joinRoom(roomCode);
    const pending = await repository.submitScore(roomCode, matchId, {
      clientId: 'client-local', expectedVersion: 1, scoreA: 15, scoreB: 13, clientMutationId: `mutation-retry-${testCase.status}`,
    }, ownerToken);
    assert.equal(pending.offline, true, testCase.label);
    assert.equal(pending.pendingCount, 1, testCase.label);
    const queued = structuredClone(repository.pendingFor(roomCode));
    const retrying = await repository.getRoom(roomCode);
    assert.deepEqual(repository.pendingFor(roomCode), queued, testCase.label);
    assert.equal(retrying.matches[0].scoreA, 15, testCase.label);
    assert.doesNotMatch(retrying.notice ?? '', /没有上传/, testCase.label);
    const synced = await repository.getRoom(roomCode);
    assert.equal(repository.pendingFor(roomCode).length, 0, testCase.label);
    assert.equal(synced.matches[0].scoreA, 15, testCase.label);
    assert.equal(synced.matches[0].scoreB, 13, testCase.label);
    assert.equal(cloudState.matches[0].scoreA, 15, testCase.label);
    assert.match(synced.notice, /1 笔比分已补传/, testCase.label);
  }
});

test('补传收到 200 网页响应时保留队列且不误报冲突', async () => {
  const { repository: fallback, roomCode, ownerToken } = localSetup();
  const cloudState = structuredClone(fallback.getRoom(roomCode));
  const matchId = cloudState.matches[0].id;
  const repository = new QoderSitesRoomRepository({
    fetchImpl: async (url) => {
      if (url.endsWith('/score')) return new Response('<html>公共 Wi-Fi 登录页</html>', { status: 200 });
      return Response.json(cloudState);
    },
    fallback,
  });
  await repository.joinRoom(roomCode);
  await repository.submitScore(roomCode, matchId, {
    clientId: 'client-local', expectedVersion: 1, scoreA: 15, scoreB: 13, clientMutationId: 'mutation-html1',
  }, ownerToken);
  const queued = structuredClone(repository.pendingFor(roomCode));
  assert.equal(queued.length, 1);
  const result = await repository.getRoom(roomCode);
  assert.deepEqual(repository.pendingFor(roomCode), queued);
  assert.equal(result.pendingCount, 1);
  assert.equal(result.matches[0].scoreA, 15);
  assert.doesNotMatch(result.notice ?? '', /没有上传/);
});

test('补传 match_finished 按业务拒绝出队并提示核对', async () => {
  const { repository: fallback, roomCode, ownerToken } = localSetup();
  const cloudState = structuredClone(fallback.getRoom(roomCode));
  const matchId = cloudState.matches[0].id;
  let online = true;
  const repository = new QoderSitesRoomRepository({
    fetchImpl: async (url) => {
      if (!online) throw new TypeError('network offline');
      if (url.endsWith('/score')) return Response.json({ error: 'match_finished' }, { status: 409 });
      return Response.json(cloudState);
    },
    fallback,
  });
  await repository.joinRoom(roomCode);
  online = false;
  await repository.submitScore(roomCode, matchId, {
    clientId: 'client-local', expectedVersion: 1, scoreA: 15, scoreB: 13, clientMutationId: 'mutation-conflict1',
  }, ownerToken);
  online = true;
  const result = await repository.getRoom(roomCode);
  assert.equal(repository.pendingFor(roomCode).length, 0);
  assert.match(result.notice, /云端已是 0:0，你本机记的 15:13 没有上传，请核对/);
});

test('完赛交分响应丢失后同编号补传仍会继续同步后续撤销', async () => {
  const { repository: fallback, roomCode, ownerToken } = localSetup();
  const remote = new LocalFirstRoomRepository({ storage: new TestStorage() });
  remote.importSnapshot(fallback.exportSnapshot(roomCode, { includeSecrets: true }));
  const matchId = remote.getRoom(roomCode).matches[0].id;
  let loseResponse = true;
  const repository = new QoderSitesRoomRepository({
    fallback,
    fetchImpl: async (url, options) => {
      if (url.endsWith('/score')) {
        const saved = remote.submitScore(roomCode, matchId, JSON.parse(options.body), ownerToken);
        if (loseResponse) {
          loseResponse = false;
          throw new TypeError('response lost');
        }
        return Response.json(saved);
      }
      if (url.endsWith('/undo')) return Response.json(remote.undo(roomCode, matchId, JSON.parse(options.body), ownerToken));
      return Response.json(remote.getRoom(roomCode));
    },
  });
  await repository.joinRoom(roomCode);
  const pending = await repository.submitScore(roomCode, matchId, {
    clientId: 'client-local', expectedVersion: 1, scoreA: 15, scoreB: 13, clientMutationId: 'mutation-lost-score1',
  }, ownerToken);
  assert.equal(pending.pendingCount, 1);
  assert.equal(remote.getRoom(roomCode).matches[0].status, 'finished');
  await repository.undo(roomCode, matchId, {
    clientId: 'client-local', expectedVersion: pending.matches[0].version, clientMutationId: 'mutation-lost-undo1',
  }, ownerToken);
  const synced = await repository.getRoom(roomCode);
  assert.equal(synced.pendingCount, 0);
  assert.equal(remote.getRoom(roomCode).matches[0].lastMutationId, 'mutation-lost-undo1');
  assert.equal(synced.notice, '2 笔比分已补传。');
});

test('记分冲突后同场撤销一并出队，云端比分不被清零且只提示一次', async () => {
  const { repository: fallback, roomCode, ownerToken } = localSetup();
  const cloudState = structuredClone(fallback.getRoom(roomCode));
  const matchId = cloudState.matches[0].id;
  let online = true;
  let undoRequests = 0;
  const repository = new QoderSitesRoomRepository({
    fetchImpl: async (url) => {
      if (!online) throw new TypeError('network offline');
      if (url.endsWith('/score')) return Response.json({ error: 'version_conflict' }, { status: 409 });
      if (url.endsWith('/undo')) {
        undoRequests += 1;
        Object.assign(cloudState.matches[0], { scoreA: 0, scoreB: 0, winner: null, status: 'pending' });
      }
      return Response.json(cloudState);
    },
    fallback,
  });
  await repository.joinRoom(roomCode);
  Object.assign(cloudState.matches[0], { scoreA: 17, scoreB: 15, status: 'finished', winner: 'A', version: 2 });
  online = false;
  const pending = await repository.submitScore(roomCode, matchId, {
    clientId: 'client-local', expectedVersion: 1, scoreA: 15, scoreB: 13, clientMutationId: 'mutation-cascade-score1',
  }, ownerToken);
  await repository.undo(roomCode, matchId, {
    clientId: 'client-local', expectedVersion: pending.matches[0].version, clientMutationId: 'mutation-cascade-undo1',
  }, ownerToken);
  assert.equal(repository.pendingFor(roomCode).length, 2);
  online = true;
  const result = await repository.getRoom(roomCode);
  assert.equal(repository.pendingFor(roomCode).length, 0);
  assert.equal(undoRequests, 0);
  assert.equal(cloudState.matches[0].scoreA, 17);
  assert.equal(cloudState.matches[0].scoreB, 15);
  assert.equal(result.matches[0].scoreA, 17);
  assert.equal((result.notice.match(/没有上传/g) ?? []).length, 1);
});

test('同场出现新待同步操作时冲突提示仍使用云端原始比分', async () => {
  const { repository: fallback, roomCode, ownerToken } = localSetup();
  const cloudState = structuredClone(fallback.getRoom(roomCode));
  const matchId = cloudState.matches[0].id;
  let online = true;
  let injectPending = false;
  const repository = new QoderSitesRoomRepository({
    fetchImpl: async (url, options = {}) => {
      if (!online) throw new TypeError('network offline');
      if (url.endsWith('/score')) return Response.json({ error: 'version_conflict' }, { status: 409 });
      if (options.method === 'GET' && injectPending) {
        injectPending = false;
        repository.offlineMutation(roomCode, matchId, 'score', {
          clientId: 'client-local', expectedVersion: 2, scoreA: 16, scoreB: 14, clientMutationId: 'mutation-raw-pending1',
        }, ownerToken);
      }
      return Response.json(cloudState);
    },
    fallback,
  });
  await repository.joinRoom(roomCode);
  Object.assign(cloudState.matches[0], { scoreA: 17, scoreB: 15, status: 'finished', winner: 'A', version: 2 });
  online = false;
  await repository.submitScore(roomCode, matchId, {
    clientId: 'client-local', expectedVersion: 1, scoreA: 14, scoreB: 13, clientMutationId: 'mutation-raw-conflict1',
  }, ownerToken);
  online = true;
  injectPending = true;
  const result = await repository.getRoom(roomCode);
  assert.equal(result.pendingCount, 1);
  assert.equal(result.matches[0].scoreA, 16);
  assert.match(result.notice, /云端已是 17:15，你本机记的 14:13 没有上传/);
  assert.doesNotMatch(result.notice, /云端已是 16:14/);
});

test('冲突出队后读房失败，下一次读房仍展示原冲突提示', async () => {
  const { repository: fallback, roomCode, ownerToken } = localSetup();
  const cloudState = structuredClone(fallback.getRoom(roomCode));
  const matchId = cloudState.matches[0].id;
  let online = true;
  let failedReads = 0;
  const repository = new QoderSitesRoomRepository({
    fetchImpl: async (url, options = {}) => {
      if (!online) throw new TypeError('network offline');
      if (url.endsWith('/score')) return Response.json({ error: 'version_conflict' }, { status: 409 });
      if (options.method === 'GET' && failedReads > 0) {
        failedReads -= 1;
        throw new TypeError('read failed');
      }
      return Response.json(cloudState);
    },
    fallback,
  });
  await repository.joinRoom(roomCode);
  Object.assign(cloudState.matches[0], { scoreA: 17, scoreB: 15, status: 'finished', winner: 'A', version: 2 });
  online = false;
  await repository.submitScore(roomCode, matchId, {
    clientId: 'client-local', expectedVersion: 1, scoreA: 15, scoreB: 13, clientMutationId: 'mutation-deferred1',
  }, ownerToken);
  online = true;
  failedReads = 1;
  const offline = await repository.getRoom(roomCode);
  assert.equal(offline.offline, true);
  assert.match(offline.notice, /没有上传/);
  const restored = await repository.getRoom(roomCode);
  assert.equal(restored.offline, false);
  assert.match(restored.notice, /云端已是 17:15，你本机记的 15:13 没有上传/);
});

test('待同步队列未清空时，云端旧数据不覆盖本机比分', async () => {
  const { repository: fallback, roomCode, ownerToken } = localSetup();
  const cloudState = structuredClone(fallback.getRoom(roomCode));
  const matchId = cloudState.matches[0].id;
  let online = true;
  const repository = new QoderSitesRoomRepository({
    fetchImpl: async (url) => {
      if (!online) throw new TypeError('network offline');
      if (url.endsWith('/score')) return Response.json({ error: 'database_unavailable' }, { status: 503 });
      return Response.json(cloudState);
    },
    fallback,
  });
  await repository.joinRoom(roomCode);
  online = false;
  await repository.submitScore(roomCode, matchId, {
    clientId: 'client-local', expectedVersion: 1, scoreA: 15, scoreB: 13, clientMutationId: 'mutation-pending1',
  }, ownerToken);
  online = true;
  const result = await repository.getRoom(roomCode);
  assert.equal(result.pendingCount, 1);
  assert.equal(result.matches[0].scoreA, 15);
  assert.equal(result.matches[0].scoreB, 13);
  assert.match(result.notice, /1 笔比分待同步/);
});

test('建房保存等级失败后，立即生成会重存等级并沿用原场次目标', async () => {
  const calls = [];
  let saveFailures = 1;
  const repository = {
    async saveLevels(code, levels, token) {
      calls.push(['save', code, levels, token]);
      if (saveFailures > 0) {
        saveFailures -= 1;
        throw new Error('level save failed');
      }
    },
    async generateSchedule(code, options, token) {
      calls.push(['generate', code, options, token]);
      return { roomCode: code, matches: [{ id: 'generated' }] };
    },
  };
  const retry = { levels: { p1: 8, p2: 3 }, targetGamesPerPlayer: 4 };
  await assert.rejects(generateConfiguredSchedule(repository, '1234', retry, 'owner-token'), /level save failed/);
  assert.equal(calls.filter(([action]) => action === 'generate').length, 0);
  const result = await rescheduleRoom(repository, '1234', retry, 'owner-token');
  assert.equal(result.state.matches[0].id, 'generated');
  assert.deepEqual(calls, [
    ['save', '1234', retry.levels, 'owner-token'],
    ['save', '1234', retry.levels, 'owner-token'],
    ['generate', '1234', { targetGamesPerPlayer: 4 }, 'owner-token'],
  ]);
});

test('有待同步操作时换一批不发请求并提示待同步笔数', async () => {
  let requests = 0;
  const repository = {
    async generateSchedule() { requests += 1; return {}; },
  };
  const result = await rescheduleRoom(repository, '1234', { preset: 'random' }, 'owner-token', 2);
  assert.equal(requests, 0);
  assert.equal(result.notice, '还有 2 笔比分待同步，补传完成后再换一批');
  assert.equal(result.state, undefined);
});

test('云端非计分写操作失败时本机缓存逐字段不变', async () => {
  const { repository: fallback, roomCode } = localSetup();
  let online = true;
  const repository = new QoderSitesRoomRepository({
    fetchImpl: async () => {
      if (!online) throw new TypeError('network offline');
      return Response.json(fallback.getRoom(roomCode));
    },
    fallback,
  });
  await repository.joinRoom(roomCode);
  const before = structuredClone(fallback.state.rooms[roomCode]);
  online = false;
  await assert.rejects(repository.claimMatch(roomCode, before.matches[0].id, { clientId: 'guest-client', nickname: '球友' }));
  assert.deepEqual(fallback.state.rooms[roomCode], before);
});
