// 데모 저장소: Firebase 연결 전 기능 시험용 (가상 학생 10명)
// 이 브라우저 안에서만 저장되며, 같은 브라우저의 다른 탭과는 실시간으로 연동된다.
import { seoulDate, addDays, buildLabels, GOAL_MS } from './util.js';

const KEY = 'ulimteo-demo-v1';
export const NOW = '__SERVER_NOW__';

const DEMO_STUDENTS = [
  [3, 1, 4, '김가온'], [3, 2, 7, '박하늘'],
  [4, 1, 2, '이서윤'], [4, 1, 15, '최지우'], [4, 2, 9, '정도윤'],
  [5, 1, 3, '김민준'], [5, 2, 3, '김민준'], [5, 1, 11, '이유나'],
  [6, 1, 6, '박서현'], [6, 2, 12, '한예린'],
];

function seed() {
  const now = Date.now();
  const today = seoulDate(now);
  const roster = {};
  DEMO_STUDENTS.forEach(([grade, cls, num, name], i) => { roster[`demo${String(i + 1).padStart(2, '0')}`] = { grade, cls, num, name, tag: '' }; });
  const labels = buildLabels(roster);
  const ids = Object.keys(roster);
  const mk = (id, minAgo, extra = {}) => ({
    name: labels[id].label, grade: roster[id].grade, status: 'running',
    startAt: now - minAgo * 60000, runStartedAt: now - minAgo * 60000, accumulatedMs: 0, stamp: false, ...extra,
  });
  const days = {};
  // 오늘: 7명 운동 중(시간 다양), 1명 일시정지
  days[today] = { sessions: {
    demo01: mk('demo01', 20.2), demo03: mk('demo03', 17.2), demo09: mk('demo09', 15.05),
    demo08: mk('demo08', 13.6), demo04: mk('demo04', 12.2), demo06: mk('demo06', 8.4),
    demo10: mk('demo10', 2.1),
    demo05: { ...mk('demo05', 9), status: 'paused', runStartedAt: null, accumulatedMs: 6.5 * 60000 },
  } };
  // 지난 4일 기록
  for (let d = 1; d <= 4; d++) {
    const date = addDays(today, -d);
    const base = new Date(`${date}T12:40:00+09:00`).getTime();
    const sessions = {};
    ids.forEach((id, i) => {
      if ((i + d) % 3 === 0) return; // 일부 결석
      const mins = 8 + ((i * 7 + d * 5) % 14);
      const start = base + (i % 4) * 60000;
      const acc = mins * 60000 + (i * 13 % 60) * 1000;
      sessions[id] = { name: labels[id].label, grade: roster[id].grade, status: 'ended', startAt: start, runStartedAt: null,
        accumulatedMs: acc, endAt: start + acc, stamp: acc >= GOAL_MS, stampAt: acc >= GOAL_MS ? start + acc + 60000 : null };
    });
    days[date] = { sessions };
  }
  return { roster, kioskRoster: kioskOf(roster), days };
}
function kioskOf(roster) {
  const labels = buildLabels(roster);
  const k = {};
  for (const [id, s] of Object.entries(roster)) k[id] = { g: s.grade, n: labels[id].label };
  return k;
}

export function createDemoStore() {
  let state;
  try { state = JSON.parse(localStorage.getItem(KEY)); } catch { state = null; }
  if (!state || !state.roster) { state = seed(); persist(); }
  const subs = new Set();
  let offline = false;
  let authCb = null;
  const connSubs = new Set();

  function persist() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* 저장 불가 환경 */ } }
  function emit() { subs.forEach((fn) => fn()); }
  function commit() { persist(); emit(); }
  window.addEventListener('storage', (e) => {
    if (e.key === KEY && e.newValue) { state = JSON.parse(e.newValue); emit(); }
  });
  const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
  const sub = (fn) => { subs.add(fn); fn(); return () => subs.delete(fn); };
  const fix = (patch) => {
    const out = {};
    for (const [k, v] of Object.entries(patch)) out[k] = v === NOW ? Date.now() : v;
    return out;
  };
  const wait = (ms = 120) => new Promise((res) => setTimeout(res, ms));
  const day = (date) => ((state.days[date] ||= { sessions: {} }).sessions);

  return {
    mode: 'demo',
    serverNow: () => Date.now(),
    onConnection(cb) { connSubs.add(cb); cb(!offline); return () => connSubs.delete(cb); },
    // 데모에서 기기별 화면 미리보기: ?demo&demoRole=kiosk 또는 board (로그인하면 교사로 전환)
    onAuth(cb) {
      authCb = cb;
      const role = new URLSearchParams(location.search).get('demoRole') || 'teacher';
      cb({ user: { uid: 'demo', email: '데모 모드' }, role });
      return () => {};
    },
    signIn: async () => { authCb?.({ user: { uid: 'demo', email: '데모 모드' }, role: 'teacher' }); },
    signOut: async () => {},

    subscribeKioskRoster: (cb) => sub(() => cb(clone(state.kioskRoster))),
    subscribeRoster: (cb) => sub(() => cb(clone(state.roster))),
    newStudentId: () => 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    async saveRoster(roster) { await wait(); state.roster = clone(roster); state.kioskRoster = kioskOf(roster); commit(); },

    subscribeDay: (date, cb) => sub(() => cb(clone(state.days[date]?.sessions || {}))),
    async getSession(date, sid) { await wait(80); return clone(state.days[date]?.sessions?.[sid] || null); },
    async startSession(date, sid, { name, grade }) {
      if (offline) return new Promise(() => {}); // 오프라인: 서버 확인이 오지 않는 상황 재현
      await wait();
      if (day(date)[sid]) throw new Error('PERMISSION_DENIED');
      const now = Date.now();
      day(date)[sid] = { name, grade, status: 'running', startAt: now, runStartedAt: now, accumulatedMs: 0, stamp: false };
      commit();
    },
    async updateSession(date, sid, patch) {
      await wait(60);
      const s = day(date)[sid];
      if (!s) return;
      for (const [k, v] of Object.entries(fix(patch))) { if (v === null) delete s[k]; else s[k] = v; }
      commit();
    },
    async deleteSession(date, sid) { await wait(60); delete day(date)[sid]; commit(); },
    async moveSession(date, fromSid, toSid, data) { await wait(60); delete day(date)[fromSid]; day(date)[toSid] = fix(data); commit(); },
    async getDays(from, to) {
      await wait();
      const out = {};
      for (const [d, v] of Object.entries(state.days)) if (d >= from && d <= to) out[d] = clone(v);
      return out;
    },

    // ── 데모 전용 도구 ──
    demoAddMinute() {
      // 운동 중인 학생 모두 1분 앞당기기 (15분 달성 테스트용)
      for (const s of Object.values(day(seoulDate(Date.now())))) {
        if (s.status === 'running' && s.runStartedAt) { s.runStartedAt -= 60000; s.startAt -= 60000; }
        else if (s.status === 'paused') s.accumulatedMs += 60000;
      }
      commit();
    },
    demoSetOffline(v) { offline = v; connSubs.forEach((cb) => cb(!v)); },
    demoIsOffline: () => offline,
    demoReset() { state = seed(); commit(); },
  };
}
