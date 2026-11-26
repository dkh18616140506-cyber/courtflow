import { useEffect, useRef, useState } from 'react';
import { isGameOver, isValidScore } from '../core/scoring.js';
import Avatar from './Avatar.jsx';
import { friendlyError, ruleLabel } from './helpers.js';
import { clearScoreDraft, loadScoreDraft, saveScoreDraft, undoDraftScore, updateDraftScore } from './scoringDraft.js';

export default function ScoringModal({ match, room, players, clientId, isCloud, canManage, onClaim, onRelease, onSubmit, onUndo, onClose }) {
  const [scoreState, setScoreState] = useState(() => loadScoreDraft(room.roomCode, match, room.scoreRule));
  const { scoreA, scoreB } = scoreState;
  const [countdown, setCountdown] = useState(0);
  const [cancelledKey, setCancelledKey] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState('');
  const submitRef = useRef(onSubmit);
  const submitStartedRef = useRef(false);
  const saveTimerRef = useRef(null);
  submitRef.current = onSubmit;

  const player = (id) => players.find((item) => item.id === id);
  const names = (ids) => ids.map((id) => player(id)?.name ?? id).join(' / ');
  const isReferee = match.refereeClientId === clientId;
  const canScore = !isCloud || canManage || isReferee;
  const lockedByOther = isCloud && match.refereeClientId && !isReferee && !canManage;
  const finishedDraft = match.status !== 'finished' && isGameOver(scoreA, scoreB, room.scoreRule)
    && (scoreA !== match.scoreA || scoreB !== match.scoreB)
    && canScore && !submitting;
  const draftKey = `${scoreA}:${scoreB}`;
  const winner = scoreA > scoreB ? names(match.teamA) : names(match.teamB);

  useEffect(() => {
    if (!finishedDraft || cancelledKey === draftKey) return undefined;
    const startedAt = Date.now();
    setCountdown(2);
    const interval = setInterval(() => setCountdown(Math.max(0, 2 - (Date.now() - startedAt) / 1000)), 50);
    saveTimerRef.current = setTimeout(async () => {
      clearInterval(interval);
      submitStartedRef.current = true;
      setSubmitting(true);
      setMessage('正在安全落库…');
      try {
        await submitRef.current(scoreA, scoreB);
      } catch (error) {
        submitStartedRef.current = false;
        setCancelledKey(draftKey);
        setSubmitting(false);
        setMessage(error.message === 'match_finished' ? friendlyError(error) : '提交未完成，比分仍保留。请调整比分或点击快捷置分重试。');
      }
    }, 2000);
    return () => { clearInterval(interval); clearTimeout(saveTimerRef.current); };
  }, [finishedDraft, cancelledKey, draftKey, scoreA, scoreB]);

  useEffect(() => {
    if (match.status === 'finished') clearScoreDraft(room.roomCode, match.id);
  }, [match.id, match.status, room.roomCode]);

  function commitScore(nextA, nextB) {
    if (submitStartedRef.current) return;
    if (nextA !== scoreA || nextB !== scoreB) {
      const next = updateDraftScore(scoreState, nextA, nextB);
      setScoreState(next);
      saveScoreDraft(room.roomCode, match.id, next);
    }
    setCancelledKey('');
    setMessage('');
  }

  function changeScore(side, delta) {
    if (!canScore || submitting) return;
    const nextA = side === 'A' ? Math.max(0, scoreA + delta) : scoreA;
    const nextB = side === 'B' ? Math.max(0, scoreB + delta) : scoreB;
    if (isValidScore(nextA, nextB, room.scoreRule)) commitScore(nextA, nextB);
  }

  function quickScore(side) {
    if (!canScore || submitting) return;
    const target = room.scoreRule.target;
    commitScore(side === 'A' ? target : target - 2, side === 'B' ? target : target - 2);
  }

  function undoLastPoint() {
    if (submitStartedRef.current) return;
    clearTimeout(saveTimerRef.current);
    const next = undoDraftScore(scoreState, match);
    saveScoreDraft(room.roomCode, match.id, next);
    setScoreState(next);
    setCancelledKey(`${next.scoreA}:${next.scoreB}`);
    setCountdown(0);
    setMessage('');
  }

  async function claim() {
    try { await onClaim(); } catch (error) { setMessage(error.message === 'match_finished' ? friendlyError(error) : '认领未完成，请检查网络后重试。'); }
  }

  async function release() {
    try { await onRelease(); } catch { setMessage('释放未完成，请检查网络后重试。'); }
  }

  if (match.status === 'finished') {
    return (
      <div className="modal-backdrop" role="presentation">
        <section className="modal scoring-modal" role="dialog" aria-modal="true" aria-labelledby="scoring-title">
          <header className="modal-header"><div><span className="eyebrow">第 {match.round} 轮 · 场地 {match.court}</span><h2 id="scoring-title">本场已完赛</h2></div><button className="icon-button" type="button" onClick={onClose} aria-label="关闭执裁台">×</button></header>
          <div className="final-score"><strong>{match.scoreA}</strong><span>:</span><strong>{match.scoreB}</strong></div>
          <p className="center-copy">{names(match.teamA)}<br />vs<br />{names(match.teamB)}</p>
          {canScore ? <button className="button danger-outline full-width" type="button" disabled={submitting} onClick={async () => { setSubmitting(true); try { await onUndo(); } catch { setSubmitting(false); setMessage('撤回未完成，请刷新后重试。'); } }}>撤回改判</button> : <p className="inline-notice">仅房主或本场裁判可以撤回改判。</p>}
          {message && <p className="inline-notice">{message}</p>}
        </section>
      </div>
    );
  }

  return (
    <div className="modal-backdrop" role="presentation">
      <section className="modal scoring-modal" role="dialog" aria-modal="true" aria-labelledby="scoring-title">
        <header className="modal-header">
          <div><span className="eyebrow">第 {match.round} 轮 · 场地 {match.court}</span><h2 id="scoring-title">单手大字执裁台</h2></div>
          <button className="icon-button" type="button" disabled={submitting} onClick={onClose} aria-label="关闭执裁台">×</button>
        </header>
        <div className="rule-row"><span className="pill mint rule-copy">{ruleLabel(room.scoreRule)}</span>{match.suggestedHandicap > 0 && <span className="pill coral">建议让 {match.suggestedHandicap} 分</span>}</div>
        {isCloud && (
          <div className="referee-bar">
            <span>{match.refereeClientId ? `执裁：${match.refereeName || '球友'}` : '本场尚未认领裁判'}</span>
            {(!match.refereeClientId || canManage || isReferee) && <button className="text-button" type="button" onClick={isReferee ? release : claim}>{isReferee ? '释放裁判' : canManage && match.refereeClientId ? '房主接管' : '我来做裁判'}</button>}
          </div>
        )}
        {lockedByOther && <p className="inline-notice">本场由 {match.refereeName || '其他球友'} 执裁，比分已锁定。</p>}
        {!canScore && !match.refereeClientId && <button className="button secondary full-width" type="button" onClick={claim}>我来做裁判（认领锁定）</button>}
        <div className="score-teams">
          {[['A', match.teamA, scoreA], ['B', match.teamB, scoreB]].map(([side, ids, score]) => (
            <div className="score-team" key={side}>
              <div className="score-avatars">{ids.map((id) => <Avatar key={id} name={player(id)?.name ?? id} size={34} />)}</div>
              <strong className="team-names">{names(ids)}</strong>
              <output className="giant-score" aria-label={`${side}队比分`}>{score}</output>
              <button className="score-plus" type="button" disabled={!canScore || submitting} onClick={() => changeScore(side, 1)}>+1</button>
              <button className="score-minus" type="button" disabled={!canScore || submitting} onClick={() => changeScore(side, -1)}>−1</button>
            </div>
          ))}
        </div>
        <div className="score-tools">
          <button type="button" disabled={!canScore || submitting} onClick={() => quickScore('A')}>A 队到 {room.scoreRule.target}</button>
          <button type="button" disabled={!canScore || submitting} onClick={() => commitScore(scoreB, scoreA)}>交换比分</button>
          <button type="button" disabled={!canScore || submitting} onClick={() => quickScore('B')}>B 队到 {room.scoreRule.target}</button>
        </div>
        {message && <p className="inline-notice" role="status">{message}</p>}
        {finishedDraft && cancelledKey !== draftKey && (
          <div className="auto-save-bar" role="status">
            <div><strong>本局已结束 {scoreA}:{scoreB}</strong><span>胜方 {winner} · {Math.max(1, Math.ceil(countdown))} 秒后自动落库</span></div>
            <button type="button" onClick={undoLastPoint}>点此撤销</button>
            <i style={{ transform: `scaleX(${countdown / 2})` }} />
          </div>
        )}
      </section>
    </div>
  );
}
