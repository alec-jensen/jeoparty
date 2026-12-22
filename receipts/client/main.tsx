import { BASE } from './base.ts';
import { render } from 'preact';
import '@fontsource/anton/400.css';
import '@fontsource/space-grotesk/400.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/700.css';
import '@fontsource/space-mono/400.css';
import '@fontsource/space-mono/700.css';
import './styles.css';
import { Home } from './Home.tsx';
import { Party } from './Party.tsx';
import { sfx, unlockAudio } from './sound.ts';
import { Tv } from './Tv.tsx';

// Browsers only allow sound after a touch; take the first one.
addEventListener('pointerdown', (e) => {
  unlockAudio();
  if ((e.target as Element).closest('button:not(:disabled), .button, summary')) sfx.tap();
}, { capture: true });

// Cards lean toward the pointer.
if (matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)').matches) {
  let tilted: HTMLElement | null = null;
  addEventListener('pointermove', (e) => {
    const el = (e.target as Element).closest?.<HTMLElement>('.tilt') ?? null;
    if (tilted && tilted !== el) tilted.style.cssText += ';--rx:0deg;--ry:0deg';
    tilted = el;
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--ry', `${((e.clientX - r.left) / r.width - 0.5) * 12}deg`);
    el.style.setProperty('--rx', `${(0.5 - (e.clientY - r.top) / r.height) * 12}deg`);
  }, { passive: true });
}

function App() {
  const [, page, code] = location.pathname.slice(BASE.length).split('/');
  if (page === 'p' && code) return <Party code={code.toUpperCase()} />;
  if (page === 'tv' && code) return <Tv code={code.toUpperCase()} />;
  return <Home />;
}

render(<App />, document.getElementById('app')!);
