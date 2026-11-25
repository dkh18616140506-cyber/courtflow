export const AVATAR_COLORS = Object.freeze(['#B9E7DD', '#FFD5C5', '#CDE0F7', '#F7DFA9', '#D9E4BC', '#E5D5EF', '#C8E6E8', '#F4CBD3']);

export function stableHash(value) {
  let hash = 2166136261;
  for (const character of String(value)) {
    hash ^= character.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function avatarColor(name) {
  return AVATAR_COLORS[stableHash(String(name).trim()) % AVATAR_COLORS.length];
}

export function formatNumber(value) {
  if (!Number.isFinite(Number(value))) return '0';
  return String(Number(Number(value).toFixed(1)));
}

export function formatPercent(value) {
  if (!Number.isFinite(Number(value))) return '0%';
  return `${formatNumber(Math.round(Number(value) * 1000) / 10)}%`;
}

export function formatDiff(value) {
  const number = Number(value) || 0;
  return number > 0 ? `+${formatNumber(number)}` : formatNumber(number);
}

export function ruleLabel(rule, separator = ' · ') {
  return `${rule.target}分制${separator}${rule.target - 1}平追${rule.winBy}${separator}${rule.cap}封顶`;
}

export function parseRoomQuery(search) {
  const code = new URLSearchParams(search).get('room');
  return /^\d{4}$/.test(code ?? '') ? code : null;
}

export function getSessionOptions(playerCount) {
  if (![6, 7, 10, 11].includes(playerCount)) return [];
  return [
    { targetGamesPerPlayer: 3, duration: '约 1 小时', label: '轻量局' },
    { targetGamesPerPlayer: 4, duration: '约 1.5 小时', label: '推荐局' },
    { targetGamesPerPlayer: 6, duration: '约 2 小时', label: '尽兴局' },
  ];
}

function awardName(award) {
  return award?.name ?? award?.names?.join(' × ') ?? '待产生';
}

export function formatTextReport(state) {
  const { room, standings, awards } = state;
  const fairness = room.fairness ?? {};
  const lines = [
    `羽球局主 · ${room.title}`,
    `房间 #${room.roomCode} · ${room.mode === 'singles' ? '单打转' : '双打多人转'} · ${ruleLabel(room.scoreRule, ' / ')}`,
    `公平度：重复搭档 ${fairness.dupPairs ?? 0} 对｜上场极差 ${fairness.playCountRange ?? 0} 场｜连续轮空 ${fairness.consecutiveByes ?? 0} 次｜均衡 ${fairness.balanceScore ?? 0} 分`,
    '',
    `MVP：${awardName(awards.mvp)}`,
    `铁血翻盘王：${awardName(awards.clutchKing)}`,
    `净胜分之王：${awardName(awards.diffKing)}`,
    `黄金搭档：${awardName(awards.goldenPair)}`,
    '',
    '完整积分榜',
    ...standings.map((row) => `${row.rank}. ${row.name}｜${row.wins}胜${row.losses}负｜胜率 ${formatPercent(row.winRate)}｜净胜 ${formatDiff(row.diff)}｜${row.points} 分`),
    '',
    '由 CourtFlow 公平排阵与赛后战报生成',
  ];
  return lines.join('\n');
}
