import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AVATAR_COLORS,
  stableHash,
  avatarColor,
  formatNumber,
  formatPercent,
  formatDiff,
  ruleLabel,
  parseRoomQuery,
  getSessionOptions,
  formatTextReport,
  friendlyError,
  pickPlayerLevels,
} from '../src/ui/helpers.js';
import { RULES } from '../src/core/scoring.js';

test('平台拦截与后端错误码均转换为用户可理解的中文提示', () => {
  assert.match(friendlyError(new Error('BOT_DETECTED')), /手机浏览器或微信/);
  assert.match(friendlyError(new Error('level_player_not_found')), /已删除的球友/);
  assert.equal(friendlyError(new Error('match_finished')), '本场已完赛，如需改判请房主先撤销本场比分。');
  for (const code of ['database_unavailable', 'room_not_found', 'match_not_found', 'owner_required', 'payload_too_large', 'invalid_json', 'invalid_input', 'invalid_room_config', 'room_code_unavailable', 'version_conflict', 'invalid_levels', 'invalid_schedule_config', 'invalid_client', 'match_already_claimed', 'referee_required', 'invalid_score_request', 'invalid_score', 'mutation_conflict', 'invalid_undo_request', 'match_not_finished', 'invalid_room_code', 'not_found']) {
    assert.doesNotMatch(friendlyError(new Error(code)), new RegExp(code));
  }
});

test('建房前等级只保留当前名单内球友并补齐默认值', () => {
  const currentPlayers = [{ id: 'p1' }, { id: 'p3' }];
  assert.deepEqual(pickPlayerLevels(currentPlayers, { p1: 8, p2: 9, p3: 2 }), { p1: 8, p3: 2 });
  assert.deepEqual(pickPlayerLevels([{ id: 'p4' }], { p2: 9 }), { p4: 5 });
});

test('姓名稳定哈希与头像纯色可复现且始终使用内置色板', () => {
  assert.equal(stableHash('林羽'), stableHash('林羽'));
  assert.notEqual(stableHash('林羽'), stableHash('陈晨'));
  assert.equal(avatarColor('林羽'), avatarColor('林羽'));
  assert.ok(AVATAR_COLORS.includes(avatarColor('林羽')));
  assert.equal(AVATAR_COLORS.every((color) => /^#[0-9A-F]{6}$/.test(color)), true);
});

test('数字与胜率格式化去掉无意义 .0', () => {
  assert.equal(formatNumber(2), '2');
  assert.equal(formatNumber(2.25), '2.3');
  assert.equal(formatPercent(1), '100%');
  assert.equal(formatPercent(0.5), '50%');
  assert.equal(formatPercent(2 / 3), '66.7%');
  assert.equal(formatDiff(4), '+4');
  assert.equal(formatDiff(-2), '-2');
  assert.equal(formatDiff(0), '0');
});

test('规则文案准确表达 14/20 平追分与封顶', () => {
  assert.equal(ruleLabel(RULES.R15), '15分制 · 14平追2 · 17封顶');
  assert.equal(ruleLabel(RULES.R21, ' / '), '21分制 / 20平追2 / 30封顶');
});

test('URL 房间参数仅接受完整 4 位数字', () => {
  assert.equal(parseRoomQuery('?room=0763'), '0763');
  assert.equal(parseRoomQuery('?foo=1&room=1234'), '1234');
  assert.equal(parseRoomQuery('?room=123'), null);
  assert.equal(parseRoomQuery('?room=abcd'), null);
  assert.equal(parseRoomQuery(''), null);
});

test('不整除人数提供 1/1.5/2 小时三档推荐，其余不打扰', () => {
  for (const count of [6, 7, 10, 11]) {
    const options = getSessionOptions(count);
    assert.deepEqual(options.map((option) => option.duration), ['约 1 小时', '约 1.5 小时', '约 2 小时']);
    assert.deepEqual(options.map((option) => option.targetGamesPerPlayer), [3, 4, 6]);
  }
  assert.deepEqual(getSessionOptions(8), []);
});

test('文字战报包含荣誉、公平度与完整排名且不包含隐藏等级', () => {
  const state = {
    room: {
      title: '周五测试局', roomCode: '1234', mode: 'doubles', scoreRule: RULES.R15,
      fairness: { dupPairs: 0, playCountRange: 0, consecutiveByes: 0, balanceScore: 100 },
      players: [{ id: 'p1', name: '林羽', level: 9 }, { id: 'p2', name: '陈晨' }],
    },
    matches: [],
    awards: {
      mvp: { name: '林羽' }, clutchKing: { name: '林羽' }, diffKing: { name: '陈晨' },
      goldenPair: { names: ['林羽', '陈晨'] },
    },
    standings: [
      { rank: 1, name: '林羽', wins: 2, losses: 0, winRate: 1, diff: 8, points: 4 },
      { rank: 2, name: '陈晨', wins: 0, losses: 2, winRate: 0, diff: -8, points: 0 },
    ],
  };
  const report = formatTextReport(state);
  assert.match(report, /MVP：林羽/);
  assert.match(report, /黄金搭档：林羽 × 陈晨/);
  assert.match(report, /1\. 林羽｜2胜0负｜胜率 100%｜净胜 \+8｜4 分/);
  assert.match(report, /2\. 陈晨｜0胜2负/);
  assert.equal(report.includes('level'), false);
  assert.equal(report.includes('9 级'), false);
});
