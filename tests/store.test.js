import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LocalFirstRoomRepository,
  QoderSitesRoomRepository,
  encodeShareSnapshot,
  decodeShareSnapshot,
  createShareUrl,
  readShareFromHash,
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

test('JSON 快照完整导出导入，可继续本机排程与执裁', () => {
  const { repository, roomCode } = localSetup();
  const exported = repository.exportSnapshot(roomCode);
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

test('云端 4xx 原样返回，不降级掩盖权限或版本冲突', async () => {
  const repository = new QoderSitesRoomRepository({
    fetchImpl: async () => Response.json({ code: 'version_conflict' }, { status: 409 }),
    fallback: { getRoom() { throw new Error('不应进入本机降级'); } },
  });
  await assert.rejects(repository.getRoom('1234'), (error) => error.status === 409 && error.message === 'version_conflict');
});

test('球友入房与轮询成功即缓存公开战况，随后断网可本地继续', async () => {
  const { repository: fallback, roomCode } = localSetup();
  const publicState = fallback.getRoom(roomCode);
  let online = true;
  const repository = new QoderSitesRoomRepository({
    fetchImpl: async () => {
      if (!online) throw new TypeError('network offline');
      return Response.json(publicState);
    },
    fallback,
  });
  const joined = await repository.joinRoom(roomCode);
  assert.equal(joined.mode, 'cloud');
  const cachedOwnerToken = fallback.state.rooms[roomCode].ownerToken;
  await repository.getRoom(roomCode);
  assert.equal(fallback.state.rooms[roomCode].ownerToken, cachedOwnerToken);
  online = false;
  const offline = await repository.getRoom(roomCode);
  assert.equal(offline.mode, 'local');
  assert.equal(offline.matches.length, 14);
  const match = offline.matches[0];
  const claimed = await repository.claimMatch(roomCode, match.id, { clientId: 'guest-client', nickname: '球友' });
  assert.equal(claimed.match.refereeClientId, 'guest-client');
  const scored = await repository.submitScore(roomCode, match.id, {
    clientId: 'guest-client', expectedVersion: 2, scoreA: 15, scoreB: 13, clientMutationId: 'guest-offline-score',
  });
  assert.equal(scored.mode, 'local');
  assert.equal(scored.matches[0].status, 'finished');
  assert.match(scored.notice, /云端暂时不可用/);
});

test('云端网络故障自动使用本机房间并返回非阻塞人话提示', async () => {
  const { repository: fallback, roomCode } = localSetup();
  const repository = new QoderSitesRoomRepository({
    fetchImpl: async () => { throw new TypeError('network offline'); },
    fallback,
  });
  const state = await repository.getRoom(roomCode);
  assert.equal(state.mode, 'local');
  assert.equal(state.room.roomCode, roomCode);
  assert.match(state.notice, /云端暂时不可用/);
});
