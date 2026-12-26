// 계산만 하는 파일. 화면도 저장도 모른다. 개인 기록은 여기에 넣지 않는다.
//
// 줄(row): { id, ex, name, group, w, pre, post, wText, lo, hi, each, sets:[[예상, 남길]], rest, neg,
//            next, step, last:[실제 힘 또는 null], first, timed, assist }
// 세트(set): { w, r: 한 개수, q: 남긴 개수 }

const clone = x => JSON.parse(JSON.stringify(x));

/** 무게가 오르려면 세트마다 채워야 하는 개수 */
export const goalOf = row => row.hi + 1;

/** '몇 개 더'와 노란색 칸. 마지막 기록의 실제 힘으로 세고, 기록이 없으면 표의 예상으로 센다. */
export function shortage(row) {
  if (row.timed) return null;
  const goal = goalOf(row);
  const sets = row.sets.map(([exp, rir], i) => {
    const now = row.last?.[i] != null ? row.last[i] - rir : exp;
    return { target: Math.max(now, goal), rir, short: Math.max(0, goal - now) };
  });
  return { sets, n: sets.reduce((a, s) => a + s.short, 0) };
}

/** 다음 차례: 마지막 날의 다음 종류, 글자는 그 종류를 지난번에 한 글자의 반대 */
export function nextKey(sessions, types) {
  const type = k => k.slice(0, -1);
  if (!sessions.length) return types[0] + 'A';
  const t = types[(types.indexOf(type(sessions.at(-1).key)) + 1) % types.length];
  const prev = sessions.findLast(s => type(s.key) === t);
  return t + (prev && prev.key.endsWith('A') ? 'B' : 'A');
}

/** 다른 순서인가: 같은 묶음에서 이 종목보다 먼저 한 종목이 표와 다르면 그렇다.
 *  done = 실제로 시작한 순서대로 적은 줄 id */
export function otherOrder(rows, done, id) {
  const me = rows.find(r => r.id === id);
  const mates = new Set(rows.filter(r => r.group === me.group).map(r => r.id));
  const before = ids => ids.slice(0, ids.indexOf(id)).filter(x => mates.has(x)).sort().join();
  return before(rows.map(r => r.id)) !== before(done);
}

/** 이번 기록을 표와 견준다. 고치지는 않는다. */
export function judge(row, sets, other = false) {
  const main = sets.slice(0, row.sets.length);
  const extra = sets.length - main.length;
  const w = row.w ?? main[0]?.w ?? null;
  const same = main.map(s => s.w === w);
  const full = main.length === row.sets.length && same.every(Boolean);
  if (row.timed) return { w, main, same, extra, full, other, met: false, repsOnly: false, low: [], off: [] };
  const goal = goalOf(row);
  const reps = full && main.every(s => s.r >= goal);
  const low = main.flatMap((s, i) => s.q < row.sets[i][1] ? [i] : []);
  // 남길 개수와 1개 어긋난 세트와 표 숫자에서 멈춘 세트는 평가하지 않는다.
  const off = main.flatMap((s, i) =>
    same[i] && Math.abs(s.q - row.sets[i][1]) >= 2 && s.r !== row.sets[i][0] ? [i] : []);
  return { w, main, same, extra, full, other, goal, met: reps && !low.length, repsOnly: reps && low.length > 0, low, off };
}

/** 새 무게의 실제 힘: 지난 힘 × (지난 무게 ÷ 새 무게)³ */
export const scaleStrength = (s, from, to) => Math.round(s * (from / to) ** 3);

/** 무게를 바꾼 줄. known[i]는 새 무게로 이미 잰 실제 힘(없으면 null) */
export function changeWeight(row, strengths, from, to, known = []) {
  const r = clone(row);
  r.sets = r.sets.map(([, rir], i) => {
    // 보조 무게는 줄일수록 힘들어서 식을 쓸 수 없다. 지난 힘을 그대로 둔다.
    const s = known[i] ?? (row.assist || !from ? strengths[i] : scaleStrength(strengths[i], from, to));
    return [Math.max(1, s - rir), rir];
  });
  r.last = r.sets.map((_, i) => known[i] ?? null);
  r.first = r.last.some(x => x == null);
  r.w = to;
  r.wText = '';
  r.next = r.step ? to + r.step : null;
  r.lo = Math.min(r.lo, ...r.sets.map(s => s[0]));
  return r;
}

/** 기록을 반영한 다음 표의 줄. raiseTo가 있으면 그 무게로 바꾼다. */
export function applyRecord(row, sets, other = false, raiseTo = null) {
  const j = judge(row, sets, other);
  const r = clone(row);
  if (r.timed) {
    if (!other) j.main.forEach((s, i) => { r.sets[i][0] = s.r; });
    return r;
  }
  const old = row.sets.map(([exp, rir], i) => row.last?.[i] ?? exp + rir);
  const strength = old.map((s, i) => !other && j.same[i] ? j.main[i].r + j.main[i].q : s);
  if (raiseTo != null && raiseTo !== j.w) {
    const known = row.sets.map((_, i) => !other && j.main[i]?.w === raiseTo ? j.main[i].r + j.main[i].q : null);
    return changeWeight(r, strength, j.w, raiseTo, known);
  }
  if (r.w == null && j.w != null) { r.w = j.w; r.wText = ''; }
  if (other) return r;
  r.last ??= r.sets.map(() => null);
  j.main.forEach((s, i) => {
    if (!j.same[i]) return;
    const [exp, rir] = r.sets[i];
    const now = s.r + s.q;
    const firstTime = r.first && r.last[i] == null;
    if (firstTime || Math.abs(now - (exp + rir)) >= 2) r.sets[i][0] = Math.max(1, now - rir);
    r.last[i] = now;
  });
  if (r.first && r.last.every(x => x != null)) r.first = false;
  r.lo = Math.min(r.lo, ...r.sets.map(s => s[0]));
  return r;
}

/** '2분', '1분 30초', '좌우 연달아, 60초' → 초. 시간이 없으면 null */
export function restSeconds(text) {
  const m = /(\d+)\s*분/.exec(text || ''), s = /(\d+)\s*초/.exec(text || '');
  return (m ? m[1] * 60 : 0) + (s ? +s[1] : 0) || null;
}

/* ---------- 글로 바꾸기 ---------- */
export const fmtW = row => row.w == null ? (row.wText || '무게 정하기') : `${row.pre || ''}${row.w}kg${row.post || ''}`;
export const fmtSets = row => row.timed
  ? row.sets.map(s => s[0]).join('·') + '초'
  : (row.each || '') + row.sets.map(([c, q]) => `${c}(${q})`).join('·');
export const fmtRange = row => row.timed ? `시간×${row.sets.length}` : `${row.lo}~${row.hi}×${row.sets.length}`;
export function fmtDone(sets, timed) {
  if (timed) return sets.map(s => s.r).join('·') + '초';
  const one = new Set(sets.map(s => s.w)).size === 1;
  const each = s => `${s.r}(${s.q ?? '?'})`;
  return one ? `${sets[0].w == null ? '' : sets[0].w + 'kg '}${sets.map(each).join('·')}`
    : sets.map(s => `${s.w}kg ${each(s)}`).join(' · ');
}

/** 하루 기록만 담은 글. 다음 표와 다음 무게는 넣지 않는다. */
export function recordText(s, memo = true) {
  const note = t => memo && t ? ` / 메모: ${t}` : '';
  const out = [`${s.date} ${s.label} 운동 기록`, '괄호 안은 남긴 개수, 번호는 한 순서', ''];
  s.items.forEach((e, i) => out.push(`${i + 1}. ${e.name}: ${fmtDone(e.sets, e.timed)}${e.subFor ? ` (${e.subFor} 대신)` : ''}${note(e.memo)}`));
  if (s.skipped?.length) out.push('', '안 한 종목: ' + s.skipped.map(k => k.name + (memo && k.reason ? ` (${k.reason})` : '')).join(', '));
  if (memo && s.memo) out.push('', `그날 메모: ${s.memo}`);
  return out.join('\n');
}

/** Claude에게 넘길 글 */
export function askText({ question, sessions, rows, criteria }) {
  const out = ['[질문]', question.trim() || '(질문을 적지 않음)', '',
    "이 기록이 최신 원본이다. 예전 '헬스 루틴' 장부의 숫자를 쓰지 마라.",
    '표기: 10(2)는 10개 하고 2개 남겼다는 뜻이다.', '', '[기록]'];
  if (!sessions.length) out.push('(고른 범위에 기록이 없음)');
  for (const s of sessions) {
    out.push(`■ ${s.date} ${s.label}${s.cond ? ` / 참고: ${s.cond}` : ''}`);
    for (const e of s.items) out.push(`- ${e.name}: ${fmtDone(e.sets, e.timed)}${e.memo ? ` / 메모: ${e.memo}` : ''}${e.raised ? ` / 다음 무게를 ${e.raised}kg으로 정함` : ''}`);
    for (const k of s.skipped || []) out.push(`- ${k.name}: 건너뜀${k.reason ? ` (${k.reason})` : ''}`);
    if (s.memo) out.push(`  그날 메모: ${s.memo}`);
  }
  out.push('', '[지금 표]');
  for (const { label, row } of rows) {
    const g = shortage(row);
    out.push(`- ${label} ${row.name}: ${fmtW(row)}, 범위 ${fmtRange(row)}, 예상 ${fmtSets(row)}, 휴식 ${row.rest}, 네거티브 ${row.neg}` +
      (g ? `, 남길 개수 지키고 ${g.n}개 더 하면 무게 올림` : '') + (row.first ? ', 처음 드는 무게라 확신 낮음' : ''));
  }
  out.push('', '[판정 기준]', ...criteria.items.map((x, i) => `${i + 1}. ${x}`), ...criteria.rules.map(x => `- ${x}`));
  return out.join('\n');
}

/** 데이터 파일이 맞는지 본다. 틀리면 이유를, 맞으면 null을 돌려준다. */
export function checkData(d) {
  if (!d || d.app !== 'routine-log') return '이 앱의 데이터 파일이 아니야.';
  if (d.v !== 1) return '이 앱이 모르는 버전의 파일이야.';
  if (!Array.isArray(d.types) || !d.types.length || !d.days || !Array.isArray(d.sessions) || !Array.isArray(d.criteria?.items) || !Array.isArray(d.criteria?.rules)) return '파일에 빠진 내용이 있어.';
  const okRow = r => r && r.id && r.name && Array.isArray(r.sets) && r.sets.length > 0 && r.sets.every(s => Array.isArray(s) && Number.isFinite(s[0])) && (r.timed || (Number.isFinite(r.lo) && Number.isFinite(r.hi)));
  for (const t of d.types) for (const l of 'AB') {
    const day = d.days[t + l];
    if (!day || !Array.isArray(day.rows) || !Array.isArray(day.subs) || !day.rows.every(okRow) || !day.subs.every(okRow)) return `${day?.name || t + l} 표가 깨져 있어.`;
  }
  if (!d.sessions.every(s => s && s.date && d.days[s.key] && Array.isArray(s.items) && s.items.every(e => Array.isArray(e.sets) && e.sets.length))) return '운동 기록이 깨져 있어.';
  return null;
}
