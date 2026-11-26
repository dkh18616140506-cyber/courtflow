import { RULES, isValidScore, isGameOver, getWinner, buildStandings, deriveAwards } from './core/scoring.js';
import { generateSchedule } from './core/scheduler.js';

const ROOM_CODE = /^\d{4}$/;
const CLIENT_ID = /^[A-Za-z0-9_-]{8,80}$/;
const MUTATION_ID = /^[A-Za-z0-9_-]{8,100}$/;
const MODES = new Set(['doubles', 'singles']);
const PRESETS = new Set(['balance', 'rotation', 'random']);
const VERSION = '1.0.3';

function json(data, status = 200) {
  return Response.json(data, { status });
}

function routePath(url) {
  const pathname = new URL(url).pathname;
  const match = pathname.match(/^\/(?:functions\/v1\/)?(?:app|app-d[0-9a-f]{32})(?=\/|$)/);
  return match ? pathname.slice(match[0].length) || '/' : pathname;
}

function randomBytes(length) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

function randomRoomCode() {
  const value = randomBytes(4).reduce((number, byte) => (number * 256 + byte) % 10000, 0);
  return String(value).padStart(4, '0');
}

function randomToken() {
  return Array.from(randomBytes(32), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function hashToken(token) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function publicPlayer(player, index) {
  return {
    id: String(player.id ?? `p${index + 1}`),
    name: String(player.name ?? '').trim().slice(0, 12),
    gender: ['M', 'F', 'U'].includes(player.gender) ? player.gender : 'U',
    joinOrder: Number.isInteger(player.joinOrder) ? player.joinOrder : index + 1,
  };
}

function validatePlayers(players) {
  if (!Array.isArray(players) || players.length > 13) return null;
  const cleaned = players.map(publicPlayer);
  if (cleaned.some((player) => !player.name)) return null;
  if (new Set(cleaned.map((player) => player.id)).size !== cleaned.length) return null;
  if (new Set(cleaned.map((player) => player.name)).size !== cleaned.length) return null;
  return cleaned;
}

function validateRule(rule) {
  if (!rule || !Number.isInteger(rule.target) || !Number.isInteger(rule.winBy) || !Number.isInteger(rule.cap) || rule.sets !== 1) return null;
  if (rule.target < 1 || rule.winBy < 1 || rule.cap <= rule.target) return null;
  return { target: rule.target, winBy: rule.winBy, cap: rule.cap, sets: 1 };
}

function publicRoom(row) {
  return {
    roomCode: row.room_code,
    title: row.title,
    mode: row.mode,
    courts: row.courts,
    scoreRule: row.score_rule,
    preset: row.preset,
    status: row.status,
    scheduleSeed: Number(row.schedule_seed),
    version: row.version,
    players: Array.isArray(row.players) ? row.players.map(publicPlayer) : [],
    fairness: row.fairness ?? {},
    updatedAt: row.updated_at,
  };
}

function publicMatch(row) {
  return {
    id: row.id,
    roomCode: row.room_code,
    round: row.round,
    court: row.court,
    teamA: row.team_a,
    teamB: row.team_b,
    suggestedHandicap: row.suggested_handicap,
    status: row.status,
    refereeClientId: row.referee_client_id,
    refereeName: row.referee_name,
    scoreA: row.score_a,
    scoreB: row.score_b,
    winner: row.winner,
    version: row.version,
    lastMutationId: row.last_mutation_id,
    updatedAt: row.updated_at,
  };
}

function matchRow(roomCode, game, now) {
  return {
    id: `${roomCode}:${game.id}`,
    room_code: roomCode,
    round: game.round,
    court: game.court,
    team_a: game.teamA,
    team_b: game.teamB,
    suggested_handicap: game.suggestedHandicap,
    status: game.status ?? 'pending',
    referee_client_id: null,
    referee_name: null,
    score_a: game.scoreA ?? 0,
    score_b: game.scoreB ?? 0,
    winner: game.winner ?? null,
    version: 1,
    last_mutation_id: null,
    updated_at: now,
  };
}

function cleanLevels(levels, players) {
  if (!levels || typeof levels !== 'object' || Array.isArray(levels)) return null;
  const allowed = new Set(players.map((player) => player.id));
  const output = {};
  for (const [playerId, level] of Object.entries(levels)) {
    if (!allowed.has(playerId) || !Number.isInteger(level) || level < 1 || level > 9) return null;
    output[playerId] = level;
  }
  return output;
}

export function createHandler({ db, BackendError }) {
  const fail = (code, status) => { throw new BackendError(code, status); };
  const unwrap = (result) => {
    if (result?.error) fail('database_unavailable', 503);
    return result?.data;
  };
  const single = (result) => unwrap(result)?.[0] ?? null;
  const now = () => new Date().toISOString();

  async function roomRow(code) {
    const row = single(await db.from('rooms').select('*').eq('room_code', code).limit(1));
    if (!row) fail('room_not_found', 404);
    return row;
  }

  async function matchRowById(code, id) {
    const row = single(await db.from('matches').select('*').eq('room_code', code).eq('id', id).limit(1));
    if (!row) fail('match_not_found', 404);
    return row;
  }

  async function secretRow(code) {
    const row = single(await db.from('room_secrets').select('*').eq('room_code', code).limit(1));
    if (!row) fail('room_not_found', 404);
    return row;
  }

  async function isOwner(request, code) {
    const token = request.headers.get('x-owner-token');
    if (!token) return false;
    const secret = await secretRow(code);
    return secret.owner_token_hash === await hashToken(token);
  }

  async function requireOwner(request, code) {
    if (!await isOwner(request, code)) fail('owner_required', 403);
  }

  async function readState(code) {
    const [room, matchRows] = await Promise.all([
      roomRow(code),
      db.from('matches').select('*').eq('room_code', code).then(unwrap),
    ]);
    const matches = (matchRows ?? []).map(publicMatch).sort((a, b) => a.round - b.round || a.court - b.court);
    return {
      room: publicRoom(room),
      matches,
      standings: buildStandings(matches, room.players, room.score_rule),
      awards: deriveAwards(matches, room.players, room.score_rule),
    };
  }

  async function bodyJson(request) {
    const length = Number(request.headers.get('content-length') ?? 0);
    if (length > 65536) fail('payload_too_large', 413);
    let body;
    try {
      const text = await request.text();
      if (new TextEncoder().encode(text).length > 65536) fail('payload_too_large', 413);
      body = JSON.parse(text);
    } catch (error) {
      if (error instanceof BackendError) throw error;
      fail('invalid_json', 400);
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) fail('invalid_input', 400);
    return body;
  }

  function validClient(value) {
    return typeof value === 'string' && CLIENT_ID.test(value);
  }

  async function createRoom(request) {
    const body = await bodyJson(request);
    const players = validatePlayers(body.players ?? []);
    const scoreRule = validateRule(body.scoreRule ?? RULES.R15);
    const mode = body.mode ?? 'doubles';
    const courts = body.courts ?? 1;
    const preset = body.preset ?? 'rotation';
    const scheduleSeed = body.scheduleSeed ?? Date.now();
    if (!players || !scoreRule || !MODES.has(mode) || !PRESETS.has(preset)
      || !Number.isInteger(courts) || courts < 1 || courts > 4 || !Number.isSafeInteger(scheduleSeed)) {
      fail('invalid_room_config', 400);
    }
    const title = String(body.title ?? '高校羽毛球局').trim().slice(0, 60);
    if (!title) fail('invalid_room_config', 400);
    const ownerToken = randomToken();
    const levels = Object.fromEntries(players.map((player) => [player.id, 5]));
    const createdAt = now();

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const roomCode = randomRoomCode();
      const row = {
        room_code: roomCode,
        title,
        mode,
        courts,
        score_rule: scoreRule,
        preset,
        status: 'signup',
        schedule_seed: scheduleSeed,
        version: 1,
        players,
        fairness: {},
        updated_at: createdAt,
      };
      const inserted = await db.from('rooms').insert(row).select('*').limit(1);
      if (inserted.error) {
        if (inserted.error.code === '23505') continue;
        fail('database_unavailable', 503);
      }
      const secret = await db.from('room_secrets').insert({
        room_code: roomCode,
        owner_token_hash: await hashToken(ownerToken),
        levels,
      }).select('*').limit(1);
      if (secret.error) {
        await db.from('rooms').delete().eq('room_code', roomCode);
        fail('database_unavailable', 503);
      }
      return json({ roomCode, ownerToken, ...(await readState(roomCode)) }, 201);
    }
    fail('room_code_unavailable', 503);
  }

  async function updateConfig(request, code) {
    await requireOwner(request, code);
    const body = await bodyJson(request);
    const current = await roomRow(code);
    const update = { updated_at: now(), version: current.version + 1 };
    if (body.title !== undefined) {
      const title = String(body.title).trim().slice(0, 60);
      if (!title) fail('invalid_room_config', 400);
      update.title = title;
    }
    if (body.mode !== undefined) {
      if (!MODES.has(body.mode)) fail('invalid_room_config', 400);
      update.mode = body.mode;
    }
    if (body.courts !== undefined) {
      if (!Number.isInteger(body.courts) || body.courts < 1 || body.courts > 4) fail('invalid_room_config', 400);
      update.courts = body.courts;
    }
    if (body.preset !== undefined) {
      if (!PRESETS.has(body.preset)) fail('invalid_room_config', 400);
      update.preset = body.preset;
    }
    if (body.scheduleSeed !== undefined) {
      if (!Number.isSafeInteger(body.scheduleSeed)) fail('invalid_room_config', 400);
      update.schedule_seed = body.scheduleSeed;
    }
    if (body.scoreRule !== undefined) {
      const rule = validateRule(body.scoreRule);
      if (!rule) fail('invalid_room_config', 400);
      update.score_rule = rule;
    }
    let nextLevels = null;
    if (body.players !== undefined) {
      const players = validatePlayers(body.players);
      if (!players) fail('invalid_room_config', 400);
      update.players = players;
      const oldSecret = await secretRow(code);
      nextLevels = Object.fromEntries(players.map((player) => [player.id, oldSecret.levels[player.id] ?? 5]));
    }
    const updated = single(await db.from('rooms').update(update).eq('room_code', code).eq('version', current.version).select('*').limit(1));
    if (!updated) fail('version_conflict', 409);
    if (nextLevels) unwrap(await db.from('room_secrets').update({ levels: nextLevels }).eq('room_code', code).select('*').limit(1));
    return json(await readState(code));
  }

  async function updateLevels(request, code) {
    await requireOwner(request, code);
    if (request.method === 'GET') {
      const secret = await secretRow(code);
      return json({ levels: secret.levels });
    }
    const body = await bodyJson(request);
    const room = await roomRow(code);
    const playerIds = new Set(room.players.map((player) => player.id));
    if (body.levels && typeof body.levels === 'object' && Object.keys(body.levels).some((playerId) => !playerIds.has(playerId))) {
      fail('level_player_not_found', 400);
    }
    const levels = cleanLevels(body.levels, room.players);
    if (!levels) fail('invalid_levels', 400);
    unwrap(await db.from('room_secrets').update({ levels }).eq('room_code', code));
    return json({ levels });
  }

  async function schedule(request, code) {
    await requireOwner(request, code);
    const body = await bodyJson(request);
    const room = await roomRow(code);
    const secret = await secretRow(code);
    const players = room.players.map((player) => ({ ...player, level: secret.levels[player.id] ?? 5 }));
    const options = {
      players,
      mode: body.mode ?? room.mode,
      courts: body.courts ?? room.courts,
      preset: body.preset ?? room.preset,
      seed: body.seed ?? room.schedule_seed,
      targetGamesPerPlayer: body.targetGamesPerPlayer,
    };
    let generated;
    try {
      generated = generateSchedule(options);
    } catch {
      fail('invalid_schedule_config', 400);
    }
    const createdAt = now();
    const rows = generated.games.map((game) => matchRow(code, game, createdAt));
    unwrap(await db.from('matches').delete().eq('room_code', code));
    if (rows.length) {
      const inserted = await db.from('matches').insert(rows).select('id');
      if (inserted.error) fail('database_unavailable', 503);
    }
    const updated = single(await db.from('rooms').update({
      fairness: generated.fairness,
      preset: options.preset,
      schedule_seed: options.seed,
      status: 'active',
      version: room.version + 1,
      updated_at: createdAt,
    }).eq('room_code', code).eq('version', room.version).select('*').limit(1));
    if (!updated) fail('version_conflict', 409);
    return json(await readState(code));
  }

  async function claim(request, code, matchId) {
    const body = await bodyJson(request);
    if (!validClient(body.clientId)) fail('invalid_client', 400);
    const current = await matchRowById(code, matchId);
    const owner = await isOwner(request, code);
    if (current.status === 'finished' && !owner) fail('match_finished', 409);
    if (current.referee_client_id && current.referee_client_id !== body.clientId && !owner) fail('match_already_claimed', 409);
    if (current.referee_client_id === body.clientId) return json({ match: publicMatch(current) });
    const updated = single(await db.from('matches').update({
      referee_client_id: body.clientId,
      referee_name: String(body.nickname ?? '球友').trim().slice(0, 12) || '球友',
      status: current.status === 'finished' ? 'finished' : 'scoring',
      version: current.version + 1,
      updated_at: now(),
    }).eq('id', matchId).eq('room_code', code).eq('version', current.version).select('*').limit(1));
    if (!updated) fail('version_conflict', 409);
    return json({ match: publicMatch(updated) });
  }

  async function release(request, code, matchId) {
    const body = await bodyJson(request);
    if (!validClient(body.clientId)) fail('invalid_client', 400);
    const current = await matchRowById(code, matchId);
    const owner = await isOwner(request, code);
    if (!owner && current.referee_client_id !== body.clientId) fail('referee_required', 403);
    const updated = single(await db.from('matches').update({
      referee_client_id: null,
      referee_name: null,
      status: current.status === 'finished' ? 'finished' : 'pending',
      version: current.version + 1,
      updated_at: now(),
    }).eq('id', matchId).eq('room_code', code).eq('version', current.version).select('*').limit(1));
    if (!updated) fail('version_conflict', 409);
    return json({ match: publicMatch(updated) });
  }

  async function score(request, code, matchId) {
    const body = await bodyJson(request);
    if (!validClient(body.clientId) || !MUTATION_ID.test(body.clientMutationId ?? '') || !Number.isInteger(body.expectedVersion)) {
      fail('invalid_score_request', 400);
    }
    const [current, room] = await Promise.all([matchRowById(code, matchId), roomRow(code)]);
    const owner = await isOwner(request, code);
    if (!owner && current.referee_client_id !== body.clientId) fail('referee_required', 403);
    if (current.last_mutation_id && current.last_mutation_id === body.clientMutationId) return json(await readState(code));
    if (current.status === 'finished') fail('match_finished', 409);
    if (!isValidScore(body.scoreA, body.scoreB, room.score_rule)) fail('invalid_score', 400);
    const finished = isGameOver(body.scoreA, body.scoreB, room.score_rule);
    const winner = getWinner(body.scoreA, body.scoreB, room.score_rule);
    if (current.version !== body.expectedVersion) fail('version_conflict', 409);
    const updated = single(await db.from('matches').update({
      score_a: body.scoreA,
      score_b: body.scoreB,
      status: finished ? 'finished' : 'scoring',
      winner,
      version: current.version + 1,
      last_mutation_id: body.clientMutationId,
      updated_at: now(),
    }).eq('id', matchId).eq('room_code', code).eq('version', current.version).select('*').limit(1));
    if (!updated) fail('version_conflict', 409);
    return json(await readState(code));
  }

  async function undo(request, code, matchId) {
    const body = await bodyJson(request);
    if (!validClient(body.clientId) || !Number.isInteger(body.expectedVersion)) fail('invalid_undo_request', 400);
    const current = await matchRowById(code, matchId);
    const owner = await isOwner(request, code);
    if (!owner && current.referee_client_id !== body.clientId) fail('referee_required', 403);
    if (body.clientMutationId && current.last_mutation_id === body.clientMutationId) return json(await readState(code));
    if (current.status !== 'finished') fail('match_not_finished', 409);
    if (current.version !== body.expectedVersion) fail('version_conflict', 409);
    const updated = single(await db.from('matches').update({
      score_a: 0,
      score_b: 0,
      status: current.referee_client_id ? 'scoring' : 'pending',
      winner: null,
      version: current.version + 1,
      last_mutation_id: body.clientMutationId ?? null,
      updated_at: now(),
    }).eq('id', matchId).eq('room_code', code).eq('version', current.version).select('*').limit(1));
    if (!updated) fail('version_conflict', 409);
    return json(await readState(code));
  }

  return async function handle(context) {
    const request = context.request ?? context;
    const path = routePath(request.url);
    if (path === '/health' && request.method === 'GET') {
      unwrap(await db.from('rooms').select('room_code').limit(1));
      return json({ ok: true, mode: 'cloud', version: VERSION, dbReady: true });
    }
    if (path === '/rooms' && request.method === 'POST') return createRoom(request);

    let match = path.match(/^\/rooms\/(\d{4})$/);
    if (match && request.method === 'GET') return json(await readState(match[1]));
    match = path.match(/^\/rooms\/(\d{4})\/join$/);
    if (match && request.method === 'POST') return json(await readState(match[1]));
    match = path.match(/^\/rooms\/(\d{4})\/config$/);
    if (match && request.method === 'PUT') return updateConfig(request, match[1]);
    match = path.match(/^\/rooms\/(\d{4})\/levels$/);
    if (match && ['GET', 'PUT'].includes(request.method)) return updateLevels(request, match[1]);
    match = path.match(/^\/rooms\/(\d{4})\/schedule$/);
    if (match && request.method === 'POST') return schedule(request, match[1]);
    match = path.match(/^\/rooms\/(\d{4})\/matches\/([^/]+)\/(claim|release|score|undo)$/);
    if (match && request.method === 'POST') {
      const [, code, matchId, action] = match;
      if (!ROOM_CODE.test(code)) fail('invalid_room_code', 400);
      if (action === 'claim') return claim(request, code, matchId);
      if (action === 'release') return release(request, code, matchId);
      if (action === 'score') return score(request, code, matchId);
      return undo(request, code, matchId);
    }
    fail('not_found', 404);
  };
}
