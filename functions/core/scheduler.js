const PRESETS = new Set(['balance', 'rotation', 'random']);

export function mulberry32(seed) {
  let value = Number(seed) >>> 0;
  return function random() {
    value += 0x6D2B79F5;
    let result = value;
    result = Math.imul(result ^ (result >>> 15), result | 1);
    result ^= result + Math.imul(result ^ (result >>> 7), result | 61);
    return ((result ^ (result >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(values, random) {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

function pairKey(a, b) {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function combinations(values, size) {
  const output = [];
  const visit = (start, selected) => {
    if (selected.length === size) {
      output.push([...selected]);
      return;
    }
    for (let index = start; index <= values.length - (size - selected.length); index += 1) {
      selected.push(values[index]);
      visit(index + 1, selected);
      selected.pop();
    }
  };
  visit(0, []);
  return output;
}

function pairings(players) {
  const [a, b, c, d] = players;
  return [
    { teamA: [a, b], teamB: [c, d] },
    { teamA: [a, c], teamB: [b, d] },
    { teamA: [a, d], teamB: [b, c] },
  ];
}

function resolveLevel(player, levels) {
  if (typeof player === 'object' && player !== null) return player.level ?? 5;
  return levels.get(player) ?? 5;
}

export function suggestHandicap(teamA, teamB, players = []) {
  const levels = new Map(players.map((player) => [player.id, player.level ?? 5]));
  const average = (team) => team.reduce((sum, player) => sum + resolveLevel(player, levels), 0) / Math.max(1, team.length);
  const difference = Math.abs(average(teamA) - average(teamB));
  return Math.min(3, Math.floor(difference / 2));
}

function roundByes(round, playerCount) {
  const playing = new Set(round.flatMap((game) => [...game.teamA, ...game.teamB]));
  return Array.from({ length: playerCount }, (_, player) => player).filter((player) => !playing.has(player));
}

function buildExactRounds(playerCount, courts, random) {
  const size = playerCount % 2 === 0 ? playerCount : playerCount + 1;
  const dummy = playerCount;
  let circle = shuffle(Array.from({ length: size }, (_, index) => index), random);
  const logicalRounds = [];

  for (let roundIndex = 0; roundIndex < size - 1; roundIndex += 1) {
    const partners = [];
    for (let index = 0; index < size / 2; index += 1) {
      const a = circle[index];
      const b = circle[size - 1 - index];
      if (a !== dummy && b !== dummy) partners.push([a, b]);
    }
    const mixed = shuffle(partners, random);
    const games = [];
    for (let index = 0; index < mixed.length; index += 2) {
      games.push({ teamA: [...mixed[index]], teamB: [...mixed[index + 1]] });
    }
    logicalRounds.push(games);
    circle = [circle[0], circle[size - 1], ...circle.slice(1, size - 1)];
  }

  const rounds = [];
  for (const logicalRound of logicalRounds) {
    for (let index = 0; index < logicalRound.length; index += courts) {
      rounds.push(logicalRound.slice(index, index + courts).map((game) => ({
        teamA: [...game.teamA], teamB: [...game.teamB],
      })));
    }
  }
  return rounds;
}

function buildGreedyRounds(playerCount, courts, totalGames, mode, preset, levels, random) {
  const teamSize = mode === 'doubles' ? 2 : 1;
  const gameSize = teamSize * 2;
  const rounds = [];
  const plays = Array(playerCount).fill(0);
  const partnerCounts = new Map();
  let created = 0;

  while (created < totalGames) {
    const round = [];
    let available = Array.from({ length: playerCount }, (_, index) => index);
    while (available.length >= gameSize && round.length < courts && created < totalGames) {
      let best = null;
      let bestCost = Infinity;
      for (const selected of combinations(available, gameSize)) {
        const candidates = mode === 'doubles'
          ? pairings(selected)
          : [{ teamA: [selected[0]], teamB: [selected[1]] }];
        for (const candidate of candidates) {
          const playCost = selected.reduce((sum, player) => sum + plays[player] ** 2, 0) * 1000;
          let duplicateCost = 0;
          if (mode === 'doubles') {
            for (const team of [candidate.teamA, candidate.teamB]) {
              duplicateCost += (partnerCounts.get(pairKey(team[0], team[1])) ?? 0) * 100000;
            }
          }
          const levelA = candidate.teamA.reduce((sum, player) => sum + levels[player], 0);
          const levelB = candidate.teamB.reduce((sum, player) => sum + levels[player], 0);
          const balanceWeight = preset === 'balance' ? 30 : preset === 'rotation' ? 3 : 0;
          const cost = playCost + duplicateCost + Math.abs(levelA - levelB) * balanceWeight + random();
          if (cost < bestCost) {
            bestCost = cost;
            best = candidate;
          }
        }
      }
      round.push({ teamA: [...best.teamA], teamB: [...best.teamB] });
      const used = new Set([...best.teamA, ...best.teamB]);
      for (const player of used) plays[player] += 1;
      if (mode === 'doubles') {
        for (const team of [best.teamA, best.teamB]) {
          const key = pairKey(team[0], team[1]);
          partnerCounts.set(key, (partnerCounts.get(key) ?? 0) + 1);
        }
      }
      available = available.filter((player) => !used.has(player));
      created += 1;
    }
    rounds.push(round);
  }
  return rounds;
}

function scheduleCost(rounds, playerCount, mode, preset, levels) {
  const games = rounds.flat();
  const plays = Array(playerCount).fill(0);
  const partners = new Map();
  const opponents = new Map();
  let balanceDiff = 0;
  let consecutiveByes = 0;
  const wasBye = Array(playerCount).fill(false);

  for (const round of rounds) {
    const byes = new Set(roundByes(round, playerCount));
    for (let player = 0; player < playerCount; player += 1) {
      if (byes.has(player) && wasBye[player]) consecutiveByes += 1;
      wasBye[player] = byes.has(player);
    }
  }

  for (const game of games) {
    for (const player of [...game.teamA, ...game.teamB]) plays[player] += 1;
    const levelA = game.teamA.reduce((sum, player) => sum + levels[player], 0);
    const levelB = game.teamB.reduce((sum, player) => sum + levels[player], 0);
    balanceDiff += Math.abs(levelA - levelB);
    if (mode === 'doubles') {
      for (const team of [game.teamA, game.teamB]) {
        const key = pairKey(team[0], team[1]);
        partners.set(key, (partners.get(key) ?? 0) + 1);
      }
    }
    for (const a of game.teamA) {
      for (const b of game.teamB) {
        const key = pairKey(a, b);
        opponents.set(key, (opponents.get(key) ?? 0) + 1);
      }
    }
  }

  const duplicateCost = [...partners.values()].reduce((sum, count) => sum + Math.max(0, count - 1) ** 2, 0);
  const opponentCost = [...opponents.values()].reduce((sum, count) => sum + Math.max(0, count - 1), 0);
  const average = games.length * (mode === 'doubles' ? 4 : 2) / playerCount;
  const variance = plays.reduce((sum, count) => sum + (count - average) ** 2, 0) / playerCount;
  const range = Math.max(...plays) - Math.min(...plays);
  const duplicateWeight = preset === 'random' ? 300000 : 1000000;
  const balanceWeight = preset === 'balance' ? 35 : preset === 'rotation' ? 2 : 0;
  const opponentWeight = preset === 'random' ? 0 : 5;
  return duplicateCost * duplicateWeight
    + range * 100000
    + variance * 3000
    + consecutiveByes * 500
    + balanceDiff * balanceWeight
    + opponentCost * opponentWeight;
}

function cloneRounds(rounds) {
  return rounds.map((round) => round.map((game) => ({ teamA: [...game.teamA], teamB: [...game.teamB] })));
}

function anneal(initial, playerCount, mode, preset, levels, random) {
  let current = cloneRounds(initial);
  let currentCost = scheduleCost(current, playerCount, mode, preset, levels);
  let best = cloneRounds(current);
  let bestCost = currentCost;
  const iterations = playerCount >= 12 ? 20000 : playerCount >= 10 ? 14000 : playerCount >= 6 ? 9000 : 6000;
  const flat = () => current.flatMap((round, roundIndex) => round.map((game, gameIndex) => ({ game, gameIndex, roundIndex })));

  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const games = flat();
    if (!games.length) break;
    const previous = cloneRounds(current);
    const previousCost = currentCost;
    const choice = random();
    const first = games[Math.floor(random() * games.length)];

    if (choice < 0.5 && games.length > 1) {
      let second = games[Math.floor(random() * games.length)];
      let guard = 0;
      while (second.roundIndex === first.roundIndex && guard < 8) {
        second = games[Math.floor(random() * games.length)];
        guard += 1;
      }
      if (second.roundIndex === first.roundIndex) continue;
      const firstTeam = random() < 0.5 ? 'teamA' : 'teamB';
      const secondTeam = random() < 0.5 ? 'teamA' : 'teamB';
      const firstIndex = Math.floor(random() * first.game[firstTeam].length);
      const secondIndex = Math.floor(random() * second.game[secondTeam].length);
      const firstPlayer = first.game[firstTeam][firstIndex];
      const secondPlayer = second.game[secondTeam][secondIndex];
      const firstParticipants = [...first.game.teamA, ...first.game.teamB];
      const secondParticipants = [...second.game.teamA, ...second.game.teamB];
      const firstRoundOthers = current[first.roundIndex].filter((game) => game !== first.game).flatMap((game) => [...game.teamA, ...game.teamB]);
      const secondRoundOthers = current[second.roundIndex].filter((game) => game !== second.game).flatMap((game) => [...game.teamA, ...game.teamB]);
      if (firstParticipants.includes(secondPlayer) || secondParticipants.includes(firstPlayer)
        || firstRoundOthers.includes(secondPlayer) || secondRoundOthers.includes(firstPlayer)) continue;
      [first.game[firstTeam][firstIndex], second.game[secondTeam][secondIndex]] = [secondPlayer, firstPlayer];
    } else if (choice < 0.75 && mode === 'doubles') {
      const players = shuffle([...first.game.teamA, ...first.game.teamB], random);
      const next = pairings(players)[Math.floor(random() * 3)];
      first.game.teamA = next.teamA;
      first.game.teamB = next.teamB;
    } else {
      const byes = roundByes(current[first.roundIndex], playerCount);
      if (!byes.length) continue;
      const team = random() < 0.5 ? 'teamA' : 'teamB';
      const index = Math.floor(random() * first.game[team].length);
      const bye = byes[Math.floor(random() * byes.length)];
      first.game[team][index] = bye;
    }

    const nextCost = scheduleCost(current, playerCount, mode, preset, levels);
    const progress = iteration / iterations;
    const temperature = Math.max(0.05, 180000 * (1 - progress) ** 3);
    if (nextCost <= currentCost || random() < Math.exp((currentCost - nextCost) / temperature)) {
      currentCost = nextCost;
      if (nextCost < bestCost) {
        bestCost = nextCost;
        best = cloneRounds(current);
      }
    } else {
      current = previous;
      currentCost = previousCost;
    }
  }
  return best;
}

function defaultGames(playerCount, mode) {
  if (mode === 'singles') return playerCount * (playerCount - 1) / 2;
  if ([4, 5, 8, 9, 12, 13].includes(playerCount)) return playerCount * (playerCount - 1) / 4;
  return playerCount;
}

export function computeFairness(games, players, mode = 'doubles') {
  const playCounts = new Map(players.map((player) => [player.id, 0]));
  const levels = new Map(players.map((player) => [player.id, player.level ?? 5]));
  const partners = new Map();
  let balanceTotal = 0;

  for (const game of games) {
    for (const playerId of [...game.teamA, ...game.teamB]) {
      playCounts.set(playerId, (playCounts.get(playerId) ?? 0) + 1);
    }
    if (mode === 'doubles') {
      for (const team of [game.teamA, game.teamB]) {
        const key = pairKey(team[0], team[1]);
        partners.set(key, (partners.get(key) ?? 0) + 1);
      }
    }
    const levelA = game.teamA.reduce((sum, id) => sum + (levels.get(id) ?? 5), 0);
    const levelB = game.teamB.reduce((sum, id) => sum + (levels.get(id) ?? 5), 0);
    const maximumDiff = (mode === 'doubles' ? 2 : 1) * 8;
    balanceTotal += Math.max(0, 100 * (1 - Math.abs(levelA - levelB) / maximumDiff));
  }

  const roundNumbers = [...new Set(games.map((game) => game.round))].sort((a, b) => a - b);
  let consecutiveByes = 0;
  const previousBye = new Map(players.map((player) => [player.id, false]));
  for (const round of roundNumbers) {
    const playing = new Set(games.filter((game) => game.round === round).flatMap((game) => [...game.teamA, ...game.teamB]));
    for (const player of players) {
      const isBye = !playing.has(player.id);
      if (isBye && previousBye.get(player.id)) consecutiveByes += 1;
      previousBye.set(player.id, isBye);
    }
  }

  const counts = [...playCounts.values()];
  const playCountRange = counts.length ? Math.max(...counts) - Math.min(...counts) : 0;
  const dupPairs = [...partners.values()].reduce((sum, count) => sum + Math.max(0, count - 1), 0);
  const uniquePartners = players.length * (players.length - 1) / 2;
  const theoreticalMinDupPairs = mode === 'doubles' ? Math.max(0, games.length * 2 - uniquePartners) : 0;
  const balanceScore = games.length ? Math.round(balanceTotal / games.length) : 100;
  let summaryTag = '可继续优化轮转';
  if (dupPairs === 0 && playCountRange <= 1) summaryTag = '理论最优 · 零重复搭档';
  else if (dupPairs === theoreticalMinDupPairs && playCountRange <= 1) summaryTag = '理论最优 · 公平轮转';
  else if (playCountRange <= 1 && balanceScore >= 85) summaryTag = '高均衡方案';

  return { dupPairs, theoreticalMinDupPairs, playCountRange, consecutiveByes, balanceScore, summaryTag };
}

export function generateSchedule(options) {
  const {
    players,
    mode = 'doubles',
    courts = 1,
    preset = 'rotation',
    seed = 20261126,
    targetGamesPerPlayer,
  } = options ?? {};
  if (!Array.isArray(players)) throw new TypeError('players 必须是数组');
  const validCount = mode === 'doubles' ? players.length >= 4 && players.length <= 13 : players.length >= 2 && players.length <= 12;
  if (!['doubles', 'singles'].includes(mode) || !validCount) throw new RangeError('人数或赛制不受支持');
  if (!Number.isInteger(courts) || courts < 1 || courts > 4) throw new RangeError('场地数必须为 1–4');
  if (!PRESETS.has(preset)) throw new RangeError('未知排程策略');
  if (!Number.isFinite(seed)) throw new TypeError('seed 必须为有限数字');
  if (targetGamesPerPlayer !== undefined && (!Number.isFinite(targetGamesPerPlayer) || targetGamesPerPlayer <= 0)) {
    throw new RangeError('targetGamesPerPlayer 必须为正数');
  }

  const random = mulberry32(seed);
  const levels = players.map((player) => player.level ?? 5);
  const gameSize = mode === 'doubles' ? 4 : 2;
  const activeCourts = Math.min(courts, Math.floor(players.length / gameSize));
  const totalGames = targetGamesPerPlayer === undefined
    ? defaultGames(players.length, mode)
    : Math.max(1, Math.round(players.length * targetGamesPerPlayer / gameSize));
  const isPerfectRotation = mode === 'doubles'
    && [4, 5, 8, 9, 12, 13].includes(players.length)
    && totalGames === defaultGames(players.length, mode);
  const initial = isPerfectRotation
    ? buildExactRounds(players.length, activeCourts, random)
    : buildGreedyRounds(players.length, activeCourts, totalGames, mode, preset, levels, random);
  const optimized = anneal(initial, players.length, mode, preset, levels, random);

  const games = [];
  const rounds = optimized.map((round, roundIndex) => {
    const roundNumber = roundIndex + 1;
    const roundGames = round.map((game, courtIndex) => {
      const mapped = {
        id: `m-r${roundNumber}-c${courtIndex + 1}`,
        round: roundNumber,
        court: courtIndex + 1,
        teamA: game.teamA.map((player) => players[player].id),
        teamB: game.teamB.map((player) => players[player].id),
        suggestedHandicap: suggestHandicap(
          game.teamA.map((player) => players[player]),
          game.teamB.map((player) => players[player]),
        ),
        status: 'pending',
        scoreA: 0,
        scoreB: 0,
        winner: null,
      };
      games.push(mapped);
      return mapped;
    });
    const playing = new Set(roundGames.flatMap((game) => [...game.teamA, ...game.teamB]));
    return {
      round: roundNumber,
      games: roundGames,
      byes: players.filter((player) => !playing.has(player.id)).map((player) => player.id),
    };
  });

  return { games, rounds, fairness: computeFairness(games, players, mode) };
}
