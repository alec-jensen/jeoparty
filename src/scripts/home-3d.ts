// The home page's 3D: the spinning logo everywhere, and the game-show set behind wide screens.
// Both load lazily and are optional; the page reads fine without WebGL (or with ?3d=off).
export function startHomeScene(logo: HTMLElement) {
  if (new URLSearchParams(location.search).get('3d') === 'off') return;

  void import('./intro-3d')
    .then(({ createLogoIdle }) => createLogoIdle(logo, '/fonts/Anton.typeface.json', { canvasExpand: 1.4 }))
    .catch((err) => console.warn('3D logo unavailable', err));

  // Phones mostly come here to type a code, so they skip the heavier set.
  if (innerWidth < 900) return;
  void import('../../receipts/client/stage3d.ts').then(async ({ createStage }) => {
    const canvas = document.createElement('canvas');
    canvas.className = 'hp-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    try {
      (await createStage(canvas, false, 'classic')).set({ kind: 'ambient', mood: 'lobby' });
    } catch (err) {
      console.warn('3D unavailable on this device', err);
      return;
    }
    document.body.prepend(canvas);
    requestAnimationFrame(() => canvas.classList.add('on'));
  });
}
