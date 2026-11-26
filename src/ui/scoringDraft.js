import { isValidScore } from '../core/scoring.js';

const DRAFT_PREFIX = 'courtflow:v1:scoreDraft:';

function draftKey(roomCode, matchId) { return `${DRAFT_PREFIX}${roomCode}:${matchId}`; }
function validScore(score, rule) {
  return score && Number.isInteger(score.scoreA) && Number.isInteger(score.scoreB)
    && isValidScore(score.scoreA, score.scoreB, rule);
}

export function updateDraftScore(current, scoreA, scoreB) {
  return {
    scoreA,
    scoreB,
    previousScore: { scoreA: current.scoreA, scoreB: current.scoreB },
  };
}

export function undoDraftScore(current, match) {
  const previous = current.previousScore ?? match;
  return { scoreA: previous.scoreA, scoreB: previous.scoreB, previousScore: null };
}

export function loadScoreDraft(roomCode, match, rule, storage) {
  const savedScore = { scoreA: match.scoreA, scoreB: match.scoreB, previousScore: null };
  if (match.status === 'finished') return savedScore;
  try {
    const draft = JSON.parse((storage ?? globalThis.localStorage)?.getItem(draftKey(roomCode, match.id)) ?? 'null');
    if (!validScore(draft, rule)) return savedScore;
    return {
      scoreA: draft.scoreA,
      scoreB: draft.scoreB,
      previousScore: validScore(draft.previousScore, rule) ? { scoreA: draft.previousScore.scoreA, scoreB: draft.previousScore.scoreB } : null,
    };
  } catch {
    return savedScore;
  }
}

export function saveScoreDraft(roomCode, matchId, score, storage) {
  try {
    (storage ?? globalThis.localStorage)?.setItem(draftKey(roomCode, matchId), JSON.stringify(score));
  } catch { /* scoring continues when draft storage is unavailable */ }
}

export function clearScoreDraft(roomCode, matchId, storage) {
  try {
    (storage ?? globalThis.localStorage)?.removeItem(draftKey(roomCode, matchId));
  } catch { /* scoring continues when draft storage is unavailable */ }
}
