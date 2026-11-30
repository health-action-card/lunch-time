// 울림터 15분 운동 챌린지 - 화면 동작
import { firebaseConfig } from './firebase-config.js';
import {
  GOAL_MS, GRADES, seoulDate, seoulTime, seoulTimeSec, seoulLongDate, seoulToMs, addDays, elapsedMs,
  mmss, hms, koSort, esc, buildLabels, csvDownload, parseRosterText, readTextFile,
} from './util.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const TABS = ['register', 'board', 'teacher', 'history'];
const NEED = { register: ['kiosk', 'teacher'], board: ['board', 'teacher'], teacher: ['teacher'], history: ['teacher'] };
const ROLE_NAME = { teacher: '교사', kiosk: '등록용 태블릿', board: '전광판' };
const SAVE_TIMEOUT = 8000;

// 앱 자체 확인·알림 창 (태블릿·미리보기 환경에서도 동작)
function uiConfirm(msg, { ok = '확인', cancel = '취소' } = {}) {
  return new Promise((resolve) => {
    const dlg = $('#confirmDlg');
    $('#confirmMsg').textContent = msg;
    $('#confirmOk').textContent = ok;
    $('#confirmCancel').textContent = cancel;
    $('#confirmCancel').hidden = cancel === null;
    const done = (v) => { dlg.close(); resolve(v); };
    $('#confirmOk').onclick = () => done(true);
    $('#confirmCancel').onclick = () => done(false);
    dlg.oncancel = (e) => { e.preventDefault(); done(false); };
    dlg.showModal();
  });
}
const uiAlert = (msg) => uiConfirm(msg, { cancel: null });

const params = new URLSearchParams(location.search);
const isDemo = params.has('demo') || !firebaseConfig?.apiKey;

let store, NOW;
let auth = { user: null, role: null, ready: false };
let connected = false;
let currentTab = null;
let today = null;
let kioskRoster = {};
let roster = {};
let daySessions = {};
let unsubs = [];

// ───────────── 시작 ─────────────
boot();
async function boot() {
  try {
    if (isDemo) {
      const m = await import('./store-demo.js');
      store = m.createDemoStore(); NOW = m.NOW;
      $('#modeBadge').classList.remove('hidden');
      $('#demoTools').classList.remove('hidden');
    } else {
      const m = await import('./store-firebase.js');
      store = await m.createFirebaseStore(firebaseConfig); NOW = m.NOW;
    }
  } catch (e) {
    console.error(e);
    document.querySelector('main').innerHTML = `<div class="login-card"><h2>연결 오류</h2><p class="login-desc">Firebase에 연결하지 못했습니다. 인터넷 연결과 js/firebase-config.js 설정값을 확인해 주세요.</p><pre class="small">${esc(e.message)}</pre></div>`;
    return;
  }

  // 화면 잠금: ?view=register (입구 태블릿), ?view=board (전광판)
  const lock = params.get('view');
  if (TABS.includes(lock)) document.body.classList.add('locked');

  const setTopbar = () => document.documentElement.style.setProperty('--topbar', `${$('#topbar').offsetHeight}px`);
  setTopbar();
  window.addEventListener('resize', setTopbar);
  $$('#tabs button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
  window.addEventListener('hashchange', () => showTab(location.hash.slice(1)));

  store.onConnection((ok) => {
    connected = ok;
    const b = $('#connBadge');
    b.textContent = ok ? '● 연결됨' : '● 연결 끊김';
    b.className = `badge conn ${ok ? 'ok' : 'bad'}`;
    if (currentTab === 'register') renderRegisterOfflineNote();
  });

  today = seoulDate(store.serverNow());
  initRegister(); initBoard(); initTeacher(); initHistory();

  store.onAuth((a) => {
    auth = { ...a, ready: true };
    $('#whoami').textContent = a.user ? `${a.user.email}${a.role ? ` (${ROLE_NAME[a.role] || a.role})` : ''}` : '';
    $('#logoutBtn').classList.toggle('hidden', !a.user || isDemo);
    resubscribe();
    showTab(currentTab || lock || location.hash.slice(1) || defaultTab());
  });
  $('#logoutBtn').addEventListener('click', async () => { if (await uiConfirm('로그아웃할까요?')) await store.signOut(); });

  setInterval(tick, 1000);
}

function defaultTab() {
  return { kiosk: 'register', board: 'board', teacher: 'teacher' }[auth.role] || 'register';
}
const can = (tab) => NEED[tab].includes(auth.role);

function resubscribe() {
  unsubs.forEach((u) => { try { u(); } catch { /* 무시 */ } });
  unsubs = [];
  kioskRoster = {}; roster = {}; daySessions = {};
  const r = auth.role;
  const onErr = (e) => console.warn('구독 오류', e?.message);
  if (r === 'kiosk' || r === 'teacher') unsubs.push(store.subscribeKioskRoster((v) => { kioskRoster = v; if (currentTab === 'register') refreshRegisterNames(); }, onErr));
  if (r === 'teacher') unsubs.push(store.subscribeRoster((v) => { roster = v; renderRoster(); }, onErr));
  if (r === 'board' || r === 'teacher') {
    unsubs.push(store.subscribeDay(today, (v) => { daySessions = v; renderBoard(); renderTeacherToday(); }, onErr));
  }
}

function tick() {
  const now = store.serverNow();
  const d = seoulDate(now);
  if (d !== today) { // 날짜가 바뀌면 새 일일 현황으로 전환 (지난 기록은 그대로 보존)
    today = d;
    celebrated = new Set(); boardPrimed = false;
    resubscribe();
  }
  if (currentTab === 'board') renderBoard();
  if (currentTab === 'teacher') tickTeacher();
}

// ───────────── 탭 전환 & 권한 확인 ─────────────
function showTab(tab) {
  if (!TABS.includes(tab)) tab = defaultTab();
  const lock = params.get('view');
  if (TABS.includes(lock)) tab = lock;
  currentTab = tab;
  $$('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  TABS.forEach((t) => { $(`#tab-${t}`).hidden = t !== tab; });
  const panel = $(`#tab-${tab}`);
  const gate = panel.querySelector('.gate');
  if (!auth.ready) return;
  if (can(tab)) {
    gate?.remove();
    panel.classList.remove('is-gated');
    if (tab === 'register') renderRegister();
    if (tab === 'board') { boardPrimed = false; renderBoard(); }
    if (tab === 'teacher') renderTeacherToday();
    if (tab === 'history' && !historyLoaded) loadHistory();
  } else {
    showGate(panel, tab);
  }
}

function showGate(panel, tab) {
  panel.querySelector('.gate')?.remove();
  panel.classList.add('is-gated');
  const g = document.createElement('div');
  g.className = 'gate';
  g.append($('#loginTpl').content.cloneNode(true));
  const titles = { register: '학생 등록용 기기 로그인', board: '전광판 기기 로그인', teacher: '교사 로그인', history: '교사 로그인' };
  const descs = {
    register: "입구 태블릿은 '등록용 태블릿' 계정(또는 교사 계정)으로 한 번 로그인하면 이후에는 자동으로 유지됩니다.",
    board: "전광판 화면은 '전광판' 계정(또는 교사 계정)으로 로그인해야 볼 수 있습니다.",
    teacher: '기록 수정·삭제, 운동 중지·종료, 스탬프 지급은 교사 계정으로만 할 수 있습니다.',
    history: '누적 운동기록은 교사 계정으로만 볼 수 있습니다.',
  };
  $('.login-title', g).textContent = titles[tab];
  let desc = descs[tab];
  if (auth.user && auth.role) desc = `현재 '${ROLE_NAME[auth.role] || auth.role}' 계정으로 로그인되어 있습니다. ` + desc + ' 다른 계정으로 로그인하면 이 기기의 현재 로그인이 바뀝니다.';
  if (auth.user && !auth.role) desc = `현재 계정(${auth.user.email})에는 권한이 지정되지 않았습니다. 설치 안내서 5단계(계정 권한 지정)를 확인해 주세요.`;
  $('.login-desc', g).textContent = desc;
  $('.login-form', g).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target; const err = $('.login-err', g);
    err.textContent = '';
    f.querySelector('button').disabled = true;
    try { await store.signIn(f.email.value.trim(), f.pw.value); } catch (ex) {
      err.textContent = /invalid|wrong|user-not-found|credential/i.test(ex.code || ex.message) ? '이메일 또는 비밀번호가 올바르지 않습니다.' : `로그인 실패: ${ex.code || ex.message}`;
    } finally { f.querySelector('button').disabled = false; }
  });
  panel.prepend(g);
}

// ═════════════ 1. 학생 등록 ═════════════
const reg = { step: 'grade', grade: null, sid: null, timer: null, busy: false };
function initRegister() {}

function renderRegister() {
  const w = $('#regWrap');
  clearTimeout(reg.timer);
  if (reg.step === 'grade') {
    w.innerHTML = `
      <div class="reg-title">오늘도 15분 운동 도전! 💪</div>
      <p class="reg-sub">먼저 <b>학년</b>을 눌러 주세요</p>
      <div class="grade-grid">${GRADES.map((g) => `<button class="grade-btn g${g}" data-g="${g}">${g}학년</button>`).join('')}</div>`;
    $$('.grade-btn', w).forEach((b) => b.addEventListener('click', () => { reg.grade = +b.dataset.g; reg.step = 'names'; renderRegister(); }));
  } else if (reg.step === 'names') {
    w.innerHTML = `
      <div class="reg-nav"><button class="back-btn" id="regBack">← 학년 다시 고르기</button><span class="pill g${reg.grade}">${reg.grade}학년</span></div>
      <div class="reg-title" style="font-size:clamp(1.4rem,3vw,2.2rem)">내 이름을 눌러 주세요</div>
      <div class="name-grid" id="nameGrid"></div>`;
    $('#regBack').addEventListener('click', resetRegister);
    refreshRegisterNames();
  } else if (reg.step === 'confirm') {
    const st = kioskRoster[reg.sid];
    w.innerHTML = `
      <div class="confirm-card">
        <span class="pill g${reg.grade}">${reg.grade}학년</span>
        <div class="confirm-name">${esc(st?.n)}</div>
        <button class="start-btn" id="startBtn">운동 시작!</button>
        <button class="cancel-btn" id="regCancel">내 이름이 아니에요 (돌아가기)</button>
      </div>`;
    $('#startBtn').addEventListener('click', doStart);
    $('#regCancel').addEventListener('click', () => { reg.step = 'names'; renderRegister(); });
  }
  renderRegisterOfflineNote();
}
function renderRegisterOfflineNote() {
  const w = $('#regWrap');
  if (!w) return;
  w.querySelector('.offline-note')?.remove();
  const btn = $('#startBtn');
  if (!connected) {
    const n = document.createElement('div');
    n.className = 'offline-note';
    n.textContent = '⚠ 인터넷 연결이 끊겨 있어요. 지금은 등록할 수 없어요. 선생님께 알려 주세요.';
    w.append(n);
  }
  if (btn && !reg.busy) btn.disabled = !connected;
}
function refreshRegisterNames() {
  const grid = $('#nameGrid');
  if (!grid) return;
  const list = Object.entries(kioskRoster).filter(([, s]) => s.g === reg.grade).sort((a, b) => koSort(a[1].n, b[1].n));
  if (!list.length) { grid.innerHTML = '<p class="reg-sub" style="grid-column:1/-1">이 학년의 명단이 아직 없어요. 선생님께 알려 주세요.</p>'; return; }
  grid.innerHTML = list.map(([id, s]) => `<button class="name-btn" data-id="${esc(id)}">${esc(s.n)}</button>`).join('');
  $$('.name-btn', grid).forEach((b) => b.addEventListener('click', () => { reg.sid = b.dataset.id; reg.step = 'confirm'; renderRegister(); }));
}
function resetRegister() { clearTimeout(reg.timer); Object.assign(reg, { step: 'grade', grade: null, sid: null, busy: false }); renderRegister(); }

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('TIMEOUT')), ms))]);

async function doStart() {
  if (reg.busy) return;
  const st = kioskRoster[reg.sid];
  if (!st) return resetRegister();
  if (!connected) return renderRegisterOfflineNote();
  reg.busy = true;
  const btn = $('#startBtn');
  btn.disabled = true; btn.textContent = '저장하는 중…';
  const date = seoulDate(store.serverNow());
  const name = st.n;
  try {
    const existing = await withTimeout(store.getSession(date, reg.sid), SAVE_TIMEOUT);
    if (existing) return showAlready(name, existing);
    await withTimeout(store.startSession(date, reg.sid, { name, grade: st.g }), SAVE_TIMEOUT);
    showResult('ok', `${esc(name)} 학생, 운동 시작!<br>15분 운동에 도전해 보세요!`, '훌라후프와 줄넘기, 자유롭게 즐겨요 🎉', 3000);
  } catch (e) {
    // 동시에 두 번 누른 경우 등: 이미 기록이 있으면 '이미 운동 중' 안내
    try {
      const again = await withTimeout(store.getSession(date, reg.sid), 4000);
      if (again) return showAlready(name, again);
    } catch { /* 확인 불가 */ }
    showResult('err', '저장이 확인되지 않았어요 😥', '아직 등록되지 않았을 수 있어요. 다시 한 번 시도하거나 선생님께 알려 주세요.', 5000);
  }
}
function showAlready(name, s) {
  if (s.status === 'ended') {
    showResult('warn', `${esc(name)} 학생은<br>오늘 운동이 이미 끝났어요`, '다시 운동하려면 선생님께 말씀해 주세요.', 4000);
  } else {
    showResult('warn', `${esc(name)} 학생은<br>이미 운동 중이에요! 💪`, `${seoulTime(s.startAt)}에 시작했어요. 전광판에서 내 기록을 확인해 보세요.`, 4000);
  }
}
function showResult(kind, bigHtml, sub, ms) {
  reg.step = 'result';
  $('#regWrap').innerHTML = `<div class="result-card ${kind}"><p class="big">${bigHtml}</p><p class="sub">${esc(sub)}</p></div>`;
  reg.busy = false;
  clearTimeout(reg.timer);
  reg.timer = setTimeout(resetRegister, ms); // 자동으로 첫 화면 복귀
}

// ═════════════ 2. 실시간 운동현황 (전광판) ═════════════
let celebrated = new Set();
let boardPrimed = false;
const rowEls = new Map();
let toastTimer = null;

function initBoard() {
  $('#fsBtn').addEventListener('click', () => {
    const el = $('#tab-board');
    if (document.fullscreenElement) document.exitFullscreen();
    else (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el);
  });
  window.addEventListener('resize', () => currentTab === 'board' && renderBoard());
  document.addEventListener('fullscreenchange', () => setTimeout(renderBoard, 50));
}

function boardItems(now) {
  return Object.entries(daySessions).map(([sid, s]) => {
    const ms = elapsedMs(s, now, today);
    return { sid, s, ms, done: ms >= GOAL_MS };
  }).sort((a, b) => (b.ms - a.ms) || ((a.s.startAt || 0) - (b.s.startAt || 0)));
}

function renderBoard() {
  if (currentTab !== 'board' || !can('board')) return;
  const now = store.serverNow();
  $('#boardClock').textContent = `${seoulLongDate(now)}  ${seoulTimeSec(now)}`;
  const items = boardItems(now);
  $('#stJoin').textContent = items.length;
  $('#stGoal').textContent = items.filter((i) => i.done).length;
  $('#stRun').textContent = items.filter((i) => i.s.status === 'running').length;
  $('#boardEmpty').classList.toggle('hidden', items.length > 0);

  // 화면 크기에 맞춰 줄 높이·글자 크기 계산 (10명은 항상 한 화면에)
  const list = $('#boardList');
  const H = list.clientHeight - 12, W = list.clientWidth - 20;
  const n = Math.max(items.length, 1);
  const MAX_ROWS_PER_COL = 16;
  const cols = Math.max(1, Math.ceil(n / MAX_ROWS_PER_COL));
  const rowsPerCol = Math.ceil(n / cols);
  const rowH = Math.min(H / 10, H / Math.max(rowsPerCol, 1));
  const colW = (W - (cols - 1) * W * 0.02) / cols;
  const fs = Math.max(12, Math.min(rowH * 0.55, colW / 19));
  list.style.setProperty('--cols', cols);
  list.style.setProperty('--rowh', `${rowH}px`);
  list.style.setProperty('--fs', `${fs}px`);
  list.style.gridAutoFlow = cols > 1 ? 'column' : 'row';
  list.style.gridTemplateRows = cols > 1 ? `repeat(${rowsPerCol}, ${rowH}px)` : '';

  const seen = new Set();
  items.forEach((it, idx) => {
    seen.add(it.sid);
    let el = rowEls.get(it.sid);
    if (!el) {
      el = document.createElement('div');
      el.className = 'brow';
      el.innerHTML = '<span class="rank"></span><span class="nm"></span><div class="gauge"><div class="fill"></div><div class="msg"></div></div><span class="tm"></span>';
      rowEls.set(it.sid, el);
    }
    const pct = Math.min(100, (it.ms / GOAL_MS) * 100);
    el.querySelector('.rank').textContent = idx + 1;
    el.querySelector('.nm').textContent = it.s.name;
    el.querySelector('.fill').style.width = `${pct}%`;
    el.querySelector('.tm').textContent = mmss(it.ms);
    const msg = it.done ? '✓ 15분 달성!' : it.s.status === 'paused' ? '잠시 멈춤' : it.s.status === 'ended' ? '운동 종료' : '';
    el.querySelector('.msg').textContent = msg;
    el.classList.toggle('done', it.done);
    el.classList.toggle('paused', it.s.status === 'paused');
    el.classList.toggle('ended', it.s.status === 'ended');
    // 최초 목표 달성 시 짧은 축하
    if (it.done && !celebrated.has(it.sid)) {
      celebrated.add(it.sid);
      if (boardPrimed && it.s.status === 'running') celebrate(el, it.s.name);
    }
    if (list.children[idx] !== el) list.insertBefore(el, list.children[idx] || null);
  });
  for (const [sid, el] of rowEls) if (!seen.has(sid)) { el.remove(); rowEls.delete(sid); }
  boardPrimed = true;
}
function celebrate(el, name) {
  el.classList.remove('celebrate'); void el.offsetWidth; el.classList.add('celebrate');
  const t = $('#celebrate');
  t.textContent = `🎉 ${name} 학생, 15분 달성! 🎉`;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 3500);
}

// ═════════════ 3. 교사 관리 ═════════════
function initTeacher() {
  $$('.admin-sub button').forEach((b) => b.addEventListener('click', () => {
    $$('.admin-sub button').forEach((x) => x.classList.toggle('on', x === b));
    $('#sub-today').hidden = b.dataset.sub !== 'today';
    $('#sub-roster').hidden = b.dataset.sub !== 'roster';
  }));
  $('#endAllBtn').addEventListener('click', endAll);
  $('#todayTable tbody').addEventListener('click', onTeacherAction);
  $('#demoPlus').addEventListener('click', () => store.demoAddMinute?.());
  $('#demoOffline').addEventListener('click', (e) => {
    const off = !store.demoIsOffline();
    store.demoSetOffline(off);
    e.target.textContent = off ? '데모: 연결 복구' : '데모: 연결 끊기';
  });
  $('#demoReset').addEventListener('click', async () => { if (await uiConfirm('데모 데이터를 처음 상태로 되돌릴까요?')) { store.demoReset(); historyLoaded = false; } });
  initRoster();
  initEditDialog();
}

const STATUS_NAME = { running: '운동 중', paused: '중지', ended: '종료' };
function renderTeacherToday() {
  if (!can('teacher')) return;
  const now = store.serverNow();
  $('#tDate').textContent = seoulLongDate(now);
  const rows = Object.entries(daySessions).sort((a, b) => (b[1].startAt || 0) - (a[1].startAt || 0));
  $('#todayEmpty').classList.toggle('hidden', rows.length > 0);
  $('#todayTable tbody').innerHTML = rows.map(([sid, s]) => {
    const ms = elapsedMs(s, now, today);
    const done = ms >= GOAL_MS;
    return `<tr data-sid="${esc(sid)}">
      <td>${esc(s.grade)}학년</td>
      <td class="left"><b>${esc(s.name)}</b></td>
      <td>${seoulTime(s.startAt)}</td>
      <td>${s.status === 'ended' ? seoulTime(s.endAt) : '-'}</td>
      <td class="t-tm" style="font-variant-numeric:tabular-nums">${mmss(ms)}</td>
      <td><span class="st ${s.status}">${STATUS_NAME[s.status] || s.status}</span></td>
      <td class="t-goal">${done ? '<span class="yes">✓ 달성</span>' : '<span class="no">미달성</span>'}</td>
      <td><button class="stamp-btn ${s.stamp ? 'on' : ''}" data-act="stamp" ${!s.stamp && !done ? 'disabled title="15분 이상 운동한 학생만 지급할 수 있습니다"' : ''}>${s.stamp ? '⭐ 지급됨' : '지급하기'}</button></td>
      <td><div class="acts">
        ${s.status === 'running' ? '<button data-act="pause">중지</button>' : '<button data-act="resume">재개</button>'}
        ${s.status !== 'ended' ? '<button data-act="end">종료</button>' : ''}
        <button data-act="edit">수정</button>
        <button data-act="del" class="danger">삭제</button>
      </div></td></tr>`;
  }).join('');
  updateTeacherSummary(now);
}
function tickTeacher() {
  const now = store.serverNow();
  $$('#todayTable tbody tr').forEach((tr) => {
    const s = daySessions[tr.dataset.sid];
    if (!s) return;
    const ms = elapsedMs(s, now, today);
    const done = ms >= GOAL_MS;
    tr.querySelector('.t-tm').textContent = mmss(ms);
    tr.querySelector('.t-goal').innerHTML = done ? '<span class="yes">✓ 달성</span>' : '<span class="no">미달성</span>';
    const sb = tr.querySelector('.stamp-btn');
    if (!s.stamp) sb.disabled = !done;
  });
  updateTeacherSummary(now);
}
function updateTeacherSummary(now) {
  const list = Object.values(daySessions);
  const goal = list.filter((s) => elapsedMs(s, now, today) >= GOAL_MS).length;
  $('#tSummary').textContent = `참여 ${list.length}명 · 운동 중 ${list.filter((s) => s.status === 'running').length}명 · 15분 달성 ${goal}명 · 스탬프 ${list.filter((s) => s.stamp).length}명`;
}

async function act(fn) {
  try { await fn(); } catch (e) { uiAlert(`저장하지 못했습니다: ${e.code || e.message}`); }
}
async function onTeacherAction(e) {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const sid = b.closest('tr').dataset.sid;
  const s = daySessions[sid];
  if (!s) return;
  const now = store.serverNow();
  const a = b.dataset.act;
  if (a === 'pause') act(() => store.updateSession(today, sid, { status: 'paused', accumulatedMs: elapsedMs(s, now), runStartedAt: null }));
  if (a === 'resume') act(() => store.updateSession(today, sid, { status: 'running', runStartedAt: NOW, endAt: null }));
  if (a === 'end') act(() => store.updateSession(today, sid, { status: 'ended', accumulatedMs: elapsedMs(s, now), runStartedAt: null, endAt: NOW }));
  if (a === 'del' && await uiConfirm(`${s.name} 학생의 오늘 기록을 삭제할까요? 되돌릴 수 없습니다.`)) act(() => store.deleteSession(today, sid));
  if (a === 'edit') openEdit(sid);
  if (a === 'stamp') {
    if (s.stamp) {
      if (await uiConfirm(`${s.name} 학생의 하루완료 스탬프 지급을 취소할까요?`)) act(() => store.updateSession(today, sid, { stamp: false, stampAt: null }));
    } else if (elapsedMs(s, now) >= GOAL_MS) {
      act(() => store.updateSession(today, sid, { stamp: true, stampAt: NOW })); // 날짜별 학생당 1개(한 기록에 한 번만)
    }
  }
}
async function endAll() {
  const targets = Object.entries(daySessions).filter(([, s]) => s.status !== 'ended');
  if (!targets.length) return uiAlert('종료할 학생이 없습니다.');
  if (!await uiConfirm(`운동 중·중지 상태인 학생 ${targets.length}명을 모두 종료할까요?`)) return;
  const now = store.serverNow();
  act(() => Promise.all(targets.map(([sid, s]) => store.updateSession(today, sid, { status: 'ended', accumulatedMs: elapsedMs(s, now), runStartedAt: null, endAt: NOW }))));
}

// 기록 수정 창
let editSid = null;
function initEditDialog() {
  const dlg = $('#editDlg');
  dlg.addEventListener('close', async () => {
    if (dlg.returnValue !== 'ok' || !editSid) return;
    const f = $('#editForm');
    const s = daySessions[editSid];
    if (!s) return;
    const ms = ((+f.min.value || 0) * 60 + Math.min(59, +f.sec.value || 0)) * 1000;
    const patch = { accumulatedMs: ms, runStartedAt: s.status === 'running' ? NOW : null };
    if (f.start.value) patch.startAt = seoulToMs(today, f.start.value);
    if (s.status === 'ended' && s.endAt && patch.startAt) patch.endAt = Math.max(s.endAt, patch.startAt + ms);
    const target = f.sid.value;
    if (target && target !== editSid) {
      if (daySessions[target]) return uiAlert('선택한 학생은 오늘 이미 기록이 있습니다. 그 기록을 먼저 확인해 주세요.');
      const t = roster[target];
      const label = buildLabels(roster)[target]?.label || t.name;
      act(() => store.moveSession(today, editSid, target, { ...s, ...patch, name: label, grade: t.grade }));
    } else {
      act(() => store.updateSession(today, editSid, patch));
    }
  });
}
function openEdit(sid) {
  const s = daySessions[sid];
  editSid = sid;
  const f = $('#editForm');
  const labels = buildLabels(roster);
  const opts = Object.entries(roster).sort((a, b) => (a[1].grade - b[1].grade) || koSort(labels[a[0]].label, labels[b[0]].label));
  $('#editSid').innerHTML = (roster[sid] ? '' : `<option value="${esc(sid)}">${esc(s.grade)}학년 ${esc(s.name)} (현재)</option>`)
    + opts.map(([id, st]) => `<option value="${esc(id)}" ${id === sid ? 'selected' : ''}>${st.grade}학년 ${esc(labels[id].label)} (${st.cls}반 ${st.num}번)</option>`).join('');
  const now = store.serverNow();
  const ms = elapsedMs(s, now, today);
  f.start.value = s.startAt ? seoulTime(s.startAt).replace(/\s/g, '') : '';
  f.min.value = Math.floor(ms / 60000);
  f.sec.value = Math.floor(ms / 1000) % 60;
  $('#editDlg').showModal();
}

// 명렬표 관리
let pendingRoster = null;
function initRoster() {
  $('#rosterFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    $('#rosterText').value = await readTextFile(file);
    e.target.value = '';
    previewRoster();
  });
  $('#rosterParse').addEventListener('click', previewRoster);
  $('#rosterGrade').addEventListener('change', renderRoster);
  $('#rosterSearch').addEventListener('input', renderRoster);
  $('#addStudent').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target;
    const st = { grade: +f.grade.value, cls: +f.cls.value, num: +f.num.value, name: f.name.value.replace(/\s+/g, ''), tag: '' };
    if (Object.values(roster).some((x) => x.grade === st.grade && x.cls === st.cls && x.num === st.num)) return uiAlert('같은 학년·반·번호의 학생이 이미 있습니다.');
    act(async () => { await store.saveRoster({ ...roster, [store.newStudentId()]: st }); f.reset(); });
  });
  $('#rosterTable tbody').addEventListener('change', (e) => {
    const tr = e.target.closest('tr'); if (!tr) return;
    const id = tr.dataset.id;
    const next = { ...roster, [id]: { ...roster[id] } };
    if (e.target.classList.contains('tag')) next[id].tag = e.target.value.trim().slice(0, 6);
    if (e.target.classList.contains('nm-edit')) { const v = e.target.value.replace(/\s+/g, ''); if (!v) return renderRoster(); next[id].name = v; }
    act(() => store.saveRoster(next));
  });
  $('#rosterTable tbody').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-del]'); if (!b) return;
    const id = b.dataset.del;
    if (!await uiConfirm(`${roster[id].grade}학년 ${roster[id].name} 학생을 명렬표에서 삭제할까요? (지난 운동 기록은 보존됩니다)`)) return;
    const next = { ...roster }; delete next[id];
    act(() => store.saveRoster(next));
  });
}
function previewRoster() {
  const { rows, errors } = parseRosterText($('#rosterText').value);
  const box = $('#rosterPreview');
  if (!rows.length && !errors.length) { box.innerHTML = '<p class="muted">붙여 넣은 내용이 없습니다.</p>'; return; }
  const by = GRADES.map((g) => `${g}학년 ${rows.filter((r) => r.grade === g).length}명`).join(' · ');
  const keyCount = {};
  rows.forEach((r) => { const k = `${r.grade}-${r.cls}-${r.num}`; keyCount[k] = (keyCount[k] || 0) + 1; });
  const dupKeys = Object.entries(keyCount).filter(([, c]) => c > 1).map(([k]) => k);
  const nameCount = {};
  rows.forEach((r) => { const k = `${r.grade}학년 ${r.name}`; nameCount[k] = (nameCount[k] || 0) + 1; });
  const sameNames = Object.entries(nameCount).filter(([, c]) => c > 1).map(([k, c]) => `${k}(${c}명)`);
  pendingRoster = dupKeys.length ? null : rows;
  box.innerHTML = `
    <p><b>읽은 학생 ${rows.length}명</b> — ${by}</p>
    ${sameNames.length ? `<p>동명이인: ${esc(sameNames.join(', '))} → 학생 화면에 ①② 구분표시가 붙습니다.</p>` : ''}
    ${dupKeys.length ? `<p class="err">같은 학년·반·번호가 중복됩니다: ${esc(dupKeys.join(', '))} — 고친 뒤 다시 미리보기를 눌러 주세요.</p>` : ''}
    ${errors.length ? `<div class="err">${errors.slice(0, 8).map(esc).join('<br>')}${errors.length > 8 ? `<br>…외 ${errors.length - 8}줄` : ''}</div>` : ''}
    ${pendingRoster && rows.length ? '<button class="btn-primary" id="rosterSave">이 명단 저장하기</button>' : ''}`;
  $('#rosterSave')?.addEventListener('click', saveParsedRoster);
}
async function saveParsedRoster() {
  if (!pendingRoster) return;
  const mode = $('input[name="rmode"]:checked').value;
  if (mode === 'replace' && !await uiConfirm('전체 교체하면 새 명단에 없는 학생은 명렬표에서 삭제됩니다. (지난 운동 기록은 보존됩니다) 계속할까요?')) return;
  const byKey = {};
  for (const [id, s] of Object.entries(roster)) byKey[`${s.grade}-${s.cls}-${s.num}`] = id;
  const next = mode === 'replace' ? {} : { ...roster };
  for (const r of pendingRoster) {
    const k = `${r.grade}-${r.cls}-${r.num}`;
    const id = byKey[k] || store.newStudentId(); // 같은 학년·반·번호면 같은 학생(고유번호 유지)
    next[id] = { ...(roster[id] || { tag: '' }), ...r };
  }
  act(async () => {
    await store.saveRoster(next);
    $('#rosterPreview').innerHTML = `<p class="yes">저장했습니다. 현재 명렬표 ${Object.keys(next).length}명</p>`;
    $('#rosterText').value = ''; pendingRoster = null;
  });
}
function renderRoster() {
  if (!can('teacher')) return;
  const g = +$('#rosterGrade').value || null;
  const q = $('#rosterSearch').value.trim();
  const labels = buildLabels(roster);
  const list = Object.entries(roster)
    .filter(([, s]) => (!g || s.grade === g) && (!q || s.name.includes(q)))
    .sort((a, b) => (a[1].grade - b[1].grade) || (a[1].cls - b[1].cls) || (a[1].num - b[1].num));
  $('#rosterCount').textContent = `${list.length}명 / 전체 ${Object.keys(roster).length}명`;
  $('#rosterTable tbody').innerHTML = list.length ? list.map(([id, s]) => `
    <tr data-id="${esc(id)}" class="${labels[id].dup ? 'dup' : ''}">
      <td>${s.grade}</td><td>${s.cls}</td><td>${s.num}</td>
      <td><input class="nm-edit" value="${esc(s.name)}"></td>
      <td><input class="tag" value="${esc(s.tag || '')}" placeholder="${labels[id].dup ? '자동' : ''}" maxlength="6"></td>
      <td><b>${esc(labels[id].label)}</b></td>
      <td><button class="btn-ghost small" data-del="${esc(id)}">삭제</button></td>
    </tr>`).join('') : '<tr><td colspan="7" class="muted">명렬표가 비어 있습니다. 위에서 명단을 올려 주세요.</td></tr>';
}

// ═════════════ 4. 누적 운동기록 ═════════════
let historyLoaded = false;
let hData = {};
let hView = 'student';
function initHistory() {
  const t = seoulDate(store.serverNow());
  $('#hTo').value = t;
  $('#hFrom').value = addDays(t, -29);
  $('#hLoad').addEventListener('click', loadHistory);
  $('#hFrom').addEventListener('change', loadHistory);
  $('#hTo').addEventListener('change', loadHistory);
  $('#hGrade').addEventListener('change', renderHistory);
  $('#hName').addEventListener('input', renderHistory);
  $$('.seg button').forEach((b) => b.addEventListener('click', () => {
    hView = b.dataset.hv;
    $$('.seg button').forEach((x) => x.classList.toggle('on', x === b));
    renderHistory();
  }));
  $('#hCsv').addEventListener('click', historyCsv);
}
async function loadHistory() {
  if (!can('history')) return;
  historyLoaded = true;
  $('#hResult').innerHTML = '<p class="empty-msg">불러오는 중…</p>';
  try {
    hData = await store.getDays($('#hFrom').value, $('#hTo').value);
  } catch (e) {
    $('#hResult').innerHTML = `<p class="empty-msg">불러오지 못했습니다: ${esc(e.code || e.message)}</p>`; return;
  }
  renderHistory();
}
function historyRecords() {
  const now = store.serverNow();
  const g = +$('#hGrade').value || null;
  const q = $('#hName').value.trim();
  const recs = [];
  for (const [date, d] of Object.entries(hData)) {
    for (const [sid, s] of Object.entries(d.sessions || {})) {
      if (g && s.grade !== g) continue;
      if (q && !String(s.name).includes(q)) continue;
      const ms = elapsedMs(s, now, date);
      recs.push({ date, sid, s, ms, done: ms >= GOAL_MS });
    }
  }
  return recs;
}
function studentAgg(recs) {
  const m = {};
  for (const r of recs) {
    const a = (m[r.sid] ||= { sid: r.sid, name: r.s.name, grade: r.s.grade, days: 0, ms: 0, goals: 0, stamps: 0, last: '' });
    a.days++; a.ms += r.ms; if (r.done) a.goals++; if (r.s.stamp) a.stamps++;
    if (r.date >= a.last) { a.last = r.date; a.name = r.s.name; a.grade = r.s.grade; }
  }
  return Object.values(m).sort((a, b) => (a.grade - b.grade) || koSort(a.name, b.name));
}
function renderHistory() {
  const recs = historyRecords();
  const dates = [...new Set(recs.map((r) => r.date))].sort().reverse();
  $('#hSummary').textContent = `${$('#hFrom').value} ~ ${$('#hTo').value} · 운동한 날 ${dates.length}일 · 참여 기록 ${recs.length}건 · 학생 ${new Set(recs.map((r) => r.sid)).size}명`;
  const box = $('#hResult');
  if (!recs.length) { box.innerHTML = '<p class="empty-msg">조건에 맞는 기록이 없습니다.</p>'; return; }
  if (hView === 'student') {
    box.innerHTML = `<table class="grid"><thead><tr><th>학년</th><th>이름</th><th>참여 일수</th><th>누적 운동시간</th><th>15분 달성 횟수</th><th>하루완료 스탬프</th><th>최근 참여일</th></tr></thead><tbody>
      ${studentAgg(recs).map((a) => `<tr><td>${a.grade}학년</td><td class="left"><b>${esc(a.name)}</b></td><td>${a.days}일</td><td>${hms(a.ms)}</td><td>${a.goals}회</td><td>⭐ ${a.stamps}개</td><td>${a.last}</td></tr>`).join('')}
    </tbody></table>`;
  } else {
    box.innerHTML = dates.map((d) => {
      const rs = recs.filter((r) => r.date === d).sort((a, b) => (a.s.grade - b.s.grade) || koSort(a.s.name, b.s.name));
      return `<div class="date-block"><h4>${seoulLongDate(new Date(`${d}T12:00:00+09:00`).getTime())} — 참여 ${rs.length}명 · 15분 달성 ${rs.filter((r) => r.done).length}명 · 스탬프 ${rs.filter((r) => r.s.stamp).length}개</h4>
        <div class="chips">${rs.map((r) => `<span class="chip ${r.done ? 'g' : ''}">${r.s.grade}학년 ${esc(r.s.name)} <span class="s">${mmss(r.ms)}${r.s.stamp ? ' ⭐' : ''}</span></span>`).join('')}</div></div>`;
    }).join('');
  }
}
function historyCsv() {
  const recs = historyRecords();
  if (!recs.length) return uiAlert('내려받을 기록이 없습니다.');
  const range = `${$('#hFrom').value}_${$('#hTo').value}`;
  if (hView === 'student') {
    csvDownload(`울림터_학생별누적_${range}.csv`, [
      ['학년', '이름', '참여 일수', '누적 운동시간(분)', '누적 운동시간', '15분 달성 횟수', '하루완료 스탬프 개수', '최근 참여일'],
      ...studentAgg(recs).map((a) => [a.grade, a.name, a.days, (a.ms / 60000).toFixed(1), hms(a.ms), a.goals, a.stamps, a.last]),
    ]);
  } else {
    const rows = recs.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.s.grade - b.s.grade) || koSort(a.s.name, b.s.name)));
    csvDownload(`울림터_날짜별참여명단_${range}.csv`, [
      ['날짜', '학년', '이름', '시작 시각', '종료 시각', '운동시간(MM:SS)', '운동시간(분)', '15분 달성', '하루완료 스탬프', '상태'],
      ...rows.map((r) => [r.date, r.s.grade, r.s.name, seoulTime(r.s.startAt), r.s.status === 'ended' ? seoulTime(r.s.endAt) : '', mmss(r.ms), (r.ms / 60000).toFixed(1), r.done ? 'O' : 'X', r.s.stamp ? 'O' : 'X', STATUS_NAME[r.s.status] || r.s.status]),
    ]);
  }
}
