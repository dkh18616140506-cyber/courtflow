import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const origin = 'https://courtflow-uzm5nb9qlrf.qoder.zone';
const api = `${origin}/functions/v1/app`;
const frontend = await fetch(`${origin}/`);
const html = await frontend.text();
assert.equal(frontend.status, 200);
assert.match(html, /羽球局主 · CourtFlow/);
assert.match(html, /\.\/assets\//);

const healthResponse = await fetch(`${api}/health`);
const health = await healthResponse.json();
assert.equal(healthResponse.status, 200);
assert.deepEqual(health, { ok: true, mode: 'cloud', version: '1.0.0', dbReady: true });

const createResponse = await fetch(`${api}/rooms`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Origin: origin },
  body: JSON.stringify({
    title: 'v1.0.0 公网验收',
    players: [
      { id: 'v1', name: '验收甲', gender: 'U', joinOrder: 1 },
      { id: 'v2', name: '验收乙', gender: 'U', joinOrder: 2 },
      { id: 'v3', name: '验收丙', gender: 'U', joinOrder: 3 },
      { id: 'v4', name: '验收丁', gender: 'U', joinOrder: 4 },
    ],
    scoreRule: { target: 15, winBy: 2, cap: 17, sets: 1 },
    mode: 'doubles',
    courts: 1,
    preset: 'rotation',
    scheduleSeed: 20261126,
  }),
});
const created = await createResponse.json();
assert.equal(createResponse.status, 201);
assert.match(created.roomCode, /^\d{4}$/);
assert.equal(typeof created.ownerToken, 'string');

const readResponse = await fetch(`${api}/rooms/${created.roomCode}`);
const publicState = await readResponse.json();
const serialized = JSON.stringify(publicState);
assert.equal(readResponse.status, 200);
assert.equal(publicState.room.roomCode, created.roomCode);
assert.equal(publicState.room.players.length, 4);
assert.equal(publicState.standings.length, 4);
assert.equal(serialized.includes('levels'), false);
assert.equal(serialized.includes('ownerTokenHash'), false);
assert.equal(serialized.includes('owner_token_hash'), false);

const levelsResponse = await fetch(`${api}/rooms/${created.roomCode}/levels`, {
  method: 'PUT',
  headers: { 'Content-Type': 'application/json', Origin: origin, 'x-owner-token': created.ownerToken },
  body: JSON.stringify({ levels: { v1: 5, v2: 5, v3: 5, v4: 5 } }),
});
const levelsBody = await levelsResponse.json();
assert.equal(levelsResponse.status, 200, JSON.stringify(levelsBody));
const scheduleResponse = await fetch(`${api}/rooms/${created.roomCode}/schedule`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Origin: origin, 'x-owner-token': created.ownerToken },
  body: JSON.stringify({ preset: 'rotation', seed: 20261126 }),
});
const scheduled = await scheduleResponse.json();
assert.equal(scheduleResponse.status, 200, JSON.stringify(scheduled));
assert.equal(scheduled.matches.length, 1);

const result = {
  checkedAt: new Date().toISOString(),
  frontend: { httpStatus: frontend.status, titleMatched: true, relativeAssets: true },
  health: { httpStatus: healthResponse.status, response: health },
  createRoom: { httpStatus: createResponse.status, roomCode: created.roomCode, players: created.room.players.length },
  readRoom: { httpStatus: readResponse.status, roomCode: publicState.room.roomCode, players: publicState.room.players.length, standings: publicState.standings.length },
  saveLevels: { httpStatus: levelsResponse.status },
  generateSchedule: { httpStatus: scheduleResponse.status, matches: scheduled.matches.length },
  publicReadHasLevels: false,
  publicReadHasOwnerTokenHash: false,
  passed: true,
};
await fs.writeFile('evidence/step03_public_result.json', JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
