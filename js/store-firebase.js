// Firebase(Realtime Database + Authentication) 저장소
// 데모 저장소(store-demo.js)와 같은 함수 구조를 가진다.
import { buildLabels } from './util.js';

const V = '10.12.2';
export const NOW = '__SERVER_NOW__'; // 서버 시각으로 바꿔 저장할 자리 표시값

export async function createFirebaseStore(config) {
  const [{ initializeApp }, A, D] = await Promise.all([
    import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`),
    import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`),
    import(`https://www.gstatic.com/firebasejs/${V}/firebase-database.js`),
  ]);
  const app = initializeApp(config);
  const auth = A.getAuth(app);
  await A.setPersistence(auth, A.browserLocalPersistence); // 브라우저를 닫았다 열어도 기기 로그인 유지
  const db = D.getDatabase(app);
  const r = (p) => D.ref(db, p);

  // 서버 시각 보정값
  let offset = 0;
  D.onValue(r('.info/serverTimeOffset'), (snap) => { offset = snap.val() || 0; });
  const serverNow = () => Date.now() + offset;

  const fix = (obj) => {
    const out = {};
    for (const [k, v] of Object.entries(obj)) out[k] = v === NOW ? D.serverTimestamp() : v;
    return out;
  };

  return {
    mode: 'firebase',
    serverNow,

    onConnection(cb) {
      // 처음 몇 초는 '연결 중'으로 보고, 이후 끊기면 '연결 끊김'
      return D.onValue(r('.info/connected'), (s) => cb(!!s.val()));
    },

    onAuth(cb) {
      return A.onAuthStateChanged(auth, async (user) => {
        if (!user) return cb({ user: null, role: null });
        let role = null;
        try { role = (await D.get(r(`roles/${user.uid}`))).val(); } catch (e) { console.warn(e); }
        cb({ user: { uid: user.uid, email: user.email }, role });
      });
    },
    signIn: (email, pw) => A.signInWithEmailAndPassword(auth, email, pw),
    signOut: () => A.signOut(auth),

    subscribeKioskRoster(cb, onErr) {
      return D.onValue(r('kioskRoster'), (s) => cb(s.val() || {}), onErr);
    },
    subscribeRoster(cb, onErr) {
      return D.onValue(r('roster'), (s) => cb(s.val() || {}), onErr);
    },
    newStudentId: () => D.push(r('roster')).key,
    async saveRoster(roster) {
      const labels = buildLabels(roster);
      const kiosk = {};
      for (const [id, s] of Object.entries(roster)) kiosk[id] = { g: s.grade, n: labels[id].label };
      // 명렬표(교사 전용)와 등록용 최소 정보(이름 표시용)를 한 번에 저장
      await D.update(r('/'), { roster, kioskRoster: kiosk });
    },

    subscribeDay(date, cb, onErr) {
      return D.onValue(r(`days/${date}/sessions`), (s) => cb(s.val() || {}), onErr);
    },
    async getSession(date, sid) {
      return (await D.get(r(`days/${date}/sessions/${sid}`))).val();
    },
    // 서버에 저장이 확인되어야 resolve 됨 (오프라인이면 대기 → 화면에서 시간 초과 처리)
    startSession(date, sid, { name, grade }) {
      return D.set(r(`days/${date}/sessions/${sid}`), {
        name, grade, status: 'running',
        startAt: D.serverTimestamp(), runStartedAt: D.serverTimestamp(),
        accumulatedMs: 0, endAt: null, stamp: false, stampAt: null,
      });
    },
    updateSession(date, sid, patch) {
      return D.update(r(`days/${date}/sessions/${sid}`), fix(patch));
    },
    deleteSession(date, sid) {
      return D.remove(r(`days/${date}/sessions/${sid}`));
    },
    moveSession(date, fromSid, toSid, data) {
      return D.update(r(`days/${date}/sessions`), { [fromSid]: null, [toSid]: fix(data) });
    },
    async getDays(from, to) {
      const q = D.query(r('days'), D.orderByKey(), D.startAt(from), D.endAt(to));
      return (await D.get(q)).val() || {};
    },
  };
}
