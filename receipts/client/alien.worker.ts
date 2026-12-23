import { sculptAlien } from './alien-sculpt.ts';

addEventListener('message', ({ data: { key, face, color, cells } }) => {
  const made = sculptAlien(face, color, cells);
  postMessage({ key, made }, { transfer: Object.values(made).map((a) => a.buffer as ArrayBuffer) });
});
