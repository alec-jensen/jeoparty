// A 3D set and game board behind the presenter screen.
//
// This only watches the page: the presenter script keeps drawing its ordinary
// board and overlays, and the 3D scene follows whatever they show. If WebGL is
// missing (or ?3d=off is in the address) the page stays exactly as it was.
import { createStage } from '../../receipts/client/stage3d.ts';
import type { BoardColumn, Scene3D } from '../../receipts/client/stage.tsx';

const shown = (el: Element | null) => !!el && !el.classList.contains('hidden');

export async function startPresenter3d() {
  if (new URLSearchParams(location.search).get('3d') === 'off') return;
  const root = document.getElementById('scale-root');
  const boardEl = document.getElementById('presenterBoard');
  if (!root || !boardEl) return;

  const canvas = document.createElement('canvas');
  canvas.className = 'p3d-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  let stage: Awaited<ReturnType<typeof createStage>>;
  try {
    // If the graphics driver gives out, carry on with the ordinary page underneath.
    stage = await createStage(canvas, true, 'classic', () => {
      canvas.remove();
      document.documentElement.classList.remove('p3d');
    });
  } catch (err) {
    console.warn('3D unavailable on this screen', err);
    return;
  }
  document.body.prepend(canvas);
  document.documentElement.classList.add('p3d');

  function readBoard(): BoardColumn[] {
    const columns: BoardColumn[] = [...boardEl!.querySelectorAll<HTMLElement>('.presenter-cat-header')]
      .map((h) => ({ title: h.textContent ?? '', tiles: [] }));
    for (const cell of boardEl!.querySelectorAll<HTMLElement>('.presenter-q-cell')) {
      columns[Number(cell.dataset.col)]?.tiles.push({
        id: cell.dataset.qid!,
        value: Number(cell.dataset.value),
        text: '$' + cell.dataset.value,
        used: cell.classList.contains('used'),
      });
    }
    return columns;
  }

  let clue = '';
  let buzzed = false;
  let over = false;
  function sync() {
    const overlay = document.getElementById('questionOverlay');
    const gameOver = shown(document.getElementById('presenterGameOver'));
    const intro = shown(document.getElementById('jpFlash'));
    const asking = shown(overlay);
    const category = document.getElementById('qCategory')?.textContent ?? '';
    const columns = readBoard();

    let scene: Scene3D;
    if (gameOver) scene = { kind: 'ambient', mood: 'win' };
    else if (intro || !shown(document.getElementById('gameScreen'))) scene = { kind: 'ambient', mood: 'lobby' };
    else if (asking) scene = { kind: 'ambient', mood: category.includes('DAILY DOUBLE') ? 'reveal' : 'tense' };
    else if (columns.length) {
      const r = boardEl!.getBoundingClientRect();
      scene = { kind: 'board', mood: 'board', columns, rect: [r.left, r.top, r.width, r.height].map(Math.round) as [number, number, number, number] };
    } else scene = { kind: 'ambient', mood: 'board' };
    stage.set(scene);
    // The flat board keeps its place in the layout but is only seen if 3D has nothing to show.
    boardEl!.style.visibility = scene.kind === 'board' || asking ? 'hidden' : '';
    // The winners stand alone on the set, without the game screen showing through.
    document.getElementById('gameScreen')!.style.visibility = gameOver ? 'hidden' : '';

    const question = asking ? category : '';
    if (question && question !== clue && question.includes('DAILY DOUBLE')) stage.burst('coins');
    clue = question;
    const buzz = asking && shown(document.getElementById('buzzBanner'));
    if (buzz && !buzzed) stage.shake();
    buzzed = buzz;
    if (gameOver && !over) {
      stage.burst('confetti');
      stage.burst('fireworks', 14);
    }
    over = gameOver;
  }

  let queued = 0;
  const later = () => {
    queued ||= requestAnimationFrame(() => {
      queued = 0;
      sync();
    });
  };
  new MutationObserver(later).observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] });
  // The page rescales itself on resize, so measure after it has.
  addEventListener('resize', () => setTimeout(later, 60));
  // Tile labels are drawn on canvas, which needs the font already loaded.
  void document.fonts.load('40px Anton').finally(sync);
}
