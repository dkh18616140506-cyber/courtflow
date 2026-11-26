import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../functions/handler.js';
import { MockDb, BackendError } from './helpers/mockDb.js';
import * as webScoring from '../src/core/scoring.js';
import * as functionScoring from '../functions/core/scoring.js';
import { generateSchedule as webSchedule } from '../src/core/scheduler.js';
import { generateSchedule as functionSchedule } from '../functions/core/scheduler.js';

const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `球友${index + 1}`, gender: 'U', joinOrder: index + 1 }));

function setup() {
  const db = new MockDb();
  const handle = createHandler({ db, BackendError });
  async function call(path, { method = 'GET', body, token } = {}) {
    const request = new Request(`https://courtflow.test/functions/v1/app${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { 'x-owner-token': token } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    try {
      return await handle({ request });
    } catch (error) {
      if (!(error instanceof BackendError)) throw error;
      return Response.json({ code: error.code }, { status: error.status });
    }
  }
  return { db, call };
}

async function createRoom(call) {
  const response = await call('/rooms', { method: 'POST', body: { title: '周五测试局', players, courts: 2 } });
  assert.equal(response.status, 201);
  const created = await response.json();
  return { created, token: created.ownerToken, code: created.roomCode };
}

async function createScheduledRoom(call) {
  const context = await createRoom(call);
  const response = await call(`/rooms/${context.code}/schedule`, { method: 'POST', body: {}, token: context.token });
  assert.equal(response.status, 200);
  return { ...context, state: await response.json() };
}

function assertNoSecrets(value) {
  const serialized = JSON.stringify(value);
  assert.equal(serialized.includes('levels'), false);
  assert.equal(serialized.includes('ownerTokenHash'), false);
  assert.equal(serialized.includes('owner_token_hash'), false);
}

test('health 真正查询数据库并返回 1.0.3 云端状态', async () => {
  const { call } = setup();
  const response = await call('/health');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, mode: 'cloud', version: '1.0.3', dbReady: true });
});

test('建房生成 4 位码与一次性 ownerToken，公共读房不泄露机密', async () => {
  const { call, db } = setup();
  const { created, code } = await createRoom(call);
  assert.match(code, /^\d{4}$/);
  assert.equal(created.room.players.length, 8);
  assert.equal(db.rows.room_secrets.length, 1);
  assert.notEqual(db.rows.room_secrets[0].owner_token_hash, created.ownerToken);
  assertNoSecrets(created);
  const joined = await call(`/rooms/${code}/join`, { method: 'POST', body: {} });
  assert.equal(joined.status, 200);
  assertNoSecrets(await joined.json());
  const read = await call(`/rooms/${code}`);
  assert.equal(read.status, 200);
  assertNoSecrets(await read.json());
});

test('房主配置、实力等级读写及匿名 403 保护', async () => {
  const { call } = setup();
  const { code, token } = await createRoom(call);
  assert.equal((await call(`/rooms/${code}/levels`)).status, 403);
  assert.equal((await call(`/rooms/${code}/config`, { method: 'PUT', body: { title: '越权' } })).status, 403);
  const levels = Object.fromEntries(players.map((player, index) => [player.id, index % 9 + 1]));
  const saved = await call(`/rooms/${code}/levels`, { method: 'PUT', body: { levels }, token });
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).levels, levels);
  const read = await call(`/rooms/${code}/levels`, { token });
  assert.deepEqual((await read.json()).levels, levels);
  const configured = await call(`/rooms/${code}/config`, { method: 'PUT', body: { title: '更新后的周五局', courts: 3 }, token });
  assert.equal(configured.status, 200);
  const state = await configured.json();
  assert.equal(state.room.title, '更新后的周五局');
  assert.equal(state.room.courts, 3);
  assertNoSecrets(state);
});

test('保存等级遇到名单外球友返回明确错误码', async () => {
  const { call } = setup();
  const { code, token } = await createRoom(call);
  const response = await call(`/rooms/${code}/levels`, {
    method: 'PUT',
    body: { levels: { p1: 5, deleted_player: 8 } },
    token,
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { code: 'level_player_not_found' });
});

test('房主排程写入房间隔离的比赛 ID，公开战况包含积分榜和荣誉', async () => {
  const { call } = setup();
  const { state } = await createScheduledRoom(call);
  assert.equal(state.matches.length, 14);
  assert.equal(state.matches.every((match) => match.id.startsWith(`${state.room.roomCode}:`)), true);
  assert.equal(state.room.status, 'active');
  assert.ok(state.room.fairness);
  assert.deepEqual(state.standings.length, 8);
  assertNoSecrets(state);
});

test('裁判认领互斥，其他客户端不能抢占或释放', async () => {
  const { call } = setup();
  const { code, state } = await createScheduledRoom(call);
  const matchId = state.matches[0].id;
  const claimed = await call(`/rooms/${code}/matches/${matchId}/claim`, { method: 'POST', body: { clientId: 'client-aaaa', nickname: '小羽' } });
  assert.equal(claimed.status, 200);
  assert.equal((await claimed.json()).match.refereeClientId, 'client-aaaa');
  const conflict = await call(`/rooms/${code}/matches/${matchId}/claim`, { method: 'POST', body: { clientId: 'client-bbbb' } });
  assert.equal(conflict.status, 409);
  const forbidden = await call(`/rooms/${code}/matches/${matchId}/release`, { method: 'POST', body: { clientId: 'client-bbbb' } });
  assert.equal(forbidden.status, 403);
  const released = await call(`/rooms/${code}/matches/${matchId}/release`, { method: 'POST', body: { clientId: 'client-aaaa' } });
  assert.equal(released.status, 200);
  assert.equal((await released.json()).match.refereeClientId, null);
});

test('交分校验合法比分、版本冲突与完赛后拒绝新交分', async () => {
  const { call } = setup();
  const { code, state } = await createScheduledRoom(call);
  const matchId = state.matches[0].id;
  await call(`/rooms/${code}/matches/${matchId}/claim`, { method: 'POST', body: { clientId: 'client-aaaa' } });
  const invalid = await call(`/rooms/${code}/matches/${matchId}/score`, {
    method: 'POST',
    body: { clientId: 'client-aaaa', expectedVersion: 2, scoreA: 99, scoreB: 0, clientMutationId: 'mutation-invalid' },
  });
  assert.equal(invalid.status, 400);
  const staleBeforeFinish = await call(`/rooms/${code}/matches/${matchId}/score`, {
    method: 'POST',
    body: { clientId: 'client-aaaa', expectedVersion: 1, scoreA: 10, scoreB: 8, clientMutationId: 'mutation-stale01' },
  });
  assert.equal(staleBeforeFinish.status, 409);
  assert.deepEqual(await staleBeforeFinish.json(), { code: 'version_conflict' });
  const body = { clientId: 'client-aaaa', expectedVersion: 2, scoreA: 15, scoreB: 13, clientMutationId: 'mutation-000001' };
  const scored = await call(`/rooms/${code}/matches/${matchId}/score`, { method: 'POST', body });
  assert.equal(scored.status, 200);
  const first = await scored.json();
  const firstMatch = first.matches.find((match) => match.id === matchId);
  assert.equal(firstMatch.status, 'finished');
  assert.equal(firstMatch.winner, 'A');
  assert.equal(firstMatch.version, 3);
  assert.equal(first.standings.reduce((sum, row) => sum + row.wins, 0), 2);
  const stale = await call(`/rooms/${code}/matches/${matchId}/score`, {
    method: 'POST',
    body: { ...body, expectedVersion: 2, clientMutationId: 'mutation-000002', scoreA: 16, scoreB: 14 },
  });
  assert.equal(stale.status, 409);
  assert.deepEqual(await stale.json(), { code: 'match_finished' });
  assertNoSecrets(first);
});

test('云端完赛后同编号交分重试成功且不改写比分和版本', async () => {
  const { call } = setup();
  const { code, state } = await createScheduledRoom(call);
  const matchId = state.matches[0].id;
  const path = `/rooms/${code}/matches/${matchId}`;
  await call(`${path}/claim`, { method: 'POST', body: { clientId: 'client-aaaa' } });
  const body = { clientId: 'client-aaaa', expectedVersion: 2, scoreA: 15, scoreB: 13, clientMutationId: 'mutation-replay1' };
  const scored = await call(`${path}/score`, { method: 'POST', body });
  assert.equal(scored.status, 200);
  const saved = await scored.json();
  assert.equal(saved.matches[0].status, 'finished');
  const forbidden = await call(`${path}/score`, { method: 'POST', body: { ...body, clientId: 'client-bbbb' } });
  assert.equal(forbidden.status, 403);
  const replayed = await call(`${path}/score`, { method: 'POST', body });
  assert.equal(replayed.status, 200);
  assert.deepEqual(await replayed.json(), saved);
  const changed = await call(`${path}/score`, { method: 'POST', body: { ...body, scoreB: 12 } });
  assert.equal(changed.status, 200);
  assert.deepEqual(await changed.json(), saved);
});

test('非执裁者交分 403，撤销恢复未赛且重复操作编号幂等', async () => {
  const { call } = setup();
  const { code, state } = await createScheduledRoom(call);
  const matchId = state.matches[0].id;
  await call(`/rooms/${code}/matches/${matchId}/claim`, { method: 'POST', body: { clientId: 'client-aaaa' } });
  const scoreBody = { clientId: 'client-aaaa', expectedVersion: 2, scoreA: 16, scoreB: 14, clientMutationId: 'mutation-finish1' };
  const forbidden = await call(`/rooms/${code}/matches/${matchId}/score`, { method: 'POST', body: { ...scoreBody, clientId: 'client-bbbb' } });
  assert.equal(forbidden.status, 403);
  const scored = await call(`/rooms/${code}/matches/${matchId}/score`, { method: 'POST', body: scoreBody });
  assert.equal(scored.status, 200);
  const undoBody = { clientId: 'client-aaaa', expectedVersion: 3, clientMutationId: 'mutation-undo001' };
  const undone = await call(`/rooms/${code}/matches/${matchId}/undo`, { method: 'POST', body: undoBody });
  assert.equal(undone.status, 200);
  const match = (await undone.json()).matches.find((item) => item.id === matchId);
  assert.equal(match.scoreA, 0);
  assert.equal(match.scoreB, 0);
  assert.equal(match.winner, null);
  assert.equal(match.status, 'scoring');
  assert.equal(match.version, 4);
  assert.equal(match.lastMutationId, undoBody.clientMutationId);
  const replayed = await call(`/rooms/${code}/matches/${matchId}/undo`, { method: 'POST', body: undoBody });
  assert.equal(replayed.status, 200);
  assert.equal((await replayed.json()).matches.find((item) => item.id === matchId).version, 4);
});

test('已完赛场次禁止非房主认领和任何新交分，房主接管与撤销后可重记', async () => {
  const { call } = setup();
  const { code, token, state } = await createScheduledRoom(call);
  const matchId = state.matches[0].id;
  const finished = await call(`/rooms/${code}/matches/${matchId}/score`, {
    method: 'POST',
    body: { clientId: 'owner-client', expectedVersion: 1, scoreA: 15, scoreB: 13, clientMutationId: 'mutation-finish-owner1' },
    token,
  });
  assert.equal(finished.status, 200);
  const claimed = await call(`/rooms/${code}/matches/${matchId}/claim`, { method: 'POST', body: { clientId: 'client-other' } });
  assert.equal(claimed.status, 409);
  assert.deepEqual(await claimed.json(), { code: 'match_finished' });
  const takeover = await call(`/rooms/${code}/matches/${matchId}/claim`, { method: 'POST', body: { clientId: 'owner-client', nickname: '房主' }, token });
  assert.equal(takeover.status, 200);
  assert.equal((await takeover.json()).match.status, 'finished');
  const rejected = await call(`/rooms/${code}/matches/${matchId}/score`, {
    method: 'POST',
    body: { clientId: 'owner-client', expectedVersion: 3, scoreA: 16, scoreB: 14, clientMutationId: 'mutation-after-finish1' },
    token,
  });
  assert.equal(rejected.status, 409);
  assert.deepEqual(await rejected.json(), { code: 'match_finished' });
  const undone = await call(`/rooms/${code}/matches/${matchId}/undo`, {
    method: 'POST', body: { clientId: 'owner-client', expectedVersion: 3, clientMutationId: 'mutation-owner-undo1' }, token,
  });
  assert.equal(undone.status, 200);
  const rescored = await call(`/rooms/${code}/matches/${matchId}/score`, {
    method: 'POST', body: { clientId: 'owner-client', expectedVersion: 4, scoreA: 16, scoreB: 14, clientMutationId: 'mutation-owner-rescore1' }, token,
  });
  assert.equal(rescored.status, 200);
});

test('核心计分函数在浏览器源码与 Function 镜像中完全一致', () => {
  assert.deepEqual(functionScoring.RULES, webScoring.RULES);
  for (const [a, b] of [[15, 13], [14, 14], [16, 14], [17, 16], [17, 15]]) {
    assert.equal(functionScoring.isValidScore(a, b, webScoring.RULES.R15), webScoring.isValidScore(a, b, webScoring.RULES.R15));
    assert.equal(functionScoring.isGameOver(a, b, webScoring.RULES.R15), webScoring.isGameOver(a, b, webScoring.RULES.R15));
    assert.equal(functionScoring.getWinner(a, b, webScoring.RULES.R15), webScoring.getWinner(a, b, webScoring.RULES.R15));
  }
});

test('核心排程在浏览器源码与 Function 镜像中同种子逐字段一致', () => {
  const input = players.map((player, index) => ({ ...player, level: index % 5 + 3 }));
  const options = { players: input, courts: 2, seed: 20261126, preset: 'balance' };
  assert.deepEqual(functionSchedule(options), webSchedule(options));
});
