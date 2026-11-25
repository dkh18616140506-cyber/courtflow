export const RULES = Object.freeze({
  R15: Object.freeze({ target: 15, winBy: 2, cap: 17, sets: 1 }),
  R21: Object.freeze({ target: 21, winBy: 2, cap: 30, sets: 1 }),
});

export function isValidScore(a, b, rule = RULES.R15) {
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0) return false;
  if (a > rule.cap || b > rule.cap || (a === rule.cap && b === rule.cap)) return false;

  const hi = Math.max(a, b);
  const lo = Math.min(a, b);
  if (hi <= rule.target) return true;
  if (hi === rule.cap) return lo >= rule.cap - rule.winBy;
  return hi - lo <= rule.winBy;
}

export function isGameOver(a, b, rule = RULES.R15) {
  if (!isValidScore(a, b, rule)) return false;
  const hi = Math.max(a, b);
  const diff = Math.abs(a - b);
  if (hi === rule.cap && diff >= 1) return true;
  return hi >= rule.target && diff >= rule.winBy;
}

export function getWinner(a, b, rule = RULES.R15) {
  if (!isGameOver(a, b, rule)) return null;
  return a > b ? 'A' : 'B';
}

export function getPoints(sets, rule = RULES.R15) {
  if (sets === 'A' || sets === 'B') return sets === 'A' ? { A: 2, B: 0 } : { A: 0, B: 2 };
  const results = (Array.isArray(sets) ? sets : [sets]).map((set) => {
    if (Array.isArray(set)) return getWinner(set[0], set[1], rule);
    return getWinner(set?.a ?? set?.scoreA, set?.b ?? set?.scoreB, rule);
  });
  const winsA = results.filter((winner) => winner === 'A').length;
  const winsB = results.filter((winner) => winner === 'B').length;
  const needed = Math.floor(rule.sets / 2) + 1;
  if (winsA < needed && winsB < needed) return { A: 0, B: 0 };
  return winsA > winsB ? { A: 2, B: 0 } : { A: 0, B: 2 };
}

function emptyStanding(player, index) {
  return {
    rank: index + 1,
    playerId: player.id,
    name: player.name,
    gender: player.gender ?? 'U',
    wins: 0,
    losses: 0,
    games: 0,
    winRate: 0,
    points: 0,
    pointsFor: 0,
    pointsAgainst: 0,
    diff: 0,
    joinOrder: player.joinOrder ?? index + 1,
  };
}

export function buildStandings(games, roster, rule = RULES.R15) {
  const rows = roster.map(emptyStanding);
  const byId = new Map(rows.map((row) => [row.playerId, row]));

  for (const game of games) {
    if (game.status !== 'finished' || !isValidScore(game.scoreA, game.scoreB, rule)) continue;
    const winner = getWinner(game.scoreA, game.scoreB, rule);
    if (!winner) continue;
    const teams = [game.teamA ?? [], game.teamB ?? []];
    teams.forEach((team, side) => {
      const won = (side === 0 ? 'A' : 'B') === winner;
      const ownScore = side === 0 ? game.scoreA : game.scoreB;
      const otherScore = side === 0 ? game.scoreB : game.scoreA;
      for (const playerId of team) {
        const row = byId.get(playerId);
        if (!row) continue;
        row.games += 1;
        row.wins += won ? 1 : 0;
        row.losses += won ? 0 : 1;
        row.points += won ? 2 : 0;
        row.pointsFor += ownScore;
        row.pointsAgainst += otherScore;
      }
    });
  }

  for (const row of rows) {
    row.winRate = row.games ? row.wins / row.games : 0;
    row.diff = row.pointsFor - row.pointsAgainst;
  }

  rows.sort((left, right) =>
    Number(right.games > 0) - Number(left.games > 0)
    || right.winRate - left.winRate
    || right.points - left.points
    || right.diff - left.diff
    || right.pointsFor - left.pointsFor
    || left.joinOrder - right.joinOrder,
  );
  rows.forEach((row, index) => { row.rank = index + 1; });
  return rows;
}

export function deriveAwards(games, roster, rule = RULES.R15) {
  const standings = buildStandings(games, roster, rule);
  const played = standings.filter((row) => row.games > 0);
  const closeWins = new Map(roster.map((player) => [player.id, 0]));
  const pairs = new Map();

  for (const game of games) {
    if (game.status !== 'finished' || !isGameOver(game.scoreA, game.scoreB, rule)) continue;
    const winner = getWinner(game.scoreA, game.scoreB, rule);
    const winningTeam = winner === 'A' ? game.teamA ?? [] : game.teamB ?? [];
    if (Math.abs(game.scoreA - game.scoreB) <= 2) {
      for (const playerId of winningTeam) closeWins.set(playerId, (closeWins.get(playerId) ?? 0) + 1);
    }
    for (const team of [game.teamA ?? [], game.teamB ?? []]) {
      if (team.length !== 2) continue;
      const key = [...team].sort().join('|');
      const pair = pairs.get(key) ?? { playerIds: [...team].sort(), games: 0, wins: 0, diff: 0 };
      const isTeamA = (game.teamA ?? []).includes(team[0]);
      const won = (isTeamA && winner === 'A') || (!isTeamA && winner === 'B');
      pair.games += 1;
      pair.wins += won ? 1 : 0;
      pair.diff += (isTeamA ? game.scoreA - game.scoreB : game.scoreB - game.scoreA);
      pairs.set(key, pair);
    }
  }

  const clutchKing = played
    .map((row) => ({ ...row, closeWins: closeWins.get(row.playerId) ?? 0 }))
    .filter((row) => row.closeWins > 0)
    .sort((left, right) => right.closeWins - left.closeWins || left.rank - right.rank)[0] ?? null;
  const goldenPair = [...pairs.values()]
    .map((pair) => ({
      ...pair,
      names: pair.playerIds.map((id) => roster.find((player) => player.id === id)?.name ?? id),
      winRate: pair.wins / pair.games,
    }))
    .sort((left, right) =>
      right.winRate - left.winRate
      || right.diff - left.diff
      || right.wins - left.wins
      || left.playerIds.join('|').localeCompare(right.playerIds.join('|')),
    )[0] ?? null;

  return {
    mvp: played[0] ?? null,
    clutchKing,
    diffKing: [...played].sort((left, right) => right.diff - left.diff || left.rank - right.rank)[0] ?? null,
    goldenPair,
  };
}
