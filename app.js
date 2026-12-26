// 화면. 계산은 calc.js, 저장은 store.js가 한다. 개인 기록은 여기에 넣지 않는다.
import * as C from './calc.js';
import * as store from './store.js';
import * as timer from './timer.js';

const $ = id => document.getElementById(id);
const clone = x => JSON.parse(JSON.stringify(x));
/** 태그를 만든다. 글은 항상 글로만 넣어서 기록 속 기호가 코드로 실행되지 않는다. */
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'open') e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...kids.flat(9).filter(x => x != null && x !== false));
  return e;
}
const btn = (text, onclick, cls, more) => h('button', { type: 'button', class: cls, onclick, ...more }, text);
const pad = n => String(n).padStart(2, '0');
const ymd = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const md = s => { const [, m, d] = s.split('-'); return `${+m}/${+d}`; };
const daysAgo = iso => Math.floor((Date.now() - new Date(iso)) / 864e5);
const num = v => { const s = String(v).trim().replace(',', '.'); const n = Number(s); return s !== '' && Number.isFinite(n) && n >= 0 ? n : null; };

let D = null;
let prot = false;
let waiting = null;
let lastTap = 0;
const ui = { tab: 'go', day: null, open: null, ed: null, result: null, ask: { by: 'ex', ex: '', from: '', to: '', q: '' } };

/* ---------- 저장 ---------- */
let failed = false;
async function commit(opt) {
  D.rev = (D.rev || 0) + 1;
  try {
    await store.save(D, opt);
    if (failed) { failed = false; $('alert').className = ''; $('alert').textContent = ''; }
    return true;
  } catch (e) {
    if (e.message === 'stale') { await reload(); toast('다른 창에서 고친 내용이 있어서 다시 불러왔어. 방금 한 것은 다시 해 줘.'); return false; }
    failed = true;
    $('alert').className = 'bad';
    $('alert').textContent = '방금 내용을 폰에 저장하지 못했어. 앱을 닫지 말고 설정에서 백업해 줘.';
    return false;
  }
}
async function reload() {
  D = await store.load();
  ui.open = ui.ed = ui.result = null;
  if ($('sheet').open) $('sheet').close();
  draw();
}
let toastTimer;
function toast(t) {
  // 창이 열려 있으면 위쪽 안내가 가려지므로 창 안에 보여준다.
  if ($('sheet').open) {
    $('sheet').querySelector('.say')?.remove();
    const p = h('p', { class: 'note warn say', role: 'alert' }, t);
    $('sheet').prepend(p);
    p.scrollIntoView({ block: 'start' });
    return;
  }
  $('alert').textContent = t;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { if (!failed) $('alert').textContent = ''; }, 5000);
}

/* ---------- 지금 기록 ---------- */
const nextKey = () => C.nextKey(D.sessions, D.types);
const dayKey = () => D.draft?.key && !ui.day ? D.draft.key : ui.day || nextKey();
const subOf = (key, id) => D.days[key].subs.find(s => s.id === id);
const item = id => D.draft?.items[id];
/** 오늘 실제로 하는 줄. 대체를 골랐으면 대체 줄이다. */
const real = (key, row) => (D.draft?.key === key && item(row.id)?.sub && subOf(key, item(row.id).sub)) || row;
const started = () => D.draft && Object.values(D.draft.items).some(i => i.sets.length);

function touch(key, id) {
  D.draft ??= { key, date: ymd(), items: {}, seq: [], memo: '' };
  return D.draft.items[id] ??= { sub: null, w: null, sets: [], memo: '', skip: null };
}
/** 비어 있는 기록은 지운다. 그래야 다른 날 표로 바로 바꿀 수 있다. */
function tidy() {
  if (!D.draft) return;
  for (const [k, i] of Object.entries(D.draft.items)) if (!i.sets.length && !i.sub && !i.memo && i.skip == null && i.w == null) delete D.draft.items[k];
  if (!Object.keys(D.draft.items).length && !D.draft.memo) D.draft = null;
}
const isDone = (key, row) => { const i = item(row.id); return !!i && (i.skip != null || i.sets.length >= real(key, row).sets.length); };
const nextRow = key => D.days[key].rows.find(r => !isDone(key, r) && item(r.id)?.sets.length) || D.days[key].rows.find(r => !isDone(key, r));

function openSet(key, id, i) {
  const base = D.days[key].rows.find(r => r.id === id), r = real(key, base), it = item(id), s = it?.sets[i];
  ui.open = { id, i };
  ui.ed = { r: s ? s.r : r.sets[Math.min(i, r.sets.length - 1)][0], w: s ? s.w : it?.w ?? r.w, wEdit: false, more: s && s.q > 4 ? s.q : null };
}
/** 다음에 할 세트를 연다 */
function openNext(key, id) {
  const row = id ? D.days[key].rows.find(r => r.id === id && !isDone(key, r)) || nextRow(key) : nextRow(key);
  if (row) openSet(key, row.id, item(row.id)?.sets.length || 0); else ui.open = null;
}
async function saveSet(q) {
  // 화면이 바뀐 자리를 잇달아 눌러 다음 세트까지 저장되는 일을 막는다.
  if (Date.now() - lastTap < 700) return;
  const key = dayKey(), { id, i } = ui.open, row = real(key, D.days[key].rows.find(r => r.id === id));
  const r = num(ui.ed.r), w = ui.ed.w;
  if (r == null || !Number.isInteger(r)) return toast(row.timed ? '몇 초인지 숫자로 넣어 줘.' : '한 개수를 숫자로 넣어 줘.');
  if (!row.timed && w == null) return toast('기구에 적힌 무게부터 넣어 줘.');
  if (!row.timed && (q == null || !Number.isInteger(q))) return toast('남긴 개수를 숫자로 넣어 줘.');
  lastTap = Date.now();
  const it = touch(key, id), isNew = i >= it.sets.length;
  it.skip = null;
  if (isNew) {
    if (!it.sets.length) D.draft.seq.push(id);
    it.sets.push({ w: row.timed ? null : w, r, q: row.timed ? null : q });
    if (!row.timed) it.w = w === row.w ? null : w;
  } else it.sets[i] = { w: row.timed ? null : w, r, q: row.timed ? null : q };
  const hadId = id;
  openNext(key, id);
  // 새 세트를 저장했고 할 세트가 남았으면 표에 적힌 만큼 쉰다.
  if (isNew) {
    const sec = ui.open && C.restSeconds(row.rest);
    D.draft.rest = sec ? { end: Date.now() + sec * 1000, total: sec } : null;
    timer.wakeSound();
  }
  const p = commit();
  draw();
  if (ui.open && ui.open.id !== hadId) $('c-' + ui.open.id)?.scrollIntoView({ block: 'start' });
  await p;
}

/* ---------- 조각 ---------- */
const expNodes = row => row.timed ? C.fmtSets(row) : [row.each || '', row.sets.map(([c, q], i) => [i ? '·' : '', `${c}(`, h('b', null, String(q)), ')'])];
function goalNodes(row) {
  const g = C.shortage(row);
  if (!g) return h('div', { class: 'goal sm mut' }, '무게 올리기 목표 없음 (시간 종목)');
  return h('div', { class: 'goal' },
    h('span', { class: 'lab' }, '무게 올리기 목표'),
    h('span', { class: 't' }, row.each || '', g.sets.map((s, i) => [i ? '·' : '', h(s.short ? 'mark' : 'span', null, `${s.target}(`, h('b', null, String(s.rir)), ')')])),
    h('div', { class: 'sm' }, '다음 무게: ', h('strong', null, row.next != null ? `${row.pre}${row.next}kg` : '한 칸 위'),
      h('span', { class: 'pill' + (g.n <= 3 ? ' near' : '') }, g.n ? `남길 개수 지키고 ${g.n}개 더` : '남길 개수만 지키면 올라가')));
}
const cells = (row, w) => h('div', { class: 'cells' },
  h('div', null, h('span', { class: 'lab' }, '무게'), w ?? C.fmtW(row)),
  h('div', null, h('span', { class: 'lab' }, '범위×세트'), C.fmtRange(row)),
  h('div', null, h('span', { class: 'lab' }, '휴식'), row.rest),
  h('div', { class: 'full' }, h('span', { class: 'lab' }, row.timed ? '예상 시간' : '예상 개수(남길 개수)'), h('span', { class: 'exp' }, expNodes(row)), row.first ? h('span', { class: 'sm mut' }, ' 처음 드는 무게, 확신 낮음') : null),
  h('div', { class: 'full' }, h('span', { class: 'lab' }, '네거티브'), row.neg));

function panel(key, row) {
  const { i } = ui.open, it = item(ui.open.id), old = it?.sets[i], ed = ui.ed;
  const rInput = h('input', { inputmode: 'numeric', 'aria-label': row.timed ? '버틴 시간(초)' : '한 개수', value: ed.r, oninput: e => { ed.r = e.target.value; }, onfocus: e => e.target.select() });
  const bump = d => { ed.r = Math.max(0, (num(ed.r) ?? 0) + d); rInput.value = ed.r; };
  const wInput = h('input', { inputmode: 'decimal', 'aria-label': '무게(kg)', value: ed.w ?? '', oninput: e => { ed.w = num(e.target.value); } });
  const extra = i >= row.sets.length;
  return h('div', { class: 'panel' },
    h('div', { class: 'top' }, h('strong', null, `${i + 1}세트${old ? ' 고치기' : ''}`),
      row.timed ? null : (ed.wEdit || row.w == null && ed.w == null)
        ? h('span', { class: 'kg' }, wInput, 'kg')
        : btn(`${row.pre}${ed.w}kg · 무게 고치기`, () => { ed.wEdit = true; draw(); })),
    row.w == null && !row.timed && !old ? h('p', { class: 'sm' }, `표에는 "${row.wText || '무게 정하기'}"라고 돼 있어. 기구에 적힌 숫자를 넣어 줘.`) : null,
    extra ? h('p', { class: 'sm' }, '표보다 많은 세트라 판정과 다음 표 계산에서는 빠져.') : null,
    h('span', { class: 'lab' }, row.timed ? '버틴 시간(초)' : '한 개수'),
    h('div', { class: 'step' }, btn('−', () => bump(-1), null, { 'aria-label': '1 줄이기' }), rInput, btn('+', () => bump(1), null, { 'aria-label': '1 늘리기' })),
    row.timed ? btn('저장', () => saveSet(null), 'primary wide') : [
      h('span', { class: 'lab' }, '남긴 개수 (누르면 저장돼)'),
      h('div', { class: 'lefts' }, [0, 1, 2, 3, 4].map(q => btn(String(q), () => saveSet(q), old?.q === q ? 'on' : null, { 'aria-label': `${q}개 남김` })),
        btn('5+', () => { ed.more ??= 5; draw(); }, ed.more != null ? 'on' : null, { 'aria-label': '5개 이상 남김' })),
      ed.more != null ? h('div', { class: 'kg' }, h('input', { inputmode: 'numeric', 'aria-label': '남긴 개수', value: ed.more, oninput: e => { ed.more = e.target.value; } }), '개 남김', btn('저장', () => saveSet(num(ed.more)), 'primary')) : null],
    old ? btn('이 세트 지우기', async () => {
      it.sets.splice(i, 1);
      if (!it.sets.length) D.draft.seq = D.draft.seq.filter(x => x !== ui.open.id);
      ui.open = null; tidy(); commit(); draw();
    }, 'danger wide') : null);
}

function card(key, base, idx, live, nowId) {
  const row = real(key, base), it = live ? item(base.id) : null, open = live && ui.open?.id === base.id;
  const title = h('h3', null, `${idx + 1}. ${row.name}`, row !== base ? h('span', { class: 'tag' }, '대체') : null);
  if (it?.skip != null && !open) return h('div', { class: 'card', id: 'c-' + base.id }, h('div', { class: 'line' }, h('span', null, title, h('span', { class: 'sm mut' }, `건너뜀${it.skip ? ' · ' + it.skip : ''}`)), btn('되돌리기', () => { it.skip = null; tidy(); openSet(key, base.id, 0); commit(); draw(); })));
  if (live && isDone(key, base) && !open) return h('div', { class: 'card', id: 'c-' + base.id },
    h('button', { type: 'button', class: 'line', onclick: () => { openSet(key, base.id, 0); draw(); } }, h('span', null, title, h('span', { class: 'mut' }, `✓ ${C.fmtDone(it.sets, row.timed)}`)), h('span', { class: 'sm mut' }, '고치기')));
  const count = Math.max(row.sets.length, it?.sets.length || 0, open ? ui.open.i + 1 : 0);
  return h('div', { class: 'card' + (open || !ui.open && nowId === base.id ? ' now' : ''), id: 'c-' + base.id },
    title,
    row !== base ? h('p', { class: 'sm mut' }, `원래 종목: ${base.name}`) : null,
    cells(row, it?.w != null && it.w !== row.w ? `${row.pre}${it.w}kg (고침)` : null), goalNodes(row),
    live ? h('div', { class: 'sets' }, Array.from({ length: count }, (_, i) => {
      const s = it?.sets[i], on = open && ui.open.i === i;
      return btn(s ? (row.timed ? `${s.r}초` : `${s.r}(${s.q})`) : `${i + 1}세트`, () => { openSet(key, base.id, Math.min(i, it?.sets.length || 0)); draw(); }, (s ? 'done' : '') + (on ? ' open' : ''));
    })) : null,
    open ? panel(key, row) : null,
    it?.memo ? h('p', { class: 'sm' }, '메모: ' + it.memo) : null,
    open ? h('div', { class: 'acts' },
      it?.sets.length ? btn('세트 추가', () => { openSet(key, base.id, it.sets.length); draw(); }) : btn('대체 종목', () => subSheet(key, base)),
      it?.sets.length ? null : btn('건너뛰기', () => skipSheet(key, base)),
      btn('메모', () => memoSheet(key, base.id))) : null);
}

/* ---------- 아래에서 올라오는 창 ---------- */
function sheet(title, ...kids) {
  const s = $('sheet');
  s.replaceChildren(h('h2', null, title), h('div', { class: 'stack' }, kids, btn('닫기', () => s.close(), 'wide')));
  if (!s.open) s.showModal();
  s.scrollTop = 0;
}
const closeSheet = () => $('sheet').close();

function subSheet(key, base) {
  const list = D.days[key].subs.filter(s => s.for === base.id), it = item(base.id);
  const pick = id => { touch(key, base.id).sub = id; item(base.id).w = null; tidy(); openSet(key, base.id, 0); commit(); closeSheet(); draw(); };
  sheet('대체 종목', h('p', { class: 'mut' }, `${base.name} 자리가 막혔을 때. 한 세트라도 하면 끝까지 그 종목으로 해.`),
    it?.sub ? btn(`원래 종목으로: ${base.name}`, () => pick(null), 'wide') : null,
    list.map(s => h('div', { class: 'note' }, h('strong', null, s.name), cells(s), btn('이걸로 하기', () => pick(s.id), 'primary wide'))),
    list.length ? null : h('p', null, '표에 적힌 대체 종목이 없어. 순서를 뒤로 미루거나 건너뛰면 돼.'),
    btn('대체 종목 새로 적기', () => editSheet(key, null, base), 'wide'));
}
function skipSheet(key, base) {
  const go = why => { const i = touch(key, base.id); i.skip = why; openNext(key); commit(); closeSheet(); draw(); };
  const t = h('input', { placeholder: '다른 이유 (안 적어도 돼)' });
  sheet(`${base.name} 건너뛰기`, btn('자리가 없었어', () => go('자리가 없었어'), 'wide'), btn('통증이나 저림이 있었어', () => go('통증이나 저림'), 'wide'), h('label', null, '다른 이유', t), btn('건너뛰기', () => go(t.value.trim()), 'primary wide'));
}
function memoSheet(key, id) {
  const cur = id ? item(id)?.memo : D.draft?.memo;
  const t = h('textarea', { value: cur || '' });
  sheet(id ? '종목 메모' : '오늘 메모', h('label', null, '남기고 싶은 말', t), btn('저장', () => {
    if (id) touch(key, id).memo = t.value.trim();
    else { D.draft ??= { key, date: ymd(), items: {}, seq: [], memo: '' }; D.draft.memo = t.value.trim(); }
    tidy(); commit(); closeSheet(); draw();
  }, 'primary wide'));
}

/** 표의 줄을 고치거나 새로 만든다. base가 있으면 그 종목의 대체 종목을 만든다. */
function editSheet(key, row, base) {
  const day = D.days[key], isSub = !!base || !!row?.for, list = isSub ? day.subs : day.rows;
  const groups = [...new Set(day.rows.map(r => r.group))];
  const r = row ? clone(row) : { id: `${key}-n${Date.now()}`, ex: `n${Date.now()}`, name: '', group: base?.group || groups[0], rest: '90초', neg: '✕', pre: '', post: '', wText: '', each: '', w: null, lo: 8, hi: 12, sets: [[10, 2], [10, 1], [10, 0]], next: null, step: null, first: true, last: [null, null, null], ...(base ? { for: base.id } : {}) };
  const f = (label, v, mode) => { const i = h('input', { value: v ?? '', inputmode: mode }); return { i, el: h('label', null, label, i) }; };
  const name = f('종목 이름', r.name), w = f('무게(kg)', r.w, 'decimal'), next = f('다음 무게(kg, 모르면 비움)', r.next, 'decimal');
  const lo = f('범위 작은 숫자', r.lo, 'numeric'), hi = f('범위 큰 숫자', r.hi, 'numeric');
  const sets = f(r.timed ? '예상 시간(초), 세트마다 띄어 쓰기' : '예상 개수(남길 개수), 세트마다 띄어 쓰기', r.sets.map(s => r.timed ? s[0] : `${s[0]}(${s[1]})`).join(' '));
  const rest = f('휴식', r.rest), neg = f('네거티브', r.neg);
  const pos = f('순서', row ? list.indexOf(row) + 1 : list.length + 1, 'numeric');
  const group = h('select', null, groups.map(g => h('option', { value: g }, g)));
  group.value = r.group;
  w.i.addEventListener('change', () => {
    const n = num(w.i.value);
    if (r.timed || !row || !n || n === row.w || !row.w) return;
    const c = C.changeWeight(row, row.sets.map(([e, q], i) => row.last?.[i] ?? e + q), row.w, n);
    sets.i.value = C.fmtSets({ ...c, each: '' }).replaceAll('·', ' '); lo.i.value = c.lo; next.i.value = c.next ?? '';
    toast('무게가 바뀌어서 예상 개수를 식으로 다시 계산했어. 고쳐도 돼.');
  });
  const save = () => {
    const m = r.timed ? sets.i.value.trim().split(/\s+/).map(x => [num(x), null]) : sets.i.value.trim().split(/[\s·]+/).map(x => { const y = /^(\d+)\((\d+)\)$/.exec(x); return y ? [+y[1], +y[2]] : [null]; });
    if (!name.i.value.trim()) return toast('종목 이름을 적어 줘.');
    if (m.some(x => x[0] == null)) return toast(r.timed ? '시간은 80 38 30처럼 적어 줘.' : '예상 개수는 12(2) 10(2)처럼 적어 줘.');
    const nw = num(w.i.value), L = num(lo.i.value), H = num(hi.i.value);
    if (!r.timed && (!Number.isInteger(L) || !Number.isInteger(H) || L > H)) return toast('범위 숫자를 확인해 줘.');
    const changed = nw !== r.w, resized = m.length !== r.sets.length || m.some((x, i) => x[1] !== r.sets[i][1]), expNew = m.some((x, i) => x[0] !== r.sets[i]?.[0]);
    Object.assign(r, { name: name.i.value.trim(), group: isSub ? r.group : group.value, next: num(next.i.value), rest: rest.i.value.trim(), neg: neg.i.value.trim(), sets: m });
    if (!r.timed) Object.assign(r, { lo: L, hi: H });
    if (changed && !r.timed) { r.w = nw; if (nw != null) r.wText = ''; r.first = true; }
    // 무게나 예상을 직접 고치면 예전 실제 힘 대신 고친 숫자로 센다.
    if (changed || expNew) r.last = m.map(() => null);
    else if (resized) r.last = m.map((_, i) => r.last?.[i] ?? null);
    const at = Math.max(1, Math.min(num(pos.i.value) || 1, list.length + (row ? 0 : 1))) - 1;
    if (row) list.splice(list.indexOf(row), 1);
    list.splice(at, 0, r);
    D.undo = null; commit(); closeSheet(); draw();
  };
  sheet(row ? '표 고치기' : isSub ? `${base.name}의 대체 종목` : '종목 추가', name.el,
    r.timed ? null : h('div', { class: 'grid2' }, w.el, next.el, lo.el, hi.el), sets.el, h('div', { class: 'grid2' }, rest.el, neg.el),
    isSub ? null : h('div', { class: 'grid2' }, pos.el, h('label', null, '묶음 (순서 비교에 써)', group)),
    btn('저장', save, 'primary wide'),
    row ? btn('이 종목 지우기', () => confirmSheet(`${row.name}을(를) 표에서 지울까?`, '지난 운동 기록은 그대로 남아.', '지우기', () => { list.splice(list.indexOf(row), 1); if (!isSub) day.subs = day.subs.filter(s => s.for !== row.id); D.undo = null; commit(); draw(); }), 'danger wide', { disabled: !isSub && list.length < 2 }) : null);
}
function confirmSheet(title, text, yes, fn) {
  sheet(title, h('p', null, text), btn(yes, () => { closeSheet(); fn(); }, 'primary wide'));
}

/* ---------- 운동 화면 ---------- */
function viewGo() {
  const key = dayKey(), day = D.days[key], nk = nextKey(), dr = D.draft, live = !dr || dr.key === key;
  if (dr && live && ui.result) return viewResult();
  const now = live && nextRow(key), out = [];
  out.push(h('div', { class: 'hero' }, h('p', null, dr && live ? `${md(dr.date)} 기록 중` : key === nk ? '이번에 할 운동' : '다른 날 표'), h('h1', null, day.name), h('p', null, day.setsText)));
  const body = h('div', { class: 'pad' });
  out.push(body);
  if (waiting && !dr) body.append(h('div', { class: 'note' }, '앱의 새 버전이 있어.', btn('지금 바꾸기', () => waiting.postMessage('update'), 'wide')));
  if (needBackup()) body.append(h('div', { class: 'note warn' }, D.meta.backupAt ? `마지막 백업이 ${daysAgo(D.meta.backupAt)}일 전이야.` : '아직 한 번도 백업하지 않았어.', btn('백업하러 가기', () => { ui.tab = 'set'; draw(); scrollTo(0, 0); }, 'wide')));
  if (!live) body.append(h('div', { class: 'note warn' }, `지금 ${D.days[dr.key].name} 기록 중이라 이 표는 보기만 할 수 있어.`, btn(`${D.days[dr.key].name}로 돌아가기`, () => { ui.day = null; openNext(dr.key); draw(); }, 'wide')));
  if (dr && live && dr.date !== ymd()) body.append(h('div', { class: 'note warn' }, `${md(dr.date)}에 시작한 기록이 끝나지 않았어. 그대로 끝내면 ${md(dr.date)} 기록으로 저장돼.`));
  if (D.undo && !dr) body.append(h('div', { class: 'note' }, `방금 끝낸 ${D.days[D.undo.key].name} 기록이 저장됐어.`, btn('이 날 평가받기', () => evalSheet(D.sessions.find(s => s.id === D.undo.id)), 'primary wide'), btn('기록 공유하기', () => shareSheet(D.sessions.find(s => s.id === D.undo.id)), 'wide'), btn('끝내기 취소하고 고치기', undoFinish, 'wide')));
  body.append(h('div', { class: 'goalbox' }, h('b', null, '모든 세트'), '에서 ', h('b', null, '남길 개수를 지키고'), ' ', h('b', null, '범위의 큰 숫자를 넘기면'), ' 다음에 무게를 올려. 노란색은 더 늘려야 하는 세트야.'));
  body.append(...day.rows.map((r, i) => card(key, r, i, live, now?.id)));
  if (live && dr) {
    if (dr.memo) body.append(h('p', { class: 'note' }, '오늘 메모: ' + dr.memo));
    body.append(h('div', { class: 'stack' }, btn('오늘 메모', () => memoSheet(key), 'wide'), btn('운동 끝', finish, 'primary wide', { disabled: !started() }),
      btn('이 기록 버리기', () => confirmSheet('오늘 기록을 버릴까?', '적은 세트가 모두 지워지고 되돌릴 수 없어.', '버리기', () => { D.draft = null; ui.open = ui.result = null; commit(); draw(); }), 'danger wide')));
  }
  if (day.cues.length || day.notes.length) body.append(h('h2', null, '알아 둘 것'), h('ul', { class: 'sm' }, [...day.cues, ...day.notes].map(x => h('li', null, x))));
  if (day.subRules.length) body.append(h('h2', null, '자리가 막히면'), h('ul', { class: 'sm' }, day.subRules.map(x => h('li', null, x))));
  body.append(h('h2', null, '다른 날 표 보기'), h('div', { class: 'row' }, dayKeys().map(k => btn(D.days[k].name + (k === nk ? ' · 다음' : ''), () => { ui.day = k === (dr?.key || nk) ? null : k; ui.open = null; draw(); scrollTo(0, 0); }, k === key ? 'primary' : null, { 'aria-pressed': k === key }))));
  return out;
}
const dayKeys = () => D.types.flatMap(t => [t + 'A', t + 'B']);

/* ---------- 운동 끝 ---------- */
function finish() {
  const key = D.draft.key;
  const left = D.days[key].rows.filter(r => !isDone(key, r));
  const go = () => { ui.result = { choice: {} }; ui.open = null; D.draft.rest = null; commit(); draw(); scrollTo(0, 0); };
  if (!left.length) return go();
  sheet('아직 남은 종목이 있어', h('ul', null, left.map(r => h('li', null, `${r.name}: ${item(r.id)?.sets.length ? `${item(r.id).sets.length}/${real(key, r).sets.length}세트` : '안 함'}`))),
    btn('이대로 끝내기', () => { closeSheet(); go(); }, 'primary wide'));
}
/** 종목마다 판정과 다음 표를 낸다 */
function plan() {
  const dr = D.draft, rows = D.days[dr.key].rows;
  return rows.filter(r => item(r.id)?.sets.length).map(base => {
    const row = real(dr.key, base), it = item(base.id), other = C.otherOrder(rows, dr.seq, base.id);
    const j = C.judge(row, it.sets, other), ch = ui.result.choice[base.id];
    const to = ch?.up ? num(ch.w) : null;
    return { base, row, it, other, j, ch, after: C.applyRecord(row, it.sets, other, to || null) };
  }).sort((a, b) => rank(a.j) - rank(b.j));
}
const rank = j => j.repsOnly ? 0 : j.met ? 1 : 2;
function viewResult() {
  const list = plan();
  const ready = list.every(({ j, ch }) => (ch ? !ch.up || num(ch.w) > 0 : !j.met));
  const set = (id, v) => { ui.result.choice[id] = v; draw(); };
  const one = ({ base, row, it, other, j, ch, after }) => {
    const id = base.id, why = [];
    if (row.timed) why.push('시간 종목이라 무게 판정이 없어.');
    else if (j.met) why.push(other ? '4번에 걸렸지만 다른 순서로 한 기록이라 자동으로 올리지 않아. 올릴지 정해 줘.' : `4번에 걸렸어. 모든 세트가 남길 개수를 지키고 ${j.goal}개 이상이야.`);
    else if (j.repsOnly) why.push(`개수는 모두 ${j.goal}개 이상이지만, 남길 개수가 모자란 세트가 있어서 4번에 안 걸려: ${j.low.map(i => `${i + 1}세트 (목표 ${row.sets[i][1]}, 남김 ${j.main[i].q})`).join(', ')}`);
    else if (!j.full) why.push(j.main.length < row.sets.length ? '표의 세트를 다 하지 않아서 4번을 볼 수 없어.' : '표와 다른 무게로 한 세트가 있어서 4번을 볼 수 없어. 그 세트는 표 계산에서도 빠져.');
    else why.push(`4번은 모든 세트가 남길 개수를 지키고 ${j.goal}개 이상이어야 걸려.`);
    if (other) why.push('같은 묶음에서 먼저 한 종목이 표와 달라. 그래서 예상 개수는 그대로 둬 (계산법 7번).');
    if (j.off.length) why.push(`2번과 어긋난 세트: ${j.off.map(i => `${i + 1}세트 (목표 ${row.sets[i][1]}, 남김 ${j.main[i].q})`).join(', ')}`);
    if (j.extra) why.push(`3번: 표보다 ${j.extra}세트 더 했어. 더 한 세트는 계산에서 뺐어.`);
    const same = C.fmtSets(row) === C.fmtSets(after) && C.fmtW(row) === C.fmtW(after), g = C.shortage(after);
    const input = h('input', { inputmode: 'decimal', 'aria-label': '새 무게(kg)', value: ch?.w ?? '', onchange: e => set(id, { up: true, w: e.target.value }) });
    const up = () => set(id, { up: true, w: ch?.w ?? row.next ?? '' });
    return h('div', { class: 'card res' + (j.met ? ' up' : j.repsOnly ? ' why' : '') },
      h('h3', null, row.name, ' ', h('span', { class: 'tag' }, ch?.up ? '무게 바꿈' : j.met ? '올릴 수 있어' : row.timed ? '기록' : '유지')),
      h('p', { class: 'mut' }, `오늘: ${C.fmtDone(it.sets, row.timed)}`),
      h('ul', { class: 'sm' }, why.map(x => h('li', null, x))),
      row.timed ? null : j.met || ch ? h('div', { class: 'choice', role: 'group', 'aria-label': '다음 무게' },
        btn(j.met || !ch ? '올릴래' : '무게 바꿀래', up, null, { 'aria-pressed': !!ch?.up }), btn('그대로 할래', () => set(id, j.met ? { up: false } : undefined), null, { 'aria-pressed': ch?.up === false }))
        : btn('그래도 무게를 바꿀래', up, 'wide'),
      ch?.up ? h('div', { class: 'kg' }, `${C.fmtW(row)} →`, input, 'kg') : null,
      ch?.up && row.next == null && num(ch.w) == null ? h('p', { class: 'sm' }, '다음 칸이 몇 kg인지 기록이 없어. 기구에 적힌 숫자를 넣어 줘.') : null,
      h('p', { class: 'sm' }, h('strong', null, '다음 표: '), same ? `그대로 ${C.fmtW(after)} ${C.fmtSets(after)}` : `${C.fmtW(row)} ${C.fmtSets(row)} → ${C.fmtW(after)} ${C.fmtSets(after)}`,
        ch?.up && num(ch.w) ? ' (식으로 잡은 숫자라 확신 낮음)' : '', g && !ch?.up && !j.met ? ` · 남길 개수 지키고 ${g.n}개 더` : ''));
  };
  const skipped = D.days[D.draft.key].rows.filter(r => !item(r.id)?.sets.length);
  return [h('div', { class: 'hero' }, h('p', null, `${md(D.draft.date)} ${D.days[D.draft.key].name}`), h('h1', null, '오늘 결과')),
    h('div', { class: 'pad' }, list.map(one),
      skipped.length ? h('p', { class: 'note sm' }, '안 한 종목은 평가하지 않고 표도 그대로 둬: ' + skipped.map(r => r.name).join(', ')) : null,
      ready ? null : h('p', { class: 'note warn' }, '올릴 수 있는 종목의 무게를 먼저 정해 줘.'),
      h('div', { class: 'stack' }, btn('저장하고 다음 표 만들기', () => saveSession(list), 'primary wide', { disabled: !ready }), btn('기록으로 돌아가기', () => { ui.result = null; draw(); }, 'wide')))];
}
async function saveSession(list) {
  if (!D.draft) return;
  const dr = D.draft, day = D.days[dr.key], before = clone({ rows: day.rows, subs: day.subs });
  const byId = Object.fromEntries(list.map(x => [x.base.id, x]));
  let id = `${dr.date}-${dr.key}`;
  while (D.sessions.some(s => s.id === id)) id += '+';
  const s = {
    id, date: dr.date, key: dr.key, label: day.name, cond: list.some(x => x.other) ? '다른 순서로 한 종목: ' + list.filter(x => x.other).map(x => x.row.name).join(', ') : '', memo: dr.memo,
    table: dr.seq.map(i => C.planText(byId[i].row)),
    skipped: day.rows.filter(r => !item(r.id)?.sets.length).map(r => ({ name: r.name, reason: item(r.id)?.skip || '' })),
    items: dr.seq.map(i => { const x = byId[i]; return { ex: x.row.ex, name: x.row.name, memo: x.it.memo, sets: x.it.sets, ...(x.row.timed ? { timed: true } : {}), ...(x.row !== x.base ? { subFor: x.base.name } : {}), ...(x.ch?.up ? { raised: num(x.ch.w) } : {}) }; }),
  };
  for (const x of list) { const arr = x.row === x.base ? day.rows : day.subs; arr[arr.indexOf(x.row)] = x.after; }
  D.sessions.push(s);
  D.sessions.sort((a, b) => a.date.localeCompare(b.date));
  D.undo = { key: dr.key, id, before, draft: dr };
  D.draft = null; ui.result = ui.day = ui.open = null;
  const p = commit();
  draw(); scrollTo(0, 0);
  if (await p) toast(`저장했어. 다음은 ${D.days[nextKey()].name}야.`);
}
function undoFinish() {
  const u = D.undo;
  Object.assign(D.days[u.key], u.before);
  D.sessions = D.sessions.filter(s => s.id !== u.id);
  D.draft = u.draft; D.undo = null; ui.day = ui.open = null;
  commit(); draw(); scrollTo(0, 0);
}

/* ---------- 기록 화면 ---------- */
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); toast('복사했어. 원하는 곳에 붙여넣으면 돼.'); }
  catch { toast('복사하지 못했어. 글을 길게 눌러 복사해 줘.'); }
}
function shareSheet(s) {
  let memo = true;
  const hasMemo = !!s.memo || s.items.some(e => e.memo) || s.skipped?.some(k => k.reason);
  const pre = h('pre', null, C.recordText(s, memo));
  sheet(`${md(s.date)} ${s.label} 공유하기`, pre,
    hasMemo ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: true, onchange: e => { memo = e.target.checked; pre.textContent = C.recordText(s, memo); } }), '메모와 건너뛴 이유도 넣기') : null,
    navigator.share ? btn('공유하기', async () => {
      try { await navigator.share({ text: C.recordText(s, memo) }); closeSheet(); } catch (e) { if (e.name !== 'AbortError') copyText(C.recordText(s, memo)); }
    }, 'primary wide') : null,
    btn('글 복사하기', () => copyText(C.recordText(s, memo)), 'wide'));
}
function viewLog() {
  return h('div', { class: 'pad' }, h('h2', null, `운동 기록 ${D.sessions.length}개`), D.sessions.toReversed().map((s, i) => h('details', { class: 'card', open: i === 0 },
    h('summary', null, `${md(s.date)} ${s.label}`),
    s.cond ? h('p', { class: 'sm mut' }, s.cond) : null,
    s.items.map(e => h('p', { class: 'sm' }, h('strong', null, e.name), ` ${C.fmtDone(e.sets, e.timed)}`, e.subFor ? ` · ${e.subFor} 대신` : '', e.raised ? ` · 다음 ${e.raised}kg` : '', e.memo ? h('span', { class: 'mut' }, ` · ${e.memo}`) : null)),
    s.skipped?.length ? h('p', { class: 'sm mut' }, '안 함: ' + s.skipped.map(k => k.name + (k.reason ? ` (${k.reason})` : '')).join(', ')) : null,
    s.memo ? h('p', { class: 'sm mut' }, '메모: ' + s.memo) : null,
    btn('이 날 평가받기', () => evalSheet(s), 'primary wide'),
    btn('이 날 기록 공유하기', () => shareSheet(s), 'wide'))));
}

/** 그날 보고 운동한 표. 방금 끝낸 날은 끝내기 취소용으로 남겨 둔 표에서 찾는다. */
function tableOf(s) {
  if (s.table) return s.table;
  if (D.undo?.id !== s.id) return [];
  const { rows, subs } = D.undo.before, names = s.items.map(e => e.name);
  return [...rows, ...subs].filter(r => names.includes(r.name)).map(C.planText);
}
function evalSheet(s) {
  let view = C.VIEWS[D.meta.view] ? D.meta.view : 'choice';
  const at = D.sessions.indexOf(s), prev = D.sessions.slice(0, at).findLast(x => x.key === s.key);
  const feel = h('textarea', { placeholder: '예: 자리가 없어서 순서를 바꿨어', oninput: () => { pre.textContent = text(); } });
  const text = () => C.evalText({ session: s, prev, table: tableOf(s), view, feel: feel.value, criteria: D.criteria });
  const pre = h('pre', null, text());
  const pick = Object.entries(C.VIEWS).map(([k, v]) => btn([h('strong', null, v.name), h('small', null, v.hint)], () => {
    view = D.meta.view = k; commit(); pre.textContent = text();
    pick.forEach(b => b.setAttribute('aria-pressed', b.dataset.k === k));
  }, 'view', { 'data-k': k, 'aria-pressed': String(k === view) }));
  sheet(`${md(s.date)} ${s.label} 평가받기`, h('p', null, '어떤 눈으로 봐 줄까?'), pick,
    h('label', null, '오늘 느낌이나 이유 (안 적어도 돼)', feel),
    btn('Claude 앱으로 보내기', async () => {
      if (!navigator.share) return copyText(text());
      try { await navigator.share({ text: text() }); closeSheet(); } catch (e) { if (e.name !== 'AbortError') copyText(text()); }
    }, 'primary wide'),
    btn('글 복사하기', () => copyText(text()), 'wide'),
    h('details', null, h('summary', null, '보낼 글 보기'), pre));
}

/* ---------- 묻기 화면 ---------- */
function askData() {
  const a = ui.ask, all = dayKeys().flatMap(k => [...D.days[k].rows, ...D.days[k].subs].map(row => ({ label: D.days[k].name + (row.for ? ' 대체' : ''), key: k, row })));
  let sessions, rows;
  if (a.by === 'ex') {
    sessions = D.sessions.map(s => ({ ...s, skipped: [], items: s.items.filter(e => e.ex === a.ex) })).filter(s => s.items.length);
    rows = all.filter(x => x.row.ex === a.ex);
  } else {
    sessions = D.sessions.filter(s => s.date >= a.from && s.date <= a.to);
    const ks = new Set(sessions.map(s => s.key));
    rows = all.filter(x => ks.has(x.key) && !x.row.for);
  }
  return { n: sessions.length, text: C.askText({ question: a.q, sessions, rows, criteria: D.criteria }) };
}
function viewAsk() {
  const a = ui.ask, names = new Map();
  for (const s of D.sessions) for (const e of s.items) names.set(e.ex, e.name);
  for (const k of dayKeys()) for (const r of D.days[k].rows) if (!names.has(r.ex)) names.set(r.ex, r.name);
  if (!names.has(a.ex)) a.ex = D.sessions.at(-1)?.items[0].ex ?? [...names.keys()][0];
  a.to ||= ymd();
  if (!a.from) { const d = new Date(); d.setDate(d.getDate() - 14); a.from = ymd(d); }
  const info = h('p', { class: 'sm mut' }), pre = h('pre');
  const refresh = () => { const x = askData(); info.textContent = `운동 기록 ${x.n}개와 지금 표, 판정 기준을 함께 보내. 보낼 내용은 아래와 같아.`; pre.textContent = x.text; };
  const sel = h('select', { onchange: e => { a.ex = e.target.value; refresh(); } }, [...names].sort((x, y) => x[1].localeCompare(y[1], 'ko')).map(([v, t]) => h('option', { value: v }, t)));
  sel.value = a.ex;
  const date = k => h('input', { type: 'date', value: a[k], onchange: e => { a[k] = e.target.value; refresh(); } });
  const copy = async () => { try { await navigator.clipboard.writeText(askData().text); toast('복사했어. Claude 대화에 붙여넣으면 돼.'); } catch { toast('복사하지 못했어. 아래 글을 길게 눌러 복사해 줘.'); } };
  refresh();
  return h('div', { class: 'pad' }, h('h2', null, 'Claude에게 묻기'), h('div', { class: 'stack' },
    h('label', null, '궁금한 것', h('textarea', { value: a.q, placeholder: '예: 이 종목은 왜 안 늘까?', oninput: e => { a.q = e.target.value; refresh(); } })),
    h('div', { class: 'row' }, btn('종목으로 고르기', () => { a.by = 'ex'; draw(); }, a.by === 'ex' ? 'primary' : null, { 'aria-pressed': a.by === 'ex' }), btn('기간으로 고르기', () => { a.by = 'date'; draw(); }, a.by === 'date' ? 'primary' : null, { 'aria-pressed': a.by === 'date' })),
    a.by === 'ex' ? h('label', null, '종목', sel) : h('div', { class: 'grid2' }, h('label', null, '언제부터', date('from')), h('label', null, '언제까지', date('to'))),
    btn('Claude 앱으로 보내기', async () => {
      if (!navigator.share) return copy();
      try { await navigator.share({ text: askData().text }); } catch (e) { if (e.name !== 'AbortError') copy(); }
    }, 'primary wide'),
    btn('글 복사하기', copy, 'wide'), info, pre));
}

/* ---------- 설정 화면 ---------- */
const needBackup = () => !D.draft && (D.meta.backupAt ? daysAgo(D.meta.backupAt) >= 7 : daysAgo(D.meta.importedAt) >= 7 || D.sessions.length > (D.meta.importedCount ?? 0));
const backupFile = () => {
  const now = new Date();
  return new File([JSON.stringify({ ...D, savedAt: now.toISOString() })], `루틴기록_백업_${ymd(now)}_${pad(now.getHours())}${pad(now.getMinutes())}.txt`, { type: 'text/plain' });
};
const backedUp = () => { D.meta.backupAt = new Date().toISOString(); commit(); draw(); };
function download(f) {
  const u = URL.createObjectURL(f), a = h('a', { href: u, download: f.name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 60000);
}
async function shareBackup() {
  const f = backupFile();
  if (!navigator.canShare?.({ files: [f] })) { download(f); backedUp(); return toast('공유 창을 쓸 수 없어서 다운로드 폴더에 저장했어.'); }
  try { await navigator.share({ files: [f], title: f.name }); backedUp(); toast('드라이브에 파일이 올라갔는지 한 번 확인해 줘.'); }
  catch (e) { if (e.name !== 'AbortError') toast('보내지 못했어. "폰에 저장"을 써 줘.'); }
}
$('file').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  let x;
  try { x = JSON.parse(await f.text()); } catch { return toast('읽을 수 없는 파일이야. 바뀐 것은 없어.'); }
  const bad = C.checkData(x);
  if (bad) return toast(bad + ' 바뀐 것은 없어.');
  const put = async () => {
    const old = D;
    x.rev = Math.max(x.rev || 0, old?.rev || 0);
    x.meta ??= {}; x.meta.importedAt ??= new Date().toISOString(); x.meta.importedCount ??= x.sessions.length;
    delete x.savedAt; x.undo ??= null; x.draft ??= null;
    D = x; Object.assign(ui, { tab: 'go', day: null, open: null, result: null });
    const ok = await commit({ also: old ? { before: old } : {} });
    if (!ok && failed) { D = old; draw(); return; }
    prot = await store.protect().catch(() => false);
    draw(); scrollTo(0, 0); toast(`기록 ${D.sessions.length}개를 불러왔어.`);
  };
  if (!D) return put();
  const last = x.sessions.at(-1);
  confirmSheet('이 파일로 되살릴까?', `파일: 기록 ${x.sessions.length}개${last ? `, 마지막 ${md(last.date)} ${last.label}` : ''}. 지금 앱: 기록 ${D.sessions.length}개${D.sessions.length ? `, 마지막 ${md(D.sessions.at(-1).date)} ${D.sessions.at(-1).label}` : ''}. 지금 내용은 파일 내용으로 바뀌어. 잘못 골랐으면 설정에서 한 번 되돌릴 수 있어.`, '되살리기', put);
});
function viewSet() {
  const m = D.meta;
  const when = m.backupAt ? `${md(ymd(new Date(m.backupAt)))} (${daysAgo(m.backupAt) || '오늘'}${daysAgo(m.backupAt) ? '일 전' : ''})` : '아직 없음';
  return h('div', { class: 'pad' }, h('h2', null, '백업'), h('div', { class: 'stack' },
    h('p', null, `마지막 백업: ${when}`),
    btn('구글 드라이브로 백업하기', shareBackup, 'primary wide'),
    h('p', { class: 'sm mut' }, '공유 창이 열리면 "드라이브"를 골라 줘. 파일 하나에 기록과 표가 모두 들어 있어.'),
    btn('폰에 저장', () => { download(backupFile()); backedUp(); toast('다운로드 폴더에 저장했어. 폰을 잃어버리면 같이 없어지니 드라이브에도 보내 줘.'); }, 'wide'),
    btn('백업 파일로 되살리기', () => $('file').click(), 'wide'),
    btn('되살리기 직전으로 돌아가기', async () => {
      const b = await store.load('before').catch(() => null);
      if (!b) return toast('되돌릴 내용이 없어.');
      confirmSheet('되살리기 직전으로 돌아갈까?', `기록 ${b.sessions.length}개였을 때로 돌아가.`, '돌아가기', async () => { const cur = D; b.rev = cur.rev; D = b; ui.day = ui.open = ui.result = null; await commit({ also: { before: cur } }); draw(); });
    }, 'wide')),
  h('h2', null, '쉬는 시간 타이머'), h('div', { class: 'stack' },
    h('p', { class: 'sm mut' }, '세트를 저장하면 표에 적힌 휴식 시간만큼 저절로 시작돼. 시간을 바꾸려면 아래 표 고치기에서 휴식을 고쳐 줘.'),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !m.mute, onchange: e => { m.mute = !e.target.checked; commit(); } }), '끝나면 소리도 내기 (진동은 항상)'),
    !('Notification' in window) ? null : Notification.permission === 'granted' ? h('p', { class: 'sm' }, '다른 앱을 볼 때도 알림을 보내게 켜져 있어.')
      : Notification.permission === 'denied' ? h('p', { class: 'sm' }, '알림이 막혀 있어. 폰 설정의 앱 알림에서 켤 수 있어.')
        : btn('다른 앱을 볼 때도 알림 받기', async () => { await Notification.requestPermission(); draw(); }, 'wide')),
  h('h2', null, '저장 보호'), h('div', { class: 'stack' },
    h('p', null, prot ? '켜져 있어. 폰 공간이 부족해도 크롬이 기록을 알아서 지우지 않아.' : '아직 꺼져 있어. 홈 화면에 앱을 추가한 뒤 다시 요청해 줘.'),
    prot ? null : btn('저장 보호 요청하기', async () => { prot = await store.protect().catch(() => false); draw(); toast(prot ? '저장 보호가 켜졌어.' : '크롬이 아직 허락하지 않았어. 홈 화면에 추가하고 며칠 쓴 뒤 다시 눌러 줘.'); }, 'wide'),
    h('p', { class: 'sm mut' }, '저장 보호가 켜져 있어도 크롬에서 직접 "사이트 데이터 삭제"를 하면 지워져. 그래서 백업이 필요해.')),
  h('h2', null, '표 고치기'), dayKeys().map(k => h('details', { class: 'card' }, h('summary', null, D.days[k].name), D.draft?.key === k ? h('p', null, '지금 기록 중인 날이라 운동을 끝낸 뒤에 고칠 수 있어.') : h('div', { class: 'stack' },
    D.days[k].rows.map((r, i) => btn(`${i + 1}. ${r.name} · ${C.fmtW(r)}`, () => editSheet(k, r), 'wide')),
    btn('+ 종목 추가', () => editSheet(k, null), 'wide'),
    D.days[k].subs.map(r => btn(`대체: ${r.name} · ${C.fmtW(r)}`, () => editSheet(k, r), 'wide')),
    btn('알아 둘 것 고치기', () => { const t = h('textarea', { value: [...D.days[k].cues, ...D.days[k].notes].join('\n'), rows: '10' }); sheet('알아 둘 것', h('label', null, '한 줄에 하나씩', t), btn('저장', () => { D.days[k].cues = t.value.split('\n').map(x => x.trim()).filter(Boolean); D.days[k].notes = []; commit(); closeSheet(); draw(); }, 'primary wide')); }, 'wide')))),
  h('h2', null, '판정 기준'), h('ol', { class: 'sm' }, D.criteria.items.map(x => h('li', null, x))));
}

/* ---------- 그리기 ---------- */
function draw() {
  timer.show(D?.draft?.rest ?? null);
  const nav = $('nav'), main = $('main');
  if (!D) {
    nav.hidden = true;
    main.replaceChildren(h('div', { class: 'hero' }, h('h1', null, '루틴 기록')), h('div', { class: 'pad stack' }, h('p', null, '처음 한 번만 데이터 파일을 넣어 줘. 파일은 이 폰 안에만 저장되고 인터넷으로 나가지 않아.'), btn('데이터 파일 고르기', () => $('file').click(), 'primary wide')));
    return;
  }
  nav.hidden = false;
  nav.replaceChildren(...[['go', '운동'], ['log', '기록'], ['ask', '묻기'], ['set', '설정']].map(([k, t]) => btn(t, () => { ui.tab = k; draw(); scrollTo(0, 0); }, null, { 'aria-current': ui.tab === k ? 'page' : null })));
  const v = { go: viewGo, log: viewLog, ask: viewAsk, set: viewSet }[ui.tab]();
  main.replaceChildren(...[v].flat());
}

/* ---------- 시작 ---------- */
timer.setup({
  mute: () => D?.meta.mute,
  more: () => { const r = D.draft?.rest; if (!r) return; D.draft.rest = { end: r.end + 30000, total: r.total + 30 }; commit(); timer.show(D.draft.rest); },
  stop: () => { if (D.draft) D.draft.rest = null; commit(); timer.show(null); },
});
$('sheet').addEventListener('click', e => { if (e.target === $('sheet')) closeSheet(); });
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !D) return;
  const x = await store.load().catch(() => null);
  if (x && (x.rev || 0) > (D.rev || 0)) reload();
});
try {
  D = await store.load();
  prot = await store.isProtected().catch(() => false);
  if (D && !prot) prot = await store.protect().catch(() => false);
  if (D?.draft) openNext(D.draft.key);
  draw();
} catch {
  $('main').replaceChildren(h('p', { class: 'pad' }, '폰의 저장 공간을 열지 못했어. 앱을 닫았다가 다시 열어 줘. 비공개(시크릿) 창에서는 쓸 수 없어.'));
}
if ('serviceWorker' in navigator) {
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) location.reload(); });
  navigator.serviceWorker.register('sw.js').then(reg => {
    const seen = () => { if (reg.waiting && navigator.serviceWorker.controller) { waiting = reg.waiting; if (D && !ui.open) draw(); } };
    seen();
    reg.addEventListener('updatefound', () => { const w = reg.installing; w?.addEventListener('statechange', seen); });
  }).catch(() => {});
}
