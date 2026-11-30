// 공통 유틸리티 (시간 계산은 모두 한국 표준시 기준)
export const GOAL_MS = 15 * 60 * 1000; // 목표 15분 = 900초
export const GRADES = [3, 4, 5, 6];

const dateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' });
const timeFmt = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const timeSecFmt = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const longDateFmt = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' });

/** ms → 'YYYY-MM-DD' (서울 기준) */
export const seoulDate = (ms) => dateFmt.format(new Date(ms));
export const seoulTime = (ms) => (ms ? timeFmt.format(new Date(ms)) : '-');
export const seoulTimeSec = (ms) => (ms ? timeSecFmt.format(new Date(ms)) : '-');
export const seoulLongDate = (ms) => longDateFmt.format(new Date(ms));

/** 'YYYY-MM-DD' + 'HH:MM' (서울) → ms */
export function seoulToMs(dateStr, hhmm) {
  return new Date(`${dateStr}T${hhmm}:00+09:00`).getTime();
}
/** 해당 날짜 서울 기준 23:59:59.999 */
export const endOfSeoulDay = (dateStr) => new Date(`${dateStr}T23:59:59.999+09:00`).getTime();

export function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T12:00:00+09:00`);
  d.setUTCDate(d.getUTCDate() + n);
  return seoulDate(d.getTime());
}

/**
 * 누적 운동시간 계산 (DB에는 매초 저장하지 않고, 시작 시각과 누적값으로 화면에서 계산)
 * session: { status, accumulatedMs, runStartedAt }
 * 지난 날짜의 미종료 기록은 그날 자정까지만 계산
 */
export function elapsedMs(s, now, dateStr) {
  if (!s) return 0;
  let acc = Number(s.accumulatedMs) || 0;
  if (s.status === 'running' && s.runStartedAt) {
    const cap = dateStr ? Math.min(now, endOfSeoulDay(dateStr)) : now;
    acc += Math.max(0, cap - s.runStartedAt);
  }
  return Math.max(0, acc);
}

export function mmss(ms) {
  const t = Math.floor(ms / 1000);
  const m = Math.floor(t / 60);
  const s = t % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
export function hms(ms) {
  const t = Math.floor(ms / 1000);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return h ? `${h}시간 ${m}분 ${s}초` : `${m}분 ${s}초`;
}

export const koSort = (a, b) => a.localeCompare(b, 'ko');

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const CIRCLED = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩'];
/**
 * 명렬표 → 학생 화면용 표시 이름 계산
 * 같은 학년에 같은 이름이 있으면 교사가 정한 '구분표시'(tag)를 붙이고,
 * 구분표시가 비어 있으면 명렬표에 등록된 순서대로 ①②… 를 자동으로 붙인다. (반·번호는 수집하지 않음)
 */
export function buildLabels(roster) {
  const groups = {};
  for (const [id, s] of Object.entries(roster || {})) {
    const k = `${s.grade}|${s.name}`;
    (groups[k] ||= []).push([id, s]);
  }
  const out = {};
  for (const list of Object.values(groups)) {
    list.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)); // 고유번호는 등록 순서대로 커짐
    list.forEach(([id, s], i) => {
      const dup = list.length > 1;
      const tag = (s.tag || '').trim();
      out[id] = { label: dup ? `${s.name} ${tag || CIRCLED[i] || '(' + (i + 1) + ')'}` : (tag ? `${s.name} ${tag}` : s.name), dup };
    });
  }
  return out;
}

export function csvDownload(filename, rows) {
  const body = rows.map((r) => r.map((v) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',')).join('\r\n');
  const blob = new Blob(['﻿' + body], { type: 'text/csv;charset=utf-8' }); // BOM: 엑셀에서 한글 깨짐 방지
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

/** 명렬표 텍스트(CSV 또는 엑셀에서 복사한 탭 구분) 파싱 → [{grade, name}]
 *  기본 형식: 학년, 이름 (2칸). 칸이 더 있으면 첫 칸을 학년, 마지막 칸을 이름으로 읽고 나머지(반·번호 등)는 버린다. */
export function parseRosterText(text) {
  const rows = [];
  const errors = [];
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const [i, line] of lines.entries()) {
    const cells = splitCsvLine(line, line.includes('\t') ? '\t' : ',').map((c) => c.trim());
    if (i === 0 && cells.some((c) => /학년|이름|성명/.test(c))) continue; // 머리글 행
    const filled = cells.filter(Boolean);
    if (filled.length < 2) { errors.push(`${i + 1}번째 줄: 학년과 이름 2칸이 필요합니다 → ${line}`); continue; }
    const grade = parseInt(filled[0], 10);
    const name = filled[filled.length - 1].replace(/\s+/g, '');
    if (!GRADES.includes(grade) || !name || /^\d+$/.test(name)) { errors.push(`${i + 1}번째 줄: 값을 확인해 주세요 (학년은 3~6) → ${line}`); continue; }
    rows.push({ grade, name });
  }
  return { rows, errors };
}
function splitCsvLine(line, sep) {
  if (sep === '\t') return line.split('\t');
  const out = []; let cur = ''; let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch;
    } else if (ch === '"') q = true; else if (ch === sep) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}

/** 파일 읽기: UTF-8 우선, 깨지면 EUC-KR(엑셀 기본 CSV)로 다시 읽기 */
export async function readTextFile(file) {
  const buf = await file.arrayBuffer();
  const utf = new TextDecoder('utf-8').decode(buf);
  if (!utf.includes('�')) return utf;
  try { return new TextDecoder('euc-kr').decode(buf); } catch { return utf; }
}
