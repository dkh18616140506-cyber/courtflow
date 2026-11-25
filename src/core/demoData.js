import { RULES, getWinner } from './scoring.js';
import { generateSchedule } from './scheduler.js';

export const DEMO_PLAYERS = Object.freeze([
  { id: 'p1', name: '林羽', gender: 'M', level: 7, joinOrder: 1 },
  { id: 'p2', name: '陈晨', gender: 'M', level: 6, joinOrder: 2 },
  { id: 'p3', name: '苏婉', gender: 'F', level: 7, joinOrder: 3 },
  { id: 'p4', name: '阿杰', gender: 'M', level: 5, joinOrder: 4 },
  { id: 'p5', name: '周宁', gender: 'F', level: 6, joinOrder: 5 },
  { id: 'p6', name: '许晴', gender: 'F', level: 5, joinOrder: 6 },
  { id: 'p7', name: '赵可', gender: 'U', level: 6, joinOrder: 7 },
  { id: 'p8', name: '何远', gender: 'M', level: 5, joinOrder: 8 },
].map((player) => Object.freeze(player)));

export function createDemoData() {
  const players = DEMO_PLAYERS.map((player) => ({ ...player }));
  const schedule = generateSchedule({ players, courts: 2, preset: 'rotation', seed: 20261126 });
  const scores = [[15, 11], [16, 14], [12, 15]];
  const games = schedule.games.map((game, index) => {
    if (index >= scores.length) return { ...game };
    const [scoreA, scoreB] = scores[index];
    return { ...game, scoreA, scoreB, status: 'finished', winner: getWinner(scoreA, scoreB, RULES.R15) };
  });
  return {
    title: '高校社团周五 8 人局',
    players,
    mode: 'doubles',
    courts: 2,
    rule: { ...RULES.R15 },
    preset: 'rotation',
    seed: 20261126,
    games,
    rounds: schedule.rounds.map((round) => ({
      ...round,
      games: round.games.map((game) => games.find((item) => item.id === game.id)),
    })),
    fairness: schedule.fairness,
  };
}
