import { useEffect, useMemo, useRef, useState } from 'react';
import { RULES } from './core/scoring.js';
import { parseSignUpText } from './core/signupParser.js';
import { createDemoData } from './core/demoData.js';
import {
  LocalFirstRoomRepository,
  QoderSitesRoomRepository,
  createShareUrl,
  readShareFromHash,
  generateConfiguredSchedule,
  rescheduleRoom,
  serializeRoomSnapshot,
} from './store/roomRepository.js';
import Avatar from './ui/Avatar.jsx';
import ScoringModal from './ui/ScoringModal.jsx';
import PosterModal from './ui/PosterModal.jsx';
import { clearScoreDraft } from './ui/scoringDraft.js';
import { appStorage, STORAGE_UNAVAILABLE_MESSAGE } from './store/safeStorage.js';
import { formatDiff, formatPercent, friendlyError, getSessionOptions, parseRoomQuery, pickPlayerLevels, ruleLabel } from './ui/helpers.js';

const SAMPLE_SIGNUP = '#接龙\n周五羽球 19:00 体育馆\n1. 林羽\n2. 陈晨+1\n3. 苏婉(女)\n4、阿杰 晚到\n5. 周宁\n6. 许晴\n7. 赵可\n8. 何远';
const OWNER_KEY = 'courtflow:v1:ownerTokens';
const RECENT_KEY = 'courtflow:v1:recentRooms';
const CURRENT_KEY = 'courtflow:v1:currentRoom';
const localRepository = new LocalFirstRoomRepository({ storage: appStorage });
const cloudRepository = new QoderSitesRoomRepository({ fallback: localRepository, pollIntervalMs: 2500 });

function readJson(key, fallback) {
  try { return JSON.parse(appStorage.getItem(key) ?? 'null') ?? fallback; } catch { return fallback; }
}

function writeJson(key, value) {
  try { appStorage.setItem(key, JSON.stringify(value)); } catch { /* malformed in-memory values are ignored */ }
}

function demoSnapshot() {
  const demo = createDemoData();
  const roomCode = '0008';
  return {
    room: {
      roomCode,
      title: demo.title,
      mode: demo.mode,
      courts: demo.courts,
      scoreRule: demo.rule,
      preset: demo.preset,
      status: 'active',
      scheduleSeed: demo.seed,
      version: 2,
      players: demo.players.map(({ level, ...player }) => player),
      fairness: demo.fairness,
      updatedAt: new Date().toISOString(),
    },
    matches: demo.games.map((game) => ({
      ...game,
      id: `${roomCode}:${game.id}`,
      roomCode,
      refereeClientId: null,
      refereeName: null,
      version: 1,
      lastMutationId: null,
      updatedAt: new Date().toISOString(),
    })),
    levels: Object.fromEntries(demo.players.map((player) => [player.id, player.level])),
  };
}

function Logo() {
  return (
    <svg className="brand-logo" viewBox="0 0 40 40" aria-hidden="true">
      <rect width="40" height="40" rx="13" fill="#5DC7B7" />
      <path d="M12 27c7-1 13-7 15-15M15 29c7-1 14-7 17-14M13 24l6 6M17 20l7 7M21 16l7 7" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M11 28l-3 5 6-2" fill="none" stroke="#FF9E7D" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function NavIcon({ view }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      {view === 'home' && <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4M17 3v4M3 10h18M12 13v5M9.5 15.5h5" /></>}
      {view === 'matches' && <path d="M3 7h13m-3-3 3 3-3 3M21 17H8m3-3-3 3 3 3" />}
      {view === 'rankings' && <path d="M3 17v-5h4v5m3 0V7h4v10m3 0v-8h4v8M2 21h20" />}
      {view === 'records' && <path d="M6 3h9l4 4v14H6zM15 3v5h4M9 12h7M9 16h7" />}
    </svg>
  );
}

function PlayerChips({ players, onRemove }) {
  return (
    <div className="player-chips">
      {players.map((player) => (
        <span className="player-chip" key={player.id}>
          <Avatar name={player.name} size={28} />
          <span>{player.name}</span>
          <i>{player.gender === 'F' ? '女' : player.gender === 'M' ? '男' : '未标'}</i>
          {onRemove && <button type="button" onClick={() => onRemove(player.id)} aria-label={`删除${player.name}`}>×</button>}
        </span>
      ))}
    </div>
  );
}

function FairnessMeter({ fairness = {} }) {
  const items = [
    { label: '重复搭档', value: `${fairness.dupPairs ?? 0} 对`, optimal: (fairness.dupPairs ?? 0) === (fairness.theoreticalMinDupPairs ?? 0) },
    { label: '上场极差', value: fairness.playCountRange ? `≤ ${fairness.playCountRange} 场` : '0 场', optimal: (fairness.playCountRange ?? 0) <= 1 },
    { label: '连续轮空', value: `${fairness.consecutiveByes ?? 0} 次`, optimal: (fairness.consecutiveByes ?? 0) === 0 },
    { label: '实力均衡分', value: `${fairness.balanceScore ?? 0} 分`, score: fairness.balanceScore ?? 0 },
  ];
  return (
    <section className="card fairness-card">
      <div className="section-heading"><div><span className="eyebrow">FAIRNESS CHECK</span><h2>四维公平度体检仪</h2></div><span className="pill mint">{fairness.summaryTag ?? '等待排程'}</span></div>
      <div className="fairness-grid">
        {items.map((item) => (
          <div className="fairness-item" key={item.label}>
            <span>{item.label}</span><strong>{item.value}</strong>
            {item.optimal !== undefined && <small className={item.optimal ? 'optimal' : ''}>{item.optimal ? '理论最优' : '仍可优化'}</small>}
            {item.score !== undefined && <div className="progress-track"><i style={{ width: `${item.score}%` }} /></div>}
          </div>
        ))}
      </div>
    </section>
  );
}

export default function App() {
  const [view, setView] = useState('home');
  const [roomState, setRoomState] = useState(null);
  const [channel, setChannel] = useState('local');
  const [readOnly, setReadOnly] = useState(false);
  const [ownerTokens, setOwnerTokens] = useState(() => readJson(OWNER_KEY, {}));
  const [clientId] = useState(() => {
    const saved = appStorage.getItem('courtflow:v1:clientId');
    if (saved) return saved;
    const value = `client-${crypto.randomUUID()}`;
    appStorage.setItem('courtflow:v1:clientId', value);
    return value;
  });
  const [nickname, setNickname] = useState(() => appStorage.getItem('courtflow:v1:nickname') ?? '球友');
  const [theme, setTheme] = useState(() => appStorage.getItem('courtflow:v1:theme') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  const [notice, setNotice] = useState('');
  const [storageNotice, setStorageNotice] = useState(appStorage.available ? '' : STORAGE_UNAVAILABLE_MESSAGE);
  const [syncNotice, setSyncNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [title, setTitle] = useState('周五社团欢乐局');
  const [signupText, setSignupText] = useState('');
  const parsed = useMemo(() => parseSignUpText(signupText), [signupText]);
  const [players, setPlayers] = useState([]);
  const [newPlayer, setNewPlayer] = useState('');
  const [roomKind, setRoomKind] = useState('cloud');
  const [gameMode, setGameMode] = useState('doubles');
  const [courts, setCourts] = useState(2);
  const [ruleKey, setRuleKey] = useState('R15');
  const [preset, setPreset] = useState('rotation');
  const [sessionTarget, setSessionTarget] = useState(undefined);
  const [levels, setLevels] = useState({});
  const [levelsOpen, setLevelsOpen] = useState(false);
  const [maskLevels, setMaskLevels] = useState(true);
  const [filter, setFilter] = useState('all');
  const [selectedMatchId, setSelectedMatchId] = useState(null);
  const [posterOpen, setPosterOpen] = useState(false);
  const [recent, setRecent] = useState(() => readJson(RECENT_KEY, []));
  const [pageVisible, setPageVisible] = useState(!document.hidden);
  const [syncing, setSyncing] = useState(false);
  const [cloudCreateDraft, setCloudCreateDraft] = useState(null);
  const [scheduleRetry, setScheduleRetry] = useState(null);
  const fileInputRef = useRef(null);
  const signupInputRef = useRef(null);
  const bootstrapRef = useRef(false);

  const roomCode = roomState?.room?.roomCode;
  const ownerToken = roomCode ? ownerTokens[roomCode] : undefined;
  const isCloud = channel === 'cloud';
  const selectedMatch = roomState?.matches.find((match) => match.id === selectedMatchId);
  const sessionOptions = getSessionOptions(players.length);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    appStorage.setItem('courtflow:v1:theme', theme);
  }, [theme]);

  useEffect(() => {
    appStorage.setItem('courtflow:v1:nickname', nickname);
  }, [nickname]);

  useEffect(() => appStorage.subscribe(() => setStorageNotice(STORAGE_UNAVAILABLE_MESSAGE)), []);

  useEffect(() => {
    const nextPlayers = parsed.players;
    setPlayers(nextPlayers);
    setLevels((current) => Object.fromEntries(nextPlayers.map((player) => [player.id, current[player.id] ?? 5])));
  }, [parsed]);

  useEffect(() => {
    if (view === 'matches') window.scrollTo(0, 0);
  }, [view]);

  useEffect(() => {
    const visibility = () => setPageVisible(!document.hidden);
    document.addEventListener('visibilitychange', visibility);
    return () => document.removeEventListener('visibilitychange', visibility);
  }, []);

  useEffect(() => {
    if (!roomState?.room || readOnly) return;
    const entry = {
      roomCode: roomState.room.roomCode,
      title: roomState.room.title,
      channel,
      updatedAt: new Date().toISOString(),
      matches: roomState.matches.length,
      finished: roomState.matches.filter((match) => match.status === 'finished').length,
    };
    writeJson(CURRENT_KEY, entry);
    setRecent((current) => {
      const next = [entry, ...current.filter((item) => item.roomCode !== entry.roomCode)].slice(0, 12);
      writeJson(RECENT_KEY, next);
      return next;
    });
  }, [roomState, channel, readOnly]);

  function saveOwnerToken(code, token) {
    if (!token) return;
    setOwnerTokens((current) => {
      const next = { ...current, [code]: token };
      writeJson(OWNER_KEY, next);
      return next;
    });
  }

  function applyState(next, nextChannel = channel) {
    setRoomState(next);
    setChannel(nextChannel);
    setSyncNotice('');
    setNotice(next.notice ?? '');
    return next;
  }

  async function joinCloud(code, name = nickname) {
    if (!/^\d{4}$/.test(code)) { setNotice('请输入正确的 4 位房间号。'); return; }
    setBusy(true);
    setNotice('');
    try {
      setNickname(name.trim() || '球友');
      const next = await cloudRepository.joinRoom(code, name);
      applyState(next, 'cloud');
      setReadOnly(false);
      setView('matches');
      window.scrollTo(0, 0);
      window.history.replaceState({}, '', `${location.pathname}?room=${code}`);
    } catch (error) {
      setNotice(friendlyError(error));
    } finally { setBusy(false); }
  }

  function loadDemo() {
    const previous = localRepository.state.rooms['0008'];
    for (const match of previous?.matches ?? []) clearScoreDraft('0008', match.id);
    const next = localRepository.importSnapshot(demoSnapshot(), { overwrite: true });
    saveOwnerToken(next.room.roomCode, next.ownerToken);
    applyState(next, 'local');
    setReadOnly(false);
    setView('matches');
    window.scrollTo(0, 0);
    setNotice('示例局已在本机就绪，所有操作都不会请求云端。');
    window.history.replaceState({}, '', location.pathname);
  }

  useEffect(() => {
    if (bootstrapRef.current) return;
    bootstrapRef.current = true;
    async function bootstrap() {
      if (location.hash.startsWith('#share=')) {
        try {
          const shared = await readShareFromHash(location.hash);
          setRoomState(shared);
          setChannel('readonly');
          setReadOnly(true);
          setView('matches');
        } catch { setNotice('分享链接无法解析，请向球友重新获取完整链接。'); }
        return;
      }
      const queryCode = parseRoomQuery(location.search);
      if (queryCode) { await joinCloud(queryCode); return; }
      const current = readJson(CURRENT_KEY, null);
      if (!current) return;
      try {
        if (current.channel === 'cloud') await joinCloud(current.roomCode);
        else {
          const next = localRepository.getRoom(current.roomCode);
          applyState(next, 'local');
          setView('matches');
        }
      } catch { /* a missing historical room leaves the create view usable */ }
    }
    bootstrap();
  }, []);

  useEffect(() => {
    if (!roomCode || channel !== 'cloud' || !pageVisible || readOnly) return undefined;
    setSyncing(true);
    const stop = cloudRepository.subscribeRoom(roomCode, (next) => {
      setSyncing(false);
      setRoomState(next);
      if (next.notice?.includes('没有上传')) setNotice(next.notice);
      else setSyncNotice(next.notice ?? '');
    }, () => setSyncing(false));
    return () => { stop(); setSyncing(false); };
  }, [roomCode, channel, pageVisible, readOnly]);

  function addPlayer() {
    const name = newPlayer.trim().slice(0, 12);
    if (!name || players.length >= 13 || players.some((player) => player.name === name)) return;
    const id = `p-${Date.now()}`;
    setPlayers((current) => [...current, { id, name, gender: 'U', joinOrder: current.length + 1 }]);
    setLevels((current) => ({ ...current, [id]: 5 }));
    setNewPlayer('');
  }

  async function createConfiguredRoom(draft, kind) {
    setBusy(true);
    setNotice('');
    setCloudCreateDraft(null);
    setScheduleRetry(null);
    const repository = kind === 'cloud' ? cloudRepository : localRepository;
    const targetGamesPerPlayer = sessionTarget;
    let created;
    try {
      created = await repository.createRoom(draft.config);
    } catch (error) {
      if (kind === 'cloud') setCloudCreateDraft(draft);
      setNotice(`${kind === 'cloud' ? '云端' : '本机'}建房失败：${friendlyError(error)}`);
      setBusy(false);
      return;
    }
    const code = created.roomCode;
    const token = created.ownerToken;
    saveOwnerToken(code, token);
    applyState(created, kind);
    setReadOnly(false);
    setView('matches');
    window.scrollTo(0, 0);
    if (kind === 'cloud') window.history.replaceState({}, '', `${location.pathname}?room=${code}`);
    try {
      const scheduled = await generateConfiguredSchedule(repository, code, { levels: draft.levels, targetGamesPerPlayer }, token);
      applyState(scheduled, kind);
    } catch (error) {
      setScheduleRetry({ roomCode: code, levels: draft.levels, targetGamesPerPlayer });
      setNotice(`房间已建好，但准备对阵未完成：${friendlyError(error)} 可点击“立即生成对阵”重试。`);
    } finally { setBusy(false); }
  }

  function createRoom(event) {
    event.preventDefault();
    const minimum = gameMode === 'doubles' ? 4 : 2;
    if (players.length < minimum) {
      setNotice(`${gameMode === 'doubles' ? '双打' : '单打'}至少需要 ${minimum} 位球友。`);
      signupInputRef.current?.focus();
      signupInputRef.current?.scrollIntoView({ block: 'center' });
      return;
    }
    createConfiguredRoom({
      config: {
        title,
        players,
        mode: gameMode,
        courts,
        scoreRule: RULES[ruleKey],
        preset,
        scheduleSeed: Date.now(),
      },
      levels: pickPlayerLevels(players, levels),
    }, roomKind);
  }

  async function reschedule(nextPreset = roomState.room.preset) {
    if (!ownerToken || busy) return;
    if (roomState.matches.some((match) => match.status === 'finished')
      && !window.confirm('重排会清空当前比分与裁判锁，确定换一批新对阵吗？')) return;
    const retry = roomState.matches.length === 0 && scheduleRetry?.roomCode === roomCode ? scheduleRetry : null;
    setBusy(true);
    try {
      const repository = isCloud ? cloudRepository : localRepository;
      const pendingCount = isCloud ? cloudRepository.pendingFor(roomCode).length : 0;
      const result = await rescheduleRoom(
        repository,
        roomCode,
        retry ?? { preset: nextPreset, seed: Date.now() },
        ownerToken,
        pendingCount,
      );
      if (result.notice) { setNotice(result.notice); return; }
      for (const match of roomState.matches) clearScoreDraft(roomCode, match.id);
      applyState(result.state);
      if (retry) setScheduleRetry(null);
    } catch (error) { setNotice(friendlyError(error)); }
    finally { setBusy(false); }
  }

  function currentRepository() { return isCloud ? cloudRepository : localRepository; }

  async function claimMatch() {
    const result = await currentRepository().claimMatch(roomCode, selectedMatchId, { clientId, nickname }, ownerToken);
    setRoomState((current) => ({ ...current, matches: current.matches.map((match) => match.id === result.match.id ? result.match : match) }));
  }

  async function releaseMatch() {
    const result = await currentRepository().releaseMatch(roomCode, selectedMatchId, { clientId }, ownerToken);
    setRoomState((current) => ({ ...current, matches: current.matches.map((match) => match.id === result.match.id ? result.match : match) }));
  }

  async function submitScore(scoreA, scoreB) {
    const match = roomState.matches.find((item) => item.id === selectedMatchId);
    const next = await currentRepository().submitScore(roomCode, selectedMatchId, {
      clientId,
      expectedVersion: match.version,
      scoreA,
      scoreB,
      clientMutationId: `mutation-${crypto.randomUUID()}`,
    }, ownerToken);
    clearScoreDraft(roomCode, selectedMatchId);
    applyState(next);
    setSelectedMatchId(null);
  }

  async function undoScore() {
    const match = roomState.matches.find((item) => item.id === selectedMatchId);
    const next = await currentRepository().undo(roomCode, selectedMatchId, { clientId, expectedVersion: match.version, clientMutationId: `mutation-${crypto.randomUUID()}` }, ownerToken);
    clearScoreDraft(roomCode, selectedMatchId);
    applyState(next);
    setSelectedMatchId(null);
  }

  async function copyText(text, success = '已复制') {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        textarea.remove();
      }
      setNotice(success);
    } catch { setNotice('复制未完成，请长按文本手动复制。'); }
  }

  async function shareSnapshot() {
    const url = await createShareUrl(roomState, `${location.origin}${location.pathname}`);
    await copyText(url, '只读战况分享链接已复制，零后端也能打开。');
  }

  async function exportSnapshot(includeSecrets = false) {
    try {
      let serialized;
      if (includeSecrets && (readOnly || !ownerToken)) return;
      if (channel === 'local') {
        serialized = localRepository.exportSnapshot(roomCode, { includeSecrets });
      } else {
        const secrets = includeSecrets
          ? { levels: (await cloudRepository.getLevels(roomCode, ownerToken)).levels, ownerToken }
          : {};
        serialized = serializeRoomSnapshot({ ...roomState, ...secrets }, { includeSecrets });
      }
      const url = URL.createObjectURL(new Blob([serialized], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `CourtFlow-${roomCode}-${includeSecrets ? '房主交接' : '球局'}快照.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice(includeSecrets ? '房主交接快照已导出，只发给接手的房主。' : '球局 JSON 快照已导出，不含隐藏等级和房主权限。');
    } catch (error) { setNotice(friendlyError(error)); }
  }

  async function importSnapshot(file) {
    if (!file) return;
    try {
      const next = localRepository.importSnapshot(await file.text());
      saveOwnerToken(next.room.roomCode, next.ownerToken);
      applyState(next, 'local');
      setReadOnly(false);
      setView('matches');
      window.history.replaceState({}, '', location.pathname);
    } catch { setNotice('快照格式不正确，请选择 CourtFlow 导出的 JSON 文件。'); }
  }

  function saveSharedToLocal() {
    const next = localRepository.importSnapshot({
      room: roomState.room,
      matches: roomState.matches,
      levels: Object.fromEntries(roomState.room.players.map((player) => [player.id, 5])),
    });
    saveOwnerToken(next.room.roomCode, next.ownerToken);
    applyState(next, 'local');
    setReadOnly(false);
    window.history.replaceState({}, '', location.pathname);
    setNotice('已存为本地球局，可以继续执裁与重排。');
  }

  function openRecent(entry) {
    if (entry.channel === 'cloud') { joinCloud(entry.roomCode); return; }
    try {
      const next = localRepository.getRoom(entry.roomCode);
      applyState(next, 'local');
      setReadOnly(false);
      setView('matches');
    } catch { setNotice('这治本机快照已不存在，可以从 JSON 备份重新导入。'); }
  }

  function renderHome() {
    return (
      <>
        <section className="hero-card">
          <span className="eyebrow">60 秒体验完整球局</span>
          <h1>今天这场球，<br /><em>公平又痛快。</em></h1>
          <p>8 位球友、2 片场地、14 场轮转，已备好 3 场真实比分。</p>
          <button className="button hero-button" type="button" onClick={loadDemo}><span className="hero-button-label">一键体验：高校社团周五 8 人局</span><span>→</span></button>
          <div className="hero-foot"><span>免登录</span><span>本机 0ms 入局</span><span>完整战报</span>{roomCode === '0008' && <button type="button" onClick={() => { if (window.confirm('确定重置示例比分与全部改动吗？')) loadDemo(); }}>重置示例</button>}</div>
        </section>

        <section className="card join-card">
          <div className="section-heading"><div><span className="eyebrow">JOIN CLOUD ROOM</span><h2>输入 4 位房间号加入</h2></div><span className="pill mint">多机同步</span></div>
          <form className="join-form" onSubmit={(event) => { event.preventDefault(); joinCloud(joinCode); }}>
            <input aria-label="4 位房间号" inputMode="numeric" maxLength={4} placeholder="房间号，如 0763" value={joinCode} onChange={(event) => setJoinCode(event.target.value.replace(/\D/g, '').slice(0, 4))} />
            <input aria-label="昵称" maxLength={12} placeholder="你的昵称" value={nickname} onChange={(event) => setNickname(event.target.value)} />
            <button className="button secondary" type="submit" disabled={busy || joinCode.length !== 4}>{busy ? '正在入房…' : '即刻加入'}</button>
          </form>
        </section>

        <form className="card create-card" onSubmit={createRoom}>
          <div className="section-heading"><div><span className="eyebrow">NEW SESSION</span><h2>开一场新球局</h2></div><span className="count-badge">{players.length}/13</span></div>
          <label className="field"><span>球局名称</span><input value={title} maxLength={30} onChange={(event) => setTitle(event.target.value)} required /></label>
          <div className="segmented two"><button type="button" className={roomKind === 'cloud' ? 'active' : ''} onClick={() => setRoomKind('cloud')}>云端多机同步房</button><button type="button" className={roomKind === 'local' ? 'active' : ''} onClick={() => setRoomKind('local')}>本机离线球局</button></div>
          <label className="field"><span>微信群接龙一键粘贴</span><textarea ref={signupInputRef} value={signupText} onChange={(event) => setSignupText(event.target.value)} placeholder="把群里的接龙原文粘贴到这里，自动去编号、展开 +1…" rows={5} /></label>
          <button className="text-button sample-button" type="button" onClick={() => setSignupText(SAMPLE_SIGNUP)}>填入示范社团接龙</button>
          {signupText && <p className="parse-hint" role="status">识别出 {parsed.players.length} 位球友{parsed.warnings.length ? ` · ${parsed.warnings.join('；')}` : ' · 名单可以直接微调'}</p>}
          <PlayerChips players={players} onRemove={(id) => setPlayers((current) => current.filter((player) => player.id !== id))} />
          <div className="add-player"><input aria-label="手动补人昵称" placeholder="手动补人" value={newPlayer} maxLength={12} onChange={(event) => setNewPlayer(event.target.value)} /><button className="button small secondary" type="button" onClick={addPlayer}>添加球友</button></div>

          <div className="config-block"><span className="field-label">赛制</span><div className="segmented two"><button type="button" className={gameMode === 'doubles' ? 'active' : ''} onClick={() => setGameMode('doubles')}>双打多人转</button><button type="button" className={gameMode === 'singles' ? 'active' : ''} onClick={() => setGameMode('singles')}>单打转</button></div></div>
          <div className="config-block"><span className="field-label">场地数</span><div className="segmented four">{[1, 2, 3, 4].map((value) => <button type="button" key={value} className={courts === value ? 'active' : ''} onClick={() => setCourts(value)}>{value} 场</button>)}</div></div>
          <div className="config-block"><span className="field-label">计分规则</span><div className="segmented two rules"><button type="button" className={ruleKey === 'R15' ? 'active' : ''} onClick={() => setRuleKey('R15')}>15分制<small>14平追2 / 17封顶</small></button><button type="button" className={ruleKey === 'R21' ? 'active' : ''} onClick={() => setRuleKey('R21')}>21分制<small>20平追2 / 30封顶</small></button></div></div>
          <div className="config-block"><span className="field-label">排程策略</span><div className="segmented three">{[['rotation', '轮换优先'], ['balance', '势均力敌'], ['random', '随机大乱斗']].map(([value, label]) => <button type="button" key={value} className={preset === value ? 'active' : ''} onClick={() => setPreset(value)}>{label}</button>)}</div></div>
          {sessionOptions.length > 0 && <div className="session-recommend"><span>智能推荐场次与时长</span><div className="segmented three">{sessionOptions.map((option) => <button type="button" key={option.targetGamesPerPlayer} className={sessionTarget === option.targetGamesPerPlayer ? 'active' : ''} onClick={() => setSessionTarget(option.targetGamesPerPlayer)}>{option.duration}<small>每人 {option.targetGamesPerPlayer} 场</small></button>)}</div></div>}

          <details className="levels-panel" open={levelsOpen} onToggle={(event) => setLevelsOpen(event.currentTarget.open)}>
            <summary>房主隐藏实力分级（1–9 级）<span>仅房主可见</span></summary>
            <div className="mask-row"><span>遮罩后不怕旁边偷看</span><button type="button" className={`switch ${maskLevels ? 'on' : ''}`} role="switch" aria-checked={maskLevels} onClick={() => setMaskLevels((value) => !value)}><i /></button></div>
            {players.length === 0 ? <p>先粘贴接龙或添加球友。</p> : players.map((player) => <div className="level-row" key={player.id}><Avatar name={player.name} size={28} /><span>{player.name}</span>{maskLevels ? <strong className="level-mask">已遮罩</strong> : <select aria-label={`${player.name}实力等级`} value={levels[player.id] ?? 5} onChange={(event) => setLevels((current) => ({ ...current, [player.id]: Number(event.target.value) }))}>{Array.from({ length: 9 }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1} 级</option>)}</select>}</div>)}
          </details>
          <button className="button primary full-width create-submit" type="submit" disabled={busy}>{busy ? '正在公平排阵…' : roomKind === 'cloud' ? '创建云端房并生成 4 位码' : '创建本球局并智能排阵'}</button>
        </form>
      </>
    );
  }

  function renderMatches() {
    if (!roomState) return <EmptyState onClick={() => setView('home')} />;
    const { room, matches } = roomState;
    const rounds = [...new Set(matches.map((match) => match.round))].sort((a, b) => a - b);
    const playerById = (id) => room.players.find((player) => player.id === id);
    const teamNames = (ids) => ids.map((id) => playerById(id)?.name ?? id).join(' / ');
    return (
      <>
        <section className="room-banner">
          <div><span className="eyebrow">{readOnly ? 'READ ONLY SHARE' : isCloud ? 'CLOUD ROOM' : roomCode === '0008' ? 'DEMO SESSION' : 'LOCAL SESSION'}</span><h1>{room.title}</h1><p>{room.mode === 'singles' ? '单打转' : '双打多人转'} · {room.courts} 片场地 · <span className="rule-copy">{ruleLabel(room.scoreRule, ' / ')}</span></p></div>
          <button className="room-code" type="button" onClick={() => copyText(`${location.origin}${location.pathname}?room=${roomCode}`, '邀请链接已复制')} disabled={readOnly || roomState.mode !== 'cloud'}><span>房间号</span><strong>{roomCode}</strong><small>{roomState.mode === 'cloud' && !readOnly ? '点击复制邀请链接' : '本机专属'}</small></button>
        </section>
        {readOnly && <button className="button primary full-width" type="button" onClick={saveSharedToLocal}>存为本地球局继续打</button>}
        {roomState.mode === 'cloud' && !readOnly && <div className="room-actions"><button className="button small secondary" type="button" onClick={() => copyText(`${location.origin}${location.pathname}?room=${roomCode}`, '邀请链接已复制')}>复制邀请链接</button><button className="button small ghost" type="button" onClick={() => { setJoinCode(roomCode); setView('home'); }}>球友自助报名入口</button><span className="sync-dot">{roomState.pendingCount ? `${roomState.pendingCount} 笔比分待同步` : syncing ? '同步中' : roomState.offline ? '离线，最近同步内容' : '已同步'}</span></div>}
        <FairnessMeter fairness={room.fairness} />
        {ownerToken && !readOnly && <section className="card schedule-controls"><div className="section-heading"><h2>排程策略</h2><button className="button small secondary" type="button" disabled={busy} onClick={() => reschedule()}>换一批</button></div><div className="segmented three">{[['rotation', '轮换优先'], ['balance', '势均力敌'], ['random', '随机大乱斗']].map(([value, label]) => <button type="button" key={value} className={room.preset === value ? 'active' : ''} onClick={() => reschedule(value)}>{label}</button>)}</div></section>}
        <div className="filter-row">{[['all', '全部'], ['pending', '待开始'], ['scoring', '进行中'], ['finished', '已完赛']].map(([value, label]) => <button type="button" key={value} className={filter === value ? 'active' : ''} onClick={() => setFilter(value)}>{label}</button>)}</div>
        {matches.length === 0 && <section className="card empty-card"><h2>还没有对阵</h2><p>{ownerToken ? '回到建局页确认名单，或在上方换一批生成排程。' : '房主正在准备排程，请稍候。'}</p>{ownerToken && <button className="button primary" type="button" onClick={() => reschedule()}>立即生成对阵</button>}</section>}
        {rounds.map((round) => {
          const allRoundMatches = matches.filter((match) => match.round === round);
          const visible = allRoundMatches.filter((match) => filter === 'all' || match.status === filter);
          const participants = new Set(allRoundMatches.flatMap((match) => [...match.teamA, ...match.teamB]));
          const byes = room.players.filter((player) => !participants.has(player.id));
          return (
            <section className="round-section" key={round}>
              <div className="round-heading"><h2>第 {round} 轮</h2><span>{allRoundMatches.length} 场对阵</span></div>
              {visible.map((match) => (
                <button className={`match-card status-${match.status}`} type="button" key={match.id} aria-disabled={readOnly} onClick={readOnly ? undefined : () => setSelectedMatchId(match.id)}>
                  <div className="match-meta"><span>场地 {match.court}</span><span className={`status-label ${match.status}`}>{match.status === 'finished' ? '已完赛' : match.status === 'scoring' ? '计分中' : '待开始'}</span></div>
                  <div className="match-main">
                    <div className="match-team"><div>{match.teamA.map((id) => <Avatar key={id} name={playerById(id)?.name ?? id} size={34} />)}</div><strong>{teamNames(match.teamA)}</strong></div>
                    <div className="match-score"><strong>{match.scoreA}</strong><span>:</span><strong>{match.scoreB}</strong><small>{readOnly ? '只读战况' : match.status === 'finished' ? '查看 / 改判' : '点击执裁'}</small></div>
                    <div className="match-team"><div>{match.teamB.map((id) => <Avatar key={id} name={playerById(id)?.name ?? id} size={34} />)}</div><strong>{teamNames(match.teamB)}</strong></div>
                  </div>
                  <div className="match-foot">{match.suggestedHandicap > 0 && <span className="pill coral">建议让 {match.suggestedHandicap} 分</span>}{match.refereeClientId && <span className="pill blue">裁判 · {match.refereeName || '已锁定'}</span>}<span>›</span></div>
                </button>
              ))}
              {visible.length === 0 && <p className="filtered-empty">本轮没有符合筛选条件的场次。</p>}
              <div className="byes-row"><strong>本轮轮空</strong><span>{byes.length ? byes.map((player) => player.name).join('、') : '全员上场'}</span></div>
            </section>
          );
        })}
      </>
    );
  }

  function renderRankings() {
    if (!roomState) return <EmptyState onClick={() => setView('home')} />;
    const awardCards = [
      ['MVP', roomState.awards.mvp?.name, '稳定carry全场'],
      ['铁血翻盘王', roomState.awards.clutchKing?.name, '关键分更敢赢'],
      ['净胜分之王', roomState.awards.diffKing?.name, '每一分都算数'],
      ['黄金搭档', roomState.awards.goldenPair?.names?.join(' × '), '默契就是实力'],
    ];
    return (
      <>
        <section className="ranking-hero"><span className="eyebrow">HONORS & RANKING</span><h1>每一次挥拍，<br />都值得被记住。</h1><button className="button hero-button" type="button" onClick={() => setPosterOpen(true)}>一键生成赛后战报长图<span>↗</span></button></section>
        <section className="awards-grid">{awardCards.map(([label, name, copy], index) => <article className="award-card" key={label}><span className={`medal medal-${index + 1}`}>{index + 1}</span><small>{label}</small><strong>{name ?? '待产生'}</strong><p>{copy}</p></article>)}</section>
        <section className="card standings-card"><div className="section-heading"><div><span className="eyebrow">LIVE STANDINGS</span><h2>实时积分榜</h2></div><span className="pill mint">{roomState.matches.filter((match) => match.status === 'finished').length} 场已完赛</span></div><div className="standing-header"><span>名次 / 球友</span><span>胜-负</span><span>胜率</span><span>净胜</span><span>积分</span></div>{roomState.standings.map((row) => { const player = roomState.room.players.find((item) => item.id === row.playerId); return <div className={`standing-row rank-${row.rank}`} key={row.playerId}><div className="standing-player"><span className="rank-number">{row.rank <= 3 ? ['金', '银', '铜'][row.rank - 1] : row.rank}</span><Avatar name={row.name} size={32} /><strong>{row.name}</strong></div><span>{row.wins}-{row.losses}</span><span>{formatPercent(row.winRate)}</span><span className={row.diff >= 0 ? 'positive' : 'negative'}>{formatDiff(row.diff)}</span><strong>{row.points}</strong></div>; })}</section>
      </>
    );
  }

  function renderRecords() {
    return (
      <>
        <section className="card records-card"><div className="section-heading"><div><span className="eyebrow">SESSION LIBRARY</span><h1>记录与球局交接</h1></div></div>
          {recent.length === 0 ? <p className="empty-copy">还没有历史球局，先去体验一场示例局吧。</p> : <div className="recent-list">{recent.map((entry) => <button type="button" key={entry.roomCode} className={entry.roomCode === roomCode ? 'active' : ''} onClick={() => openRecent(entry)}><span className="recent-icon">{entry.roomCode === '0008' ? '示' : entry.channel === 'cloud' ? '云' : '本'}</span><span><strong>{entry.title}</strong><small>#{entry.roomCode} · {entry.finished}/{entry.matches} 场完赛</small></span><i>›</i></button>)}</div>}
        </section>
        <section className="card transfer-card">
          <span className="eyebrow">BACKUP & SHARE</span>
          <h2>{roomState ? `当前球局：${roomState.room.title}` : '球局快照'}</h2>
          {roomState && <p>分享链接只含公开战况。JSON 快照可用于换机继续。</p>}
          <div className="stack-actions">
            {roomState && <>
              <button className="button secondary" type="button" onClick={shareSnapshot}>复制只读战况分享链接</button>
              <button className="button secondary" type="button" onClick={() => exportSnapshot()}>导出球局 JSON 快照</button>
              {ownerToken && !readOnly && <div className="handoff-action">
                <small id="handoff-hint">只发给接手的房主。</small>
                <button className="button secondary" type="button" aria-describedby="handoff-hint" onClick={() => exportSnapshot(true)}>导出房主交接快照（含隐藏等级和房主权限）</button>
              </div>}
            </>}
            <button className="button ghost" type="button" onClick={() => fileInputRef.current?.click()}>导入球局 JSON 快照</button>
          </div>
          <input ref={fileInputRef} className="visually-hidden" type="file" accept="application/json,.json" onChange={(event) => { importSnapshot(event.target.files?.[0]); event.target.value = ''; }} />
        </section>
        <section className="card about-card"><span className="eyebrow">ABOUT COURTFLOW</span><h2>关于与开发留痕</h2><div className="version-line"><strong>羽球局主 · CourtFlow</strong><span>v1.0.3</span></div><p>面向高校羽毛球社团的 Web 原生公平排阵、大字执裁与赛后战报工具。</p><dl><div><dt>架构模式</dt><dd>Qoder Sites 全栈同步 + 弱网比分排队补传</dd></div><div><dt>排程算法</dt><dd>圆周搭档覆盖 + Mulberry32 可复现模拟退火</dd></div><div><dt>自检摘要</dt><dd>核心、后端、仓储与界面工具测试全绿</dd></div><div><dt>隐私边界</dt><dd>隐藏等级仅房主可读，分享不含机密字段</dd></div></dl></section>
      </>
    );
  }

  const statusLabel = readOnly ? '只读战况' : isCloud ? roomState?.pendingCount ? `${roomState.pendingCount} 笔比分待同步` : roomState?.offline ? '离线，最近同步内容' : `云端房 #${roomCode}${syncing ? ' 同步中' : ''}` : roomCode === '0008' ? '示例演示' : roomCode ? `本地球局 #${roomCode}` : '本机就绪';
  const visibleNotice = [...new Set([storageNotice, notice, syncNotice].filter(Boolean))].join(' ');

  return (
    <div className="site-stage">
      <div className="app-shell">
        <header className="topbar">
          <button className="brand" type="button" onClick={() => setView('home')}><Logo /><span><strong>羽球局主</strong><small>CourtFlow</small></span></button>
          <div className="topbar-actions"><span className={`runtime-pill ${roomState?.offline && isCloud ? 'offline' : ''}`}><i />{statusLabel}</span><button className="theme-button" type="button" onClick={() => setTheme((value) => value === 'dark' ? 'light' : 'dark')} aria-label={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}>{theme === 'dark' ? <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4" /></svg> : <svg viewBox="0 0 24 24"><path d="M20 15.2A8.5 8.5 0 0 1 8.8 4 8.5 8.5 0 1 0 20 15.2Z" /></svg>}</button></div>
        </header>
        {visibleNotice && <div className="notice-bar" role="status"><span>{visibleNotice}</span>{cloudCreateDraft && <div className="notice-action"><button className="button small secondary" type="button" disabled={busy} onClick={() => createConfiguredRoom(cloudCreateDraft, 'local')}>改建本机离线球局</button><small>改建后仅保存在本机，球友不能用房间号加入。</small></div>}<button className="notice-close" type="button" onClick={() => { setStorageNotice(''); setNotice(''); setSyncNotice(''); setCloudCreateDraft(null); }} aria-label="关闭提示">×</button></div>}
        <main className="main-content">{view === 'home' ? renderHome() : view === 'matches' ? renderMatches() : view === 'rankings' ? renderRankings() : renderRecords()}</main>
        <nav className="bottom-nav" aria-label="主导航">{[['home', '建局'], ['matches', '对阵'], ['rankings', '排名'], ['records', '记录']].map(([value, label]) => <button type="button" key={value} className={view === value ? 'active' : ''} onClick={() => setView(value)}><span><NavIcon view={value} /></span>{label}</button>)}</nav>
      </div>
      {selectedMatch && !readOnly && <ScoringModal key={`${roomCode}:${selectedMatch.id}`} match={selectedMatch} room={roomState.room} players={roomState.room.players} clientId={clientId} isCloud={isCloud} canManage={Boolean(ownerToken)} onClaim={claimMatch} onRelease={releaseMatch} onSubmit={submitScore} onUndo={undoScore} onClose={() => setSelectedMatchId(null)} />}
      {posterOpen && roomState && <PosterModal state={roomState} onClose={() => setPosterOpen(false)} onCopy={(text) => copyText(text, '文字战报已复制')} />}
    </div>
  );
}

function EmptyState({ onClick }) {
  return <section className="card empty-card"><span className="eyebrow">READY TO PLAY</span><h1>先选一场球局</h1><p>体验 8 人示例，或输入房间号加入朋友的球局。</p><button className="button primary" type="button" onClick={onClick}>前往建局</button></section>;
}
