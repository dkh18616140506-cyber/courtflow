import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { createServer } from 'vite';
import { RULES } from '../src/core/scoring.js';
import { clearScoreDraft, loadScoreDraft, saveScoreDraft, undoDraftScore, updateDraftScore } from '../src/ui/scoringDraft.js';

class TestStorage {
  constructor() { this.values = new Map(); }
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

const match = { id: '1234:1-1', status: 'pending', scoreA: 0, scoreB: 0 };

test('终局倒计时撤销退回最后一分之前，刷新后仍保留该历史', () => {
  const storage = new TestStorage();
  const beforeLastPoint = updateDraftScore({ scoreA: 13, scoreB: 13, previousScore: null }, 14, 13);
  const terminal = updateDraftScore(beforeLastPoint, 15, 13);
  saveScoreDraft('1234', match.id, terminal, storage);
  const restored = loadScoreDraft('1234', match, RULES.R15, storage);
  assert.deepEqual(restored, terminal);
  assert.deepEqual(undoDraftScore(restored, match), { scoreA: 14, scoreB: 13, previousScore: null });
  clearScoreDraft('1234', match.id, storage);
  assert.deepEqual(loadScoreDraft('1234', match, RULES.R15, storage), { scoreA: 0, scoreB: 0, previousScore: null });
});

test('点击终局倒计时撤销后，同一存储恢复 14:13 草稿', async () => {
  const storage = new TestStorage();
  const room = { roomCode: '1234', scoreRule: RULES.R15 };
  const activeMatch = { ...match, teamA: ['a'], teamB: ['b'] };
  const previous = { scoreA: 14, scoreB: 13, previousScore: null };
  saveScoreDraft(room.roomCode, match.id, updateDraftScore(previous, 15, 13), storage);
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let vite;
  try {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
    vite = await createServer({ logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom' });
    const { default: ScoringModal } = await vite.ssrLoadModule('/src/ui/ScoringModal.jsx');
    let undoButton;
    function captureUndoButton(element) {
      if (!React.isValidElement(element)) return;
      if (element.type === 'button' && element.props.children === '点此撤销') undoButton = element;
      React.Children.forEach(element.props.children, captureUndoButton);
    }
    function TestModal() {
      const modal = ScoringModal({ match: activeMatch, room, players: [] });
      captureUndoButton(modal);
      return modal;
    }
    renderToString(React.createElement(TestModal));
    assert.ok(undoButton, '合法终局应显示倒计时撤销按钮');
    undoButton.props.onClick();
    assert.deepEqual(loadScoreDraft(room.roomCode, match, room.scoreRule, storage), previous);
  } finally {
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else delete globalThis.localStorage;
    await vite?.close();
  }
});

test('未保存比分按房间号和场次恢复且互相隔离', () => {
  const storage = new TestStorage();
  saveScoreDraft('1234', match.id, { scoreA: 10, scoreB: 8, previousScore: { scoreA: 9, scoreB: 8 } }, storage);
  assert.equal(loadScoreDraft('1234', match, RULES.R15, storage).scoreA, 10);
  assert.equal(loadScoreDraft('1234', { ...match, id: '1234:1-2' }, RULES.R15, storage).scoreA, 0);
  assert.equal(loadScoreDraft('5678', { ...match, id: '5678:1-1' }, RULES.R15, storage).scoreA, 0);
  saveScoreDraft('1234', match.id, { scoreA: 99, scoreB: 0 }, storage);
  assert.equal(loadScoreDraft('1234', match, RULES.R15, storage).scoreA, 0);
  assert.deepEqual(loadScoreDraft('1234', { ...match, status: 'finished', scoreA: 15, scoreB: 13 }, RULES.R15, storage), { scoreA: 15, scoreB: 13, previousScore: null });
});

test('草稿存储读写和删除失败时执裁仍可继续', () => {
  const storage = {
    getItem() { throw new Error('SecurityError'); },
    setItem() { throw new Error('QuotaExceededError'); },
    removeItem() { throw new Error('SecurityError'); },
  };
  const saved = { ...match, status: 'scoring', scoreA: 4, scoreB: 3 };
  const draft = loadScoreDraft('1234', saved, RULES.R15, storage);
  assert.deepEqual(draft, { scoreA: 4, scoreB: 3, previousScore: null });
  assert.doesNotThrow(() => saveScoreDraft('1234', match.id, updateDraftScore(draft, 5, 3), storage));
  assert.doesNotThrow(() => clearScoreDraft('1234', match.id, storage));
});
