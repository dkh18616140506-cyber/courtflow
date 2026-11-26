export const AVATAR_COLORS = Object.freeze(['#B9E7DD', '#FFD5C5', '#CDE0F7', '#F7DFA9', '#D9E4BC', '#E5D5EF', '#C8E6E8', '#F4CBD3']);

export function friendlyError(error) {
  const messages = {
    room_not_found: '没有找到这个房间，请核对 4 位房间号。',
    match_not_found: '没有找到这场对阵，请刷新房间后再试。',
    owner_required: '只有房主可以执行这个操作，请联系房主。',
    version_conflict: '房间刚有新变化，本次操作未完成，请刷新后再试。',
    match_already_claimed: '这场已有球友执裁，请选择其他场次。',
    referee_required: '你不是本场裁判，请先认领裁判再计分。',
    invalid_room_config: '请检查名单、场地与赛制是否填写完整。',
    invalid_schedule_config: '当前名单无法生成对阵，请检查人数、赛制和场地后再试。',
    invalid_levels: '实力等级需要是 1 到 9 的整数，请检查后重试。',
    level_player_not_found: '等级名单里有已删除的球友，请刷新名单后再保存。',
    invalid_client: '本次设备信息不完整，请刷新页面后重试。',
    invalid_score: '这个比分不符合当前计分规则，请核对后再提交。',
    invalid_score_request: '比分信息不完整，请刷新本场对阵后重新提交。',
    invalid_undo_request: '撤销信息不完整，请刷新本场对阵后重试。',
    mutation_conflict: '这次比分与云端已保存的内容不一致，请核对后再试。',
    match_not_finished: '本场尚未完赛，暂时不能撤销比分。',
    match_finished: '本场已完赛，如需改判请房主先撤销本场比分。',
    invalid_room_code: '房间号应是 4 位数字，请核对后再试。',
    invalid_json: '提交内容无法识别，请刷新页面后重试。',
    invalid_input: '提交内容不完整，请检查后重试。',
    payload_too_large: '提交内容过多，请减少名单或文字后重试。',
    room_code_unavailable: '暂时分不到新的房间号，请稍后再试。',
    database_unavailable: '云端暂时无法保存，本次操作未完成，请稍后重试。',
    not_found: '没有找到这个入口，请返回首页后重试。',
    cloud_unavailable: '网络不通，暂时进不了房间，请检查网络后重试。',
    cloud_request_failed: '云端没有正常回应，本次操作未完成，请稍后重试。',
    BOT_DETECTED: '云端把这次访问当成了自动化工具，请直接用手机浏览器或微信打开链接再试。',
  };
  return messages[error?.message] ?? '网络连接失败或超时，本次操作未完成，请检查网络后重试。';
}

export function pickPlayerLevels(players, levels) {
  return Object.fromEntries(players.map((player) => [player.id, levels[player.id] ?? 5]));
}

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
