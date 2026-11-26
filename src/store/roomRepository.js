import { RULES, isValidScore, isGameOver, getWinner, buildStandings, deriveAwards } from '../core/scoring.js';
import { generateSchedule } from '../core/scheduler.js';
import { appStorage } from './safeStorage.js';

const STORAGE_KEY = 'courtflow:v0.3:rooms';
const PENDING_KEY = 'courtflow:v1:pendingMutations';

function isRetryableCloudError(error) {
  return !error.status
    || error.status >= 500
    || [408, 425, 429].includes(error.status)
    || error.code === 'BOT_DETECTED'
    || error.code === 'bad_response'
    || error.message === 'BOT_DETECTED';
}

export async function generateConfiguredSchedule(repository, code, { levels, targetGamesPerPlayer }, ownerToken) {
  await repository.saveLevels(code, levels, ownerToken);
  return repository.generateSchedule(code, { targetGamesPerPlayer }, ownerToken);
}

export async function rescheduleRoom(repository, code, options, ownerToken, pendingCount = 0) {
  if (pendingCount > 0) return { notice: `还有 ${pendingCount} 笔比分待同步，补传完成后再换一批` };
  const state = options.levels
    ? await generateConfiguredSchedule(repository, code, options, ownerToken)
    : await repository.generateSchedule(code, options, ownerToken);
  return { state };
}

function randomToken() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function randomRoomCode() {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return String(bytes.reduce((value, byte) => (value * 256 + byte) % 10000, 0)).padStart(4, '0');
}

function publicState(snapshot) {
  const { room, matches } = snapshot;
  return {
    room,
    matches,
    standings: buildStandings(matches, room.players, room.scoreRule),
    awards: deriveAwards(matches, room.players, room.scoreRule),
  };
}

export function serializeRoomSnapshot({ room, matches, levels, ownerToken }, { includeSecrets = false } = {}) {
  return JSON.stringify({
    format: 'courtflow-room-v1',
    exportedAt: new Date().toISOString(),
    room,
    matches,
    ...(includeSecrets ? { levels, ownerToken } : {}),
  }, null, 2);
}

function normalizePublicPlayer(player, index) {
  return {
    id: String(player.id ?? `p${index + 1}`),
    name: String(player.name ?? '').trim().slice(0, 12),
    gender: ['M', 'F', 'U'].includes(player.gender) ? player.gender : 'U',
    joinOrder: Number.isInteger(player.joinOrder) ? player.joinOrder : index + 1,
  };
}

function bytesToBase64Url(bytes) {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  const base64 = typeof btoa === 'function'
    ? btoa(binary)
    : globalThis.Buffer.from(binary, 'binary').toString('base64');
  return base64.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/g, '');
}

function base64UrlToBytes(value) {
  const base64 = value.replaceAll('-', '+').replaceAll('_', '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const binary = typeof atob === 'function'
    ? atob(base64)
    : globalThis.Buffer.from(base64, 'base64').toString('binary');
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function pipeThroughStream(bytes, Stream) {
  const stream = new Blob([bytes]).stream().pipeThrough(new Stream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function encodeShareSnapshot(snapshot) {
  const bytes = new TextEncoder().encode(JSON.stringify(publicState(snapshot)));
  if (typeof CompressionStream === 'function') {
    return `v1.${bytesToBase64Url(await pipeThroughStream(bytes, CompressionStream))}`;
  }
  return `v1j.${bytesToBase64Url(bytes)}`;
}

export async function decodeShareSnapshot(encoded) {
  const [format, payload] = String(encoded).split('.', 2);
  if (!['v1', 'v1j'].includes(format) || !payload) throw new Error('invalid_share');
  let bytes = base64UrlToBytes(payload);
  if (format === 'v1') {
    if (typeof DecompressionStream !== 'function') throw new Error('compression_unsupported');
    bytes = await pipeThroughStream(bytes, DecompressionStream);
  }
  const snapshot = JSON.parse(new TextDecoder().decode(bytes));
  if (!snapshot?.room?.roomCode || !Array.isArray(snapshot.matches)) throw new Error('invalid_share');
  return snapshot;
}

export async function createShareUrl(snapshot, baseUrl = globalThis.location?.href) {
  if (!baseUrl) throw new Error('base_url_required');
  const url = new URL(baseUrl);
  url.hash = `share=${await encodeShareSnapshot(snapshot)}`;
  return url.toString();
}

export async function readShareFromHash(hash) {
  const value = String(hash).replace(/^#/, '');
  const params = new URLSearchParams(value);
  const encoded = params.get('share');
  if (!encoded) throw new Error('invalid_share');
  return decodeShareSnapshot(encoded);
}

export class LocalFirstRoomRepository {
  constructor({ storage, storageKey = STORAGE_KEY } = {}) {
    this.storage = storage ?? appStorage;
    this.storageKey = storageKey;
    this.persistenceError = false;
    this.state = this.load();
  }

  load() {
    try {
      const parsed = JSON.parse(this.storage.getItem(this.storageKey) ?? '{"rooms":{}}');
      return parsed?.rooms && typeof parsed.rooms === 'object' ? parsed : { rooms: {} };
    } catch {
      return { rooms: {} };
    }
  }

  persist() {
    try {
      this.storage.setItem(this.storageKey, JSON.stringify(this.state));
      this.persistenceError = false;
    } catch {
      this.persistenceError = true;
    }
  }

  result(code) {
    return {
      ...publicState(this.snapshot(code)),
      mode: 'local',
      notice: this.persistenceError ? '本机存储空间不足，当前改动仅在本次页面会话有效，请立即导出 JSON 快照备份。' : undefined,
    };
  }

  snapshot(code) {
    const snapshot = this.state.rooms[code];
    if (!snapshot) {
      const error = new Error('room_not_found');
      error.code = 'room_not_found';
      error.status = 404;
      throw error;
    }
    return snapshot;
  }

  requireOwner(code, ownerToken) {
    if (this.snapshot(code).ownerToken !== ownerToken) {
      const error = new Error('owner_required');
      error.code = 'owner_required';
      error.status = 403;
      throw error;
    }
  }

  createRoom(config = {}) {
    const players = (config.players ?? []).map(normalizePublicPlayer);
    if (players.some((player) => !player.name)) throw new Error('invalid_room_config');
    let roomCode;
    do { roomCode = randomRoomCode(); } while (this.state.rooms[roomCode]);
    const ownerToken = randomToken();
    const room = {
      roomCode,
      title: String(config.title ?? '高校羽毛球局').trim().slice(0, 60) || '高校羽毛球局',
      mode: config.mode ?? 'doubles',
      courts: config.courts ?? 1,
      scoreRule: config.scoreRule ?? { ...RULES.R15 },
      preset: config.preset ?? 'rotation',
      status: 'signup',
      scheduleSeed: config.scheduleSeed ?? Date.now(),
      version: 1,
      players,
      fairness: {},
      updatedAt: new Date().toISOString(),
    };
    this.state.rooms[roomCode] = {
      room,
      matches: [],
      levels: Object.fromEntries(players.map((player) => [player.id, 5])),
      ownerToken,
    };
    this.persist();
    return { roomCode, ownerToken, ...this.result(roomCode) };
  }

  joinRoom(roomCode) { return this.result(roomCode); }
  getRoom(roomCode) { return this.result(roomCode); }

  updateConfig(roomCode, patch, ownerToken) {
    this.requireOwner(roomCode, ownerToken);
    const snapshot = this.snapshot(roomCode);
    snapshot.room = { ...snapshot.room, ...patch, roomCode, version: snapshot.room.version + 1, updatedAt: new Date().toISOString() };
    if (patch.players) {
      snapshot.room.players = patch.players.map(normalizePublicPlayer);
      snapshot.levels = Object.fromEntries(snapshot.room.players.map((player) => [player.id, snapshot.levels[player.id] ?? 5]));
    }
    this.persist();
    return this.result(roomCode);
  }

  getLevels(roomCode, ownerToken) {
    this.requireOwner(roomCode, ownerToken);
    return { levels: { ...this.snapshot(roomCode).levels } };
  }

  saveLevels(roomCode, levels, ownerToken) {
    this.requireOwner(roomCode, ownerToken);
    this.snapshot(roomCode).levels = { ...levels };
    this.persist();
    return { levels: { ...levels } };
  }

  generateSchedule(roomCode, options = {}, ownerToken) {
    this.requireOwner(roomCode, ownerToken);
    const snapshot = this.snapshot(roomCode);
    const players = snapshot.room.players.map((player) => ({ ...player, level: snapshot.levels[player.id] ?? 5 }));
    const generated = generateSchedule({
      players,
      mode: options.mode ?? snapshot.room.mode,
      courts: options.courts ?? snapshot.room.courts,
      preset: options.preset ?? snapshot.room.preset,
      seed: options.seed ?? snapshot.room.scheduleSeed,
      targetGamesPerPlayer: options.targetGamesPerPlayer,
    });
    snapshot.matches = generated.games.map((game) => ({
      ...game,
      id: `${roomCode}:${game.id}`,
      roomCode,
      refereeClientId: null,
      refereeName: null,
      version: 1,
      lastMutationId: null,
      updatedAt: new Date().toISOString(),
    }));
    snapshot.room.fairness = generated.fairness;
    snapshot.room.preset = options.preset ?? snapshot.room.preset;
    snapshot.room.scheduleSeed = options.seed ?? snapshot.room.scheduleSeed;
    snapshot.room.mode = options.mode ?? snapshot.room.mode;
    snapshot.room.courts = options.courts ?? snapshot.room.courts;
    snapshot.room.status = 'active';
    snapshot.room.version += 1;
    snapshot.room.updatedAt = new Date().toISOString();
    this.persist();
    return this.result(roomCode);
  }

  match(roomCode, matchId) {
    const match = this.snapshot(roomCode).matches.find((item) => item.id === matchId);
    if (!match) throw new Error('match_not_found');
    return match;
  }

  claimMatch(roomCode, matchId, { clientId, nickname }, ownerToken) {
    const snapshot = this.snapshot(roomCode);
    const match = this.match(roomCode, matchId);
    const isOwner = snapshot.ownerToken === ownerToken;
    if (match.status === 'finished' && !isOwner) {
      const error = new Error('match_finished');
      error.status = 409;
      throw error;
    }
    if (match.refereeClientId && match.refereeClientId !== clientId && !isOwner) {
      const error = new Error('match_already_claimed');
      error.status = 409;
      throw error;
    }
    if (match.refereeClientId !== clientId) {
      match.refereeClientId = clientId;
      match.refereeName = String(nickname ?? '球友').slice(0, 12);
      match.status = match.status === 'finished' ? 'finished' : 'scoring';
      match.version += 1;
      match.updatedAt = new Date().toISOString();
      this.persist();
    }
    return { match: { ...match } };
  }

  releaseMatch(roomCode, matchId, { clientId }, ownerToken) {
    const match = this.match(roomCode, matchId);
    if (this.snapshot(roomCode).ownerToken !== ownerToken && match.refereeClientId !== clientId) throw new Error('referee_required');
    match.refereeClientId = null;
    match.refereeName = null;
    if (match.status !== 'finished') match.status = 'pending';
    match.version += 1;
    match.updatedAt = new Date().toISOString();
    this.persist();
    return { match: { ...match } };
  }

  submitScore(roomCode, matchId, { clientId, expectedVersion, scoreA, scoreB, clientMutationId }, ownerToken) {
    const snapshot = this.snapshot(roomCode);
    const match = this.match(roomCode, matchId);
    if (snapshot.ownerToken !== ownerToken && match.refereeClientId !== clientId) throw new Error('referee_required');
    if (clientMutationId && match.lastMutationId === clientMutationId) return this.result(roomCode);
    if (match.status === 'finished') {
      const error = new Error('match_finished');
      error.status = 409;
      throw error;
    }
    if (!isValidScore(scoreA, scoreB, snapshot.room.scoreRule)) throw new Error('invalid_score');
    const finished = isGameOver(scoreA, scoreB, snapshot.room.scoreRule);
    const winner = getWinner(scoreA, scoreB, snapshot.room.scoreRule);
    if (match.version !== expectedVersion) {
      const error = new Error('version_conflict');
      error.status = 409;
      throw error;
    }
    match.scoreA = scoreA;
    match.scoreB = scoreB;
    match.status = finished ? 'finished' : 'scoring';
    match.winner = winner;
    match.lastMutationId = clientMutationId;
    match.version += 1;
    match.updatedAt = new Date().toISOString();
    this.persist();
    return this.result(roomCode);
  }

  undo(roomCode, matchId, { clientId, expectedVersion, clientMutationId }, ownerToken) {
    const snapshot = this.snapshot(roomCode);
    const match = this.match(roomCode, matchId);
    if (snapshot.ownerToken !== ownerToken && match.refereeClientId !== clientId) throw new Error('referee_required');
    if (clientMutationId && match.lastMutationId === clientMutationId) return this.result(roomCode);
    if (match.version !== expectedVersion || match.status !== 'finished') throw new Error('version_conflict');
    match.scoreA = 0;
    match.scoreB = 0;
    match.status = match.refereeClientId ? 'scoring' : 'pending';
    match.winner = null;
    match.lastMutationId = clientMutationId ?? null;
    match.version += 1;
    match.updatedAt = new Date().toISOString();
    this.persist();
    return this.result(roomCode);
  }

  exportSnapshot(roomCode, options) {
    return serializeRoomSnapshot(this.snapshot(roomCode), options);
  }

  importSnapshot(serialized, { overwrite = false } = {}) {
    const input = typeof serialized === 'string' ? JSON.parse(serialized) : serialized;
    const snapshot = input?.format === 'courtflow-room-v1' ? input : input?.snapshot ?? input;
    const room = snapshot?.room;
    if (!room || !/^\d{4}$/.test(room.roomCode) || !Array.isArray(room.players) || !Array.isArray(snapshot.matches)) {
      throw new Error('invalid_snapshot');
    }
    let code = room.roomCode;
    if (!overwrite && this.state.rooms[code]) {
      do { code = randomRoomCode(); } while (this.state.rooms[code]);
    }
    this.state.rooms[code] = {
      room: { ...room, roomCode: code, players: room.players.map(normalizePublicPlayer) },
      matches: snapshot.matches.map((match) => {
        if (code === room.roomCode) return { ...match, roomCode: code };
        const prefix = `${room.roomCode}:`;
        const matchId = match.id.startsWith(prefix) ? match.id.slice(prefix.length) : match.id;
        return { ...match, id: `${code}:${matchId}`, roomCode: code };
      }),
      levels: { ...(snapshot.levels ?? {}) },
      ownerToken: snapshot.ownerToken ?? randomToken(),
    };
    this.persist();
    return { ...this.result(code), ownerToken: this.state.rooms[code].ownerToken };
  }

  async createShareUrl(roomCode, baseUrl) {
    return createShareUrl(publicState(this.snapshot(roomCode)), baseUrl);
  }

  subscribeRoom(roomCode, onUpdate) {
    const update = () => {
      try { onUpdate(this.result(roomCode)); } catch { /* stopped rooms are ignored */ }
    };
    update();
    const listener = (event) => { if (event.key === this.storageKey) { this.state = this.load(); update(); } };
    globalThis.addEventListener?.('storage', listener);
    return () => globalThis.removeEventListener?.('storage', listener);
  }
}

export class QoderSitesRoomRepository {
  constructor({ baseUrl = '', fetchImpl = globalThis.fetch, fallback, timeoutMs = 6000, pollIntervalMs = 3000 } = {}) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.fetch = (...args) => fetchImpl(...args);
    this.fallback = fallback ?? new LocalFirstRoomRepository();
    this.pendingStorage = this.fallback.storage ?? appStorage;
    this.timeoutMs = timeoutMs;
    this.pollIntervalMs = pollIntervalMs;
    this.pendingMutations = this.loadPendingMutations();
    this.flushing = new Map();
    this.unreportedFlushes = new Map();
  }

  loadPendingMutations() {
    try {
      const parsed = JSON.parse(this.pendingStorage.getItem(PENDING_KEY) ?? '{}');
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  persistPendingMutations() {
    try {
      return this.pendingStorage.setItem(PENDING_KEY, JSON.stringify(this.pendingMutations)) !== false;
    } catch {
      return false;
    }
  }

  pendingFor(code) {
    return this.pendingMutations[code] ?? [];
  }

  setPending(code, mutations) {
    if (mutations.length) this.pendingMutations[code] = mutations;
    else delete this.pendingMutations[code];
    return this.persistPendingMutations();
  }

  async request(path, { method = 'GET', body, ownerToken } = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetch(`${this.baseUrl}/functions/v1/app${path}`, {
        method,
        headers: {
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(ownerToken ? { 'x-owner-token': ownerToken } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || typeof data !== 'object' || Array.isArray(data)) {
        const errorCode = typeof data?.error === 'string' ? data.error : data?.error?.code ?? data?.code;
        const error = new Error(errorCode ?? (response.ok ? 'bad_response' : 'cloud_request_failed'));
        error.status = response.ok ? 503 : response.status;
        if (response.ok) error.code = 'bad_response';
        throw error;
      }
      return data;
    } catch (error) {
      if (!error.status) error.status = 503;
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  cacheCloudState(code, state, ownerToken) {
    const cached = this.fallback.state.rooms[code];
    const pendingIds = new Set(this.pendingFor(code).map((mutation) => mutation.matchId));
    const matches = state.matches.map((match) => {
      const localMatch = cached?.matches.find((item) => item.id === match.id);
      return pendingIds.has(match.id) && localMatch ? { ...localMatch } : { ...match };
    });
    const merged = { ...state, matches };
    this.fallback.importSnapshot({
      ...merged,
      levels: cached?.levels ?? Object.fromEntries(state.room.players.map((player) => [player.id, 5])),
      ownerToken: ownerToken ?? cached?.ownerToken,
    }, { overwrite: true });
    return {
      ...merged,
      ...publicState(merged),
      mode: 'cloud',
      offline: false,
      pendingCount: this.pendingFor(code).length,
    };
  }

  cachedRead(code) {
    if (!this.fallback.state.rooms[code]) {
      const error = new Error('cloud_unavailable');
      error.status = 503;
      throw error;
    }
    const cached = this.fallback.getRoom(code);
    return {
      ...cached,
      mode: 'cloud',
      offline: true,
      pendingCount: this.pendingFor(code).length,
      notice: '离线，显示的是最近一次同步的内容。',
    };
  }

  async readCloudOrCache(code, request, fallbackNotices = () => []) {
    try {
      return await request();
    } catch (error) {
      if (!isRetryableCloudError(error)) throw error;
      const cached = this.cachedRead(code);
      const notice = error.status === 429
        ? '云端访问太频繁，先显示最近一次同步的内容，稍后自动重试。'
        : cached.notice;
      const notices = [...fallbackNotices(), notice].filter(Boolean);
      return { ...cached, notice: notices.join(' ') };
    }
  }

  async createRoom(config) {
    const created = await this.request('/rooms', { method: 'POST', body: config });
    return this.cacheCloudState(created.roomCode, created, created.ownerToken);
  }

  joinRoom(code) {
    return this.readCloudOrCache(code, async () => this.cacheCloudState(
      code,
      await this.request(`/rooms/${code}/join`, { method: 'POST', body: {} }),
    ));
  }

  flushNotices(flushed, state, code) {
    const notices = [];
    if (flushed.synced) notices.push(`${flushed.synced} 笔比分已补传。`);
    for (const conflict of flushed.conflicts) {
      const cloudMatch = state?.matches.find((match) => match.id === conflict.matchId);
      notices.push(cloudMatch
        ? `这场比分云端已是 ${cloudMatch.scoreA}:${cloudMatch.scoreB}，你本机记的 ${conflict.body.scoreA ?? 0}:${conflict.body.scoreB ?? 0} 没有上传，请核对。`
        : '一场本机比分没有上传，请刷新后核对。');
    }
    const pendingCount = this.pendingFor(code).length;
    if (pendingCount) notices.push(`${pendingCount} 笔比分待同步。`);
    return notices;
  }

  getRoom(code) {
    let flushed = this.unreportedFlushes.get(code) ?? { synced: 0, conflicts: [] };
    return this.readCloudOrCache(code, async () => {
      const current = await this.flushPendingMutations(code);
      flushed = {
        synced: flushed.synced + current.synced,
        conflicts: [...flushed.conflicts, ...current.conflicts],
      };
      this.unreportedFlushes.set(code, flushed);
      const cloudState = await this.request(`/rooms/${code}`);
      const notices = this.flushNotices(flushed, cloudState, code);
      const state = this.cacheCloudState(code, cloudState);
      this.unreportedFlushes.delete(code);
      return { ...state, notice: notices.join(' ') || undefined };
    }, () => this.flushNotices(flushed, null, code));
  }

  async updateConfig(code, patch, token) {
    return this.cacheCloudState(code, await this.request(`/rooms/${code}/config`, { method: 'PUT', body: patch, ownerToken: token }));
  }

  getLevels(code, token) {
    return this.request(`/rooms/${code}/levels`, { ownerToken: token });
  }

  async saveLevels(code, levels, token) {
    const result = await this.request(`/rooms/${code}/levels`, { method: 'PUT', body: { levels }, ownerToken: token });
    if (this.fallback.state.rooms[code]) {
      this.fallback.state.rooms[code].levels = { ...result.levels };
      this.fallback.persist();
    }
    return result;
  }

  async generateSchedule(code, options, token) {
    return this.cacheCloudState(code, await this.request(`/rooms/${code}/schedule`, { method: 'POST', body: options, ownerToken: token }));
  }

  cacheMatch(code, match) {
    const cached = this.fallback.state.rooms[code];
    if (!cached) return;
    cached.matches = cached.matches.map((item) => item.id === match.id ? { ...match } : item);
    this.fallback.persist();
  }

  async claimMatch(code, id, body, token) {
    const result = await this.request(`/rooms/${code}/matches/${id}/claim`, { method: 'POST', body, ownerToken: token });
    this.cacheMatch(code, result.match);
    return result;
  }

  async releaseMatch(code, id, body, token) {
    const result = await this.request(`/rooms/${code}/matches/${id}/release`, { method: 'POST', body, ownerToken: token });
    this.cacheMatch(code, result.match);
    return result;
  }

  enqueueMutation(code, matchId, action, body, ownerToken, localResult) {
    const mutations = [...this.pendingFor(code), { matchId, action, body, ownerToken }];
    const persisted = this.setPending(code, mutations);
    const warning = persisted ? '' : ' 手机存储空间不足，待同步比分刷新页面后会丢失，请不要刷新，联网后会自动补传。';
    const notice = `${mutations.length} 笔比分待同步，恢复网络后自动补传。${warning}`;
    return {
      ...localResult,
      mode: 'cloud',
      offline: true,
      pendingCount: mutations.length,
      notice: localResult.notice ? `${localResult.notice} ${notice}` : notice,
    };
  }

  offlineMutation(code, id, action, body, token) {
    const localResult = action === 'score'
      ? this.fallback.submitScore(code, id, body, token)
      : this.fallback.undo(code, id, body, token);
    return this.enqueueMutation(code, id, action, body, token, localResult);
  }

  async submitOrUndo(code, id, action, body, token) {
    if (this.pendingFor(code).length) return this.offlineMutation(code, id, action, body, token);
    try {
      const state = await this.request(`/rooms/${code}/matches/${id}/${action}`, { method: 'POST', body, ownerToken: token });
      return this.cacheCloudState(code, state);
    } catch (error) {
      if (!isRetryableCloudError(error)) throw error;
      return this.offlineMutation(code, id, action, body, token);
    }
  }

  submitScore(code, id, body, token) { return this.submitOrUndo(code, id, 'score', body, token); }
  undo(code, id, body, token) { return this.submitOrUndo(code, id, 'undo', body, token); }

  flushPendingMutations(code) {
    const active = this.flushing.get(code);
    if (active) return active;
    const flushing = Promise.resolve().then(async () => {
      let synced = 0;
      const conflicts = [];
      while (true) {
        const mutation = this.pendingFor(code)[0];
        if (!mutation) break;
        let conflicted = false;
        try {
          await this.request(`/rooms/${code}/matches/${mutation.matchId}/${mutation.action}`, {
            method: 'POST',
            body: mutation.body,
            ownerToken: mutation.ownerToken,
          });
          synced += 1;
        } catch (error) {
          if (isRetryableCloudError(error)) break;
          conflicts.push(mutation);
          conflicted = true;
        }
        const mutations = this.pendingFor(code);
        const index = mutations.findIndex((item) => item === mutation
          || (mutation.body.clientMutationId && item.body.clientMutationId === mutation.body.clientMutationId));
        if (index !== -1) {
          this.setPending(code, mutations.filter((item, itemIndex) => itemIndex !== index
            && (!conflicted || itemIndex < index || item.matchId !== mutation.matchId)));
        }
      }
      return { synced, conflicts };
    }).finally(() => this.flushing.delete(code));
    this.flushing.set(code, flushing);
    return flushing;
  }

  subscribeRoom(code, onUpdate, onError) {
    let stopped = false;
    let timer;
    let failures = 0;
    const poll = async () => {
      try {
        const state = await this.getRoom(code);
        failures = state.offline ? failures + 1 : 0;
        if (!stopped) onUpdate(state);
      } catch (error) {
        failures += 1;
        if (!stopped) onError?.(error);
      }
      if (!stopped) timer = setTimeout(poll, Math.min(30000, this.pollIntervalMs * 2 ** Math.min(failures, 3)));
    };
    poll();
    return () => { stopped = true; clearTimeout(timer); };
  }
}
