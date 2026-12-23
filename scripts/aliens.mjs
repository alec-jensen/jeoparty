// Renders the pictures phones use for the aliens, from the same 3D models as the big screen, into
// public/aliens. Run it after changing receipts/shared/aliens.ts or receipts/client/alien-sculpt.ts:
//   npm install --no-save playwright && npx playwright install chromium && node scripts/aliens.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'vite';

const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const PORT = 4700;
const SIZE = 192;
const FACES = 30;
const COLOURS = 10;

const vite = await createServer({ root: 'receipts', configFile: false, logLevel: 'error', server: { port: PORT, fs: { allow: ['..'] } }, optimizeDeps: { include: ['three/webgpu', 'three/tsl'] } });
await vite.listen();
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--headless=new', '--enable-unsafe-webgpu'] });
const page = await browser.newPage();
await page.goto(`http://localhost:${PORT}/aliens.html`);
await page.waitForFunction('window.ready');
mkdirSync('public/aliens', { recursive: true });
for (let face = 0; face < FACES; face++) {
  const pictures = await page.evaluate(async ([face, colours, size]) => {
    await window.draw(Array.from({ length: colours }, (_, c) => [face, c]), size, colours, 0.22, 0.4, -1);
    const all = document.querySelector('canvas');
    return Array.from({ length: colours }, (_, c) => {
      const one = Object.assign(document.createElement('canvas'), { width: size, height: size });
      one.getContext('2d').drawImage(all, c * size, 0, size, size, 0, 0, size, size);
      return one.toDataURL('image/webp', 0.86).split(',')[1];
    });
  }, [face, COLOURS, SIZE]);
  pictures.forEach((data, color) => writeFileSync(`public/aliens/${face}-${color}.webp`, Buffer.from(data, 'base64')));
}
await browser.close();
await vite.close();
console.log(`Drew ${FACES * COLOURS} pictures.`);
process.exit();
