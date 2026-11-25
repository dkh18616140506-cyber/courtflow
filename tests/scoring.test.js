import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RULES,
  isValidScore,
  isGameOver,
  getWinner,
  getPoints,
  buildStandings,
  deriveAwards,
} from '../src/core/scoring.js';

test('规则预设严格固定为 15/17 与 21/30 单局制', () => {
  assert.deepEqual(RULES.R15, { target: 15, winBy: 2, cap: 17, sets: 1 });
  assert.deepEqual(RULES.R21, { target: 21, winBy: 2, cap: 30, sets: 1 });
});

test('15 分制合法终局、追分与封顶边界', () => {
  for (const [a, b] of [[15, 0], [15, 13], [16, 14], [17, 15], [17, 16]]) {
    assert.equal(isValidScore(a, b, RULES.R15), true, `${a}:${b} 应合法`);
    assert.equal(isGameOver(a, b, RULES.R15), true, `${a}:${b} 应结束`);
    assert.equal(getWinner(a, b, RULES.R15), 'A');
    assert.equal(getWinner(b, a, RULES.R15), 'B');
  }
  for (const [a, b] of [[15, 14], [14, 14], [16, 15], [16, 16]]) {
    assert.equal(isGameOver(a, b, RULES.R15), false, `${a}:${b} 不应结束`);
    assert.equal(getWinner(a, b, RULES.R15), null);
  }
});

test('15 分制拒绝负数、超顶及越过既有终局的比分', () => {
  for (const [a, b] of [[-1, 5], [18, 16], [16, 10], [17, 12], [17, 17], [15.5, 12]]) {
    assert.equal(isValidScore(a, b, RULES.R15), false, `${a}:${b} 应非法`);
    assert.equal(isGameOver(a, b, RULES.R15), false);
  }
  assert.equal(isValidScore(17, 15, RULES.R15), true);
  assert.equal(isValidScore(16, 16, RULES.R15), true);
});

test('21 分制追分与 30 分封顶边界', () => {
  for (const [a, b] of [[21, 19], [22, 20], [30, 29]]) {
    assert.equal(isGameOver(a, b, RULES.R21), true);
    assert.equal(getWinner(a, b, RULES.R21), 'A');
  }
  for (const [a, b] of [[21, 20], [29, 29]]) {
    assert.equal(isGameOver(a, b, RULES.R21), false);
  }
  for (const [a, b] of [[31, 29], [25, 10]]) {
    assert.equal(isValidScore(a, b, RULES.R21), false);
  }
});

test('单局胜方得 2 分，未结束不得分', () => {
  assert.deepEqual(getPoints([[15, 13]], RULES.R15), { A: 2, B: 0 });
  assert.deepEqual(getPoints([{ scoreA: 16, scoreB: 14 }], RULES.R15), { A: 2, B: 0 });
  assert.deepEqual(getPoints([[15, 14]], RULES.R15), { A: 0, B: 0 });
});

const roster = Array.from({ length: 7 }, (_, index) => ({
  id: `p${index + 1}`,
  name: `球员${index + 1}`,
  gender: index % 2 ? 'F' : 'M',
  joinOrder: index + 1,
}));

const awardGames = [
  { teamA: ['p1', 'p2'], teamB: ['p3', 'p4'], scoreA: 16, scoreB: 14, status: 'finished' },
  { teamA: ['p1', 'p2'], teamB: ['p5', 'p6'], scoreA: 15, scoreB: 10, status: 'finished' },
  { teamA: ['p3', 'p4'], teamB: ['p5', 'p6'], scoreA: 15, scoreB: 13, status: 'finished' },
  { teamA: ['p3', 'p4'], teamB: ['p5', 'p6'], scoreA: 17, scoreB: 16, status: 'finished' },
  { teamA: ['p5', 'p6'], teamB: ['p1', 'p2'], scoreA: 15, scoreB: 0, status: 'pending' },
  { teamA: ['p5', 'p6'], teamB: ['p1', 'p2'], scoreA: 15, scoreB: 0, status: 'scoring' },
];

test('积分榜只计合法完赛场次，零场次球员置后并遵守排序优先级', () => {
  const standings = buildStandings(awardGames, roster, RULES.R15);
  assert.deepEqual(standings.slice(0, 2).map((row) => row.playerId), ['p1', 'p2']);
  assert.equal(standings[0].winRate, 1);
  assert.equal(standings[0].points, 4);
  assert.equal(standings[0].diff, 7);
  assert.deepEqual(standings.slice(2, 4).map((row) => row.playerId), ['p3', 'p4']);
  assert.equal(standings[2].games, 3);
  assert.equal(standings[2].wins, 2);
  assert.equal(standings.at(-1).playerId, 'p7');
  assert.equal(standings.at(-1).games, 0);
  assert.deepEqual(standings.map((row) => row.rank), [1, 2, 3, 4, 5, 6, 7]);
});

test('胜率优先于总积分，净胜分与总得分依次破同分', () => {
  const players = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id, index) => ({ id, name: id, joinOrder: index + 1 }));
  const games = [
    { teamA: ['a'], teamB: ['c'], scoreA: 15, scoreB: 13, status: 'finished' },
    { teamA: ['b'], teamB: ['d'], scoreA: 16, scoreB: 14, status: 'finished' },
  ];
  const singles = buildStandings(games, players, RULES.R15);
  assert.equal(singles[0].playerId, 'b');
  assert.equal(singles[1].playerId, 'a');
});

test('MVP、铁血翻盘王、净胜分之王与黄金搭档派生正确', () => {
  const awards = deriveAwards(awardGames, roster, RULES.R15);
  assert.equal(awards.mvp.playerId, 'p1');
  assert.equal(awards.clutchKing.playerId, 'p3');
  assert.equal(awards.clutchKing.closeWins, 2);
  assert.equal(awards.diffKing.playerId, 'p1');
  assert.deepEqual(awards.goldenPair.playerIds, ['p1', 'p2']);
  assert.equal(awards.goldenPair.winRate, 1);
  assert.equal(awards.goldenPair.diff, 7);
});
