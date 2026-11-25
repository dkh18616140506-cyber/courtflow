import test from 'node:test';
import assert from 'node:assert/strict';
import { generateSchedule, computeFairness, suggestHandicap, mulberry32 } from '../src/core/scheduler.js';
import { createDemoData } from '../src/core/demoData.js';

const cache = new Map();

function makePlayers(count) {
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index + 1}`,
    name: `球友${index + 1}`,
    gender: 'U',
    level: index % 9 + 1,
  }));
}

function getSchedule(count, seed = 1, extra = {}) {
  const key = JSON.stringify([count, seed, extra]);
  if (!cache.has(key)) {
    cache.set(key, generateSchedule({ players: makePlayers(count), seed, courts: count >= 8 ? 2 : 1, ...extra }));
  }
  return cache.get(key);
}

function assertHardInvariants(schedule, players, mode) {
  const counts = new Map(players.map((player) => [player.id, 0]));
  const teamSize = mode === 'doubles' ? 2 : 1;
  for (const game of schedule.games) {
    assert.equal(game.teamA.length, teamSize);
    assert.equal(game.teamB.length, teamSize);
    const participants = [...game.teamA, ...game.teamB];
    assert.equal(new Set(participants).size, teamSize * 2);
    for (const id of participants) counts.set(id, counts.get(id) + 1);
  }
  for (const round of schedule.rounds) {
    const participants = round.games.flatMap((game) => [...game.teamA, ...game.teamB]);
    assert.equal(new Set(participants).size, participants.length, `第 ${round.round} 轮不得重复上场`);
    assert.ok(round.games.length <= 4);
    assert.deepEqual([...round.byes].sort(), players.filter((player) => !participants.includes(player.id)).map((player) => player.id).sort());
  }
  const values = [...counts.values()];
  assert.ok(Math.max(...values) - Math.min(...values) <= 1);
}

test('Mulberry32 同种子序列完全一致', () => {
  const first = mulberry32(2026);
  const second = mulberry32(2026);
  assert.deepEqual(Array.from({ length: 8 }, first), Array.from({ length: 8 }, second));
});

test('双打 4–13 人多种子全部满足合法性、同轮不重人与上场极差不变量', () => {
  for (const count of [4, 5, 6, 7, 8, 9, 10, 11, 12, 13]) {
    for (const seed of [1, 99]) {
      const schedule = getSchedule(count, seed);
      assertHardInvariants(schedule, makePlayers(count), 'doubles');
      assert.equal(schedule.fairness.playCountRange <= 1, true);
    }
  }
});

test('完美可行人数 4/5/8/9/12/13 多种子均收敛至零重复搭档', () => {
  for (const count of [4, 5, 8, 9, 12, 13]) {
    for (const seed of [1, 7, 42]) {
      const schedule = getSchedule(count, seed, { preset: 'rotation' });
      assert.equal(schedule.games.length, count * (count - 1) / 4);
      assert.equal(schedule.fairness.dupPairs, 0, `N=${count}, seed=${seed}`);
      assert.equal(schedule.fairness.summaryTag, '理论最优 · 零重复搭档');
    }
  }
});

test('6 人与 7 人默认排程达到理论重复搭档下界', () => {
  for (const count of [6, 7]) {
    for (const seed of [1, 7, 42]) {
      const schedule = getSchedule(count, seed, { preset: 'rotation' });
      assert.equal(schedule.games.length, count);
      assert.equal(schedule.fairness.dupPairs, schedule.fairness.theoreticalMinDupPairs);
      assertHardInvariants(schedule, makePlayers(count), 'doubles');
    }
  }
});

test('同 seed 输出深度一致，换 seed 对阵改变', () => {
  const players = makePlayers(8);
  const first = generateSchedule({ players, courts: 2, seed: 123 });
  const again = generateSchedule({ players, courts: 2, seed: 123 });
  const changed = generateSchedule({ players, courts: 2, seed: 124 });
  assert.deepEqual(first, again);
  assert.notEqual(first, again);
  assert.notDeepEqual(first.games.map((game) => [game.teamA, game.teamB]), changed.games.map((game) => [game.teamA, game.teamB]));
});

test('四维公平度与实际排阵、轮空及实力差一致', () => {
  const players = makePlayers(5).map((player) => ({ ...player, level: 5 }));
  const games = [1, 2, 3].map((round) => ({
    round,
    teamA: ['p1', 'p2'],
    teamB: ['p3', 'p4'],
  }));
  const fairness = computeFairness(games, players, 'doubles');
  assert.equal(fairness.dupPairs, 4);
  assert.equal(fairness.theoreticalMinDupPairs, 0);
  assert.equal(fairness.playCountRange, 3);
  assert.equal(fairness.consecutiveByes, 2);
  assert.equal(fairness.balanceScore, 100);
  const generated = getSchedule(8, 7);
  assert.deepEqual(generated.fairness, computeFairness(generated.games, makePlayers(8), 'doubles'));
});

test('不整除人数自定义目标场次仍保持合法与均衡', () => {
  const schedule = getSchedule(6, 5, { targetGamesPerPlayer: 1.5 });
  assert.equal(schedule.games.length, 2);
  assertHardInvariants(schedule, makePlayers(6), 'doubles');
});

test('单打转 4 人与 6 人每场两人、同轮无重人且上场均衡', () => {
  for (const count of [4, 6]) {
    const schedule = getSchedule(count, 8, { mode: 'singles', courts: 2 });
    assertHardInvariants(schedule, makePlayers(count), 'singles');
    assert.equal(schedule.games.length, count * (count - 1) / 2);
    assert.equal(schedule.fairness.dupPairs, 0);
  }
});

test('建议让分仅返回温和整数参考', () => {
  const players = [
    { id: 'a', level: 9 }, { id: 'b', level: 9 },
    { id: 'c', level: 1 }, { id: 'd', level: 1 },
  ];
  assert.equal(suggestHandicap(['a', 'b'], ['c', 'd'], players), 3);
  assert.equal(suggestHandicap(['a'], ['c'], players), 3);
  assert.equal(suggestHandicap(['a', 'b'], ['a', 'b'], players), 0);
});

test('内置 8 人示例含 14 场零重复对阵、3 场完赛及 16:14 胶着局', () => {
  const demo = createDemoData();
  assert.equal(demo.players.length, 8);
  assert.equal(demo.courts, 2);
  assert.equal(demo.games.length, 14);
  assert.equal(demo.fairness.dupPairs, 0);
  assert.equal(demo.games.filter((game) => game.status === 'finished').length, 3);
  assert.equal(demo.games.slice(3).every((game) => game.status === 'pending'), true);
  assert.ok(demo.games.some((game) => game.scoreA === 16 && game.scoreB === 14));
});
