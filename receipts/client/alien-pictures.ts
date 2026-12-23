// Development only: takes the aliens' portraits, for phones. See scripts/aliens.mjs.
import * as THREE from 'three/webgpu';
import { createAliens, type Pose } from './alien3d.ts';
import { studioEnvironment } from './set3d.ts';
import { t } from './shaders.ts';

const canvas = document.querySelector('canvas')!;
const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha: true });
await renderer.init();
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
const scene = new THREE.Scene();
scene.environment = studioEnvironment(renderer).texture;
scene.environmentIntensity = 0.75;
scene.add(new THREE.HemisphereLight(0xcfc4ff, 0x3a1a3a, 1.1));
const key = new THREE.DirectionalLight(0xfff0dd, 2.4);
key.position.set(2.5, 4, 5);
const rim = new THREE.DirectionalLight(0x9fd0ff, 2.2);
rim.position.set(-4, 3, -4);
scene.add(key, rim);
const time = t.uniform(0.3);
const aliens = createAliens(time);
const camera = new THREE.OrthographicCamera();

/** Draws a list of aliens in a grid, `size` pixels each. `turn` in radians. */
Object.assign(window, {
  async draw(list: [number, number][], size: number, columns: number, turn = 0, at = 0.3, sleep = 0, poses: Partial<Pose>[] = []) {
    time.value = at;
    const rows = Math.ceil(list.length / columns);
    renderer.setPixelRatio(1);
    renderer.setSize(size * columns, size * rows);
    Object.assign(camera, { left: 0, right: columns * 2.45, top: 0, bottom: -rows * 2.45, near: 0.1, far: 50 });
    camera.position.z = 20;
    camera.updateProjectionMatrix();
    const made = await Promise.all(list.map(async ([face, color], i) => {
      const a = aliens.make({ face, color }, 1 / 0.88, false);
      a.sleep(sleep);
      Object.assign(a.pose, poses[i % Math.max(1, poses.length)]);
      a.group.position.set(((i % columns) + 0.5) * 2.45, -(Math.floor(i / columns) + 0.5) * 2.45 - 0.13, 0);
      a.group.rotation.y = turn;
      await a.ready;
      scene.add(a.group);
      return a.group;
    }));
    await renderer.compileAsync(scene, camera);
    renderer.render(scene, camera);
    renderer.render(scene, camera);
    for (const g of made) scene.remove(g);
  },
  picture: () => canvas.toDataURL('image/webp', 0.86),
  ready: true,
});
