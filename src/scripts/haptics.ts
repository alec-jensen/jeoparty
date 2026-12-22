// Phone vibration for both games. Android and most others use the Vibration API. Safari has none;
// on iOS 17.4–26.4 clicking a hidden switch gives one system tick, so patterns become ticks there.
// Later iOS versions ignore scripted clicks, and nothing happens.

/** Milliseconds: buzz, pause, buzz… */
const PATTERNS = {
  tap: [8],
  select: [15],
  lock: [30, 40, 50],
  alert: [60, 60, 60],
  yourturn: [80, 60, 80, 60, 160],
  clue: [25],
  go: [50],
  buzz: [120],
  won: [150, 50, 250],
  lost: [40, 40, 40],
  correct: [30, 50, 30, 50, 90],
  wrong: [220, 80, 220],
  coins: [20, 30, 20, 30, 20, 30, 40],
  stamp: [70],
  tick: [12],
  urgent: [35],
  exposed: [300, 100, 100, 100, 300],
  win: [100, 60, 100, 60, 100, 60, 400],
};

export type Haptic = keyof typeof PATTERNS;

const isIOS = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function iosTick() {
  const label = document.createElement('label');
  label.ariaHidden = 'true';
  label.style.display = 'none';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.setAttribute('switch', '');
  label.append(input);
  document.head.append(label);
  label.click();
  label.remove();
}

let pending: ReturnType<typeof setTimeout>[] = [];

export function haptic(name: Haptic) {
  if (typeof navigator === 'undefined') return;
  const pattern = PATTERNS[name];
  if (typeof navigator.vibrate === 'function') {
    navigator.vibrate(pattern);
    return;
  }
  if (!isIOS()) return;
  pending.forEach(clearTimeout);
  pending = [];
  let at = 0;
  pattern.forEach((ms, i) => {
    // Even entries are buzzes. Ticks closer than this blur into one.
    if (i % 2 === 0) {
      if (at === 0) iosTick();
      else pending.push(setTimeout(iosTick, at));
    }
    at += Math.max(ms, 40);
  });
}
