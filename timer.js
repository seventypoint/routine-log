// 쉬는 시간 타이머. 끝나는 시각을 기억해 두고 남은 시간을 계산해서, 화면이 멈췄다 돌아와도 시간이 맞다.
const bar = document.getElementById('rest');
let rest = null, fired = false, every = null, lock = null, sound = null, on = {};

/** 버튼을 누른 순간에 불러야 폰이 나중에 소리를 허락한다. */
export function wakeSound() {
  try { sound ??= new AudioContext(); sound.resume(); } catch { /* 소리를 못 쓰는 폰은 진동만 쓴다 */ }
}
export const clock = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

function beep() {
  if (!sound || on.mute?.()) return;
  for (let i = 0; i < 3; i++) {
    const o = sound.createOscillator(), g = sound.createGain(), t = sound.currentTime + i * 0.35;
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    o.connect(g).connect(sound.destination);
    o.start(t); o.stop(t + 0.27);
  }
}
async function alarm() {
  beep();
  navigator.vibrate?.([300, 150, 300, 150, 300]);
  if (document.visibilityState === 'hidden' && globalThis.Notification?.permission === 'granted') {
    const reg = await navigator.serviceWorker?.getRegistration();
    reg?.showNotification('쉬는 시간 끝', { body: '다음 세트를 시작해.', tag: 'rest', icon: 'icon-192.png', vibrate: [300, 150, 300, 150, 300] }).catch(() => {});
  }
}
// 쉬는 동안에는 화면이 저절로 꺼지지 않게 한다.
async function keepAwake() {
  if (lock || !rest || fired || document.visibilityState !== 'visible') return;
  try {
    const l = await navigator.wakeLock.request('screen');
    if (!rest || fired || lock) return void l.release();
    lock = l;
    l.addEventListener('release', () => { if (lock === l) lock = null; });
  } catch { /* 절전 모드에서는 거절될 수 있다 */ }
}
const letSleep = () => { lock?.release(); lock = null; };

function tick() {
  if (!rest) return;
  const left = Math.ceil((rest.end - Date.now()) / 1000);
  if (left <= 0 && !fired) { fired = true; alarm(); setTimeout(() => { if (fired) letSleep(); }, 15000); }
  bar.classList.toggle('over', left <= 0);
  bar.querySelector('strong').textContent = left > 0 ? clock(left) : `쉬기 끝 +${clock(-left)}`;
  bar.querySelector('.fill').style.width = `${Math.max(0, Math.min(100, left / rest.total * 100))}%`;
}
/** r = { end: 끝나는 시각, total: 전체 초 } 또는 null */
export function show(r) {
  if (r?.end === rest?.end) return;
  rest = r ? { ...r } : null;
  clearInterval(every);
  bar.hidden = !rest;
  document.body.classList.toggle('resting', !!rest);
  if (!rest) return letSleep();
  fired = rest.end <= Date.now();
  if (fired) letSleep(); else keepAwake();
  every = setInterval(tick, 250);
  tick();
}
export function setup(o) {
  on = o;
  bar.querySelector('.more').addEventListener('click', () => { wakeSound(); o.more(); });
  bar.querySelector('.stop').addEventListener('click', o.stop);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    tick(); keepAwake();
    navigator.serviceWorker?.getRegistration().then(g => g?.getNotifications({ tag: 'rest' })).then(n => n?.forEach(x => x.close())).catch(() => {});
  });
}
