// 기록을 폰 안(IndexedDB)에 저장한다. 인터넷으로 보내지 않는다.
let dbp;
const open = () => dbp ??= new Promise((ok, no) => {
  const q = indexedDB.open('routine-log', 1);
  q.onupgradeneeded = () => q.result.createObjectStore('kv');
  q.onsuccess = () => { q.result.onversionchange = () => { q.result.close(); dbp = null; }; ok(q.result); };
  q.onerror = () => { dbp = null; no(q.error); };
});
export async function load(key = 'main') {
  const db = await open();
  return new Promise((ok, no) => { const q = db.transaction('kv').objectStore('kv').get(key); q.onsuccess = () => ok(q.result ?? null); q.onerror = () => no(q.error); });
}
let chain = Promise.resolve();
/** 앞의 저장이 끝난 뒤 차례로 저장한다. 다른 창이 더 새로 저장했으면 덮어쓰지 않는다. */
export function save(data, { force = false, also = {} } = {}) {
  const copy = JSON.parse(JSON.stringify(data));
  const run = async () => {
    const db = await open();
    await new Promise((ok, no) => {
      const t = db.transaction('kv', 'readwrite', { durability: 'strict' }), s = t.objectStore('kv');
      let stale = false;
      const q = s.get('main');
      q.onsuccess = () => {
        if (!force && q.result && (q.result.rev || 0) >= copy.rev) { stale = true; t.abort(); return; }
        s.put(copy, 'main');
        for (const [k, v] of Object.entries(also)) s.put(v, k);
      };
      t.oncomplete = () => ok();
      t.onabort = () => no(stale ? new Error('stale') : t.error || new Error('abort'));
    });
  };
  const p = chain.then(run);
  chain = p.catch(() => {});
  return p;
}
export const isProtected = async () => !!(await navigator.storage?.persisted?.());
export const protect = async () => !!(await navigator.storage?.persist?.());
