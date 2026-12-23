// What is outside the studio: a ringed giant, an ocean world and a couple of moons, far behind the
// stage. Each is a sphere with its surface worked out per pixel, lit by one distant sun.
import * as THREE from 'three/webgpu';
import { t } from './shaders.ts';

const { Fn, vec2, vec3, vec4, float, texture3D, positionLocal, positionWorld, normalWorld, normalLocal, cameraPosition, uniform, mix, smoothstep, sin, abs, dot, normalize, length, pow, max, fract, exp } = t;

const SUN = new THREE.Vector3(0.75, 0.45, 0.5).normalize();

export function createSpace(noise: THREE.Data3DTexture) {
  const group = new THREE.Group();
  const spinning: { object: THREE.Object3D; speed: number }[] = [];
  const sun = uniform(SUN);

  /** Layered noise. The texture is coarse, so the detail comes from stacking many sizes of it. */
  const fbm = (p: any, layers = 5) => {
    let sum = float(0);
    let total = 0;
    for (let i = 0; i < layers; i++) {
      const a = 0.5 ** (i + 1);
      sum = sum.add(texture3D(noise, p.mul(2.03 ** i).add(i * 0.17)).r.mul(a));
      total += a;
    }
    return sum.div(total);
  };

  /** `shine`: how glossy each spot is, 0 to 1, for seas. Their sun is far outside the studio, so the light on them is worked out here, by the same rules: rough ground scatters it, and water throws it back. */
  function planet(radius: number, at: [number, number, number], air: any, surface: (p: any) => any, speed: number, shine: ((p: any) => any) | null = null) {
    const material = new THREE.MeshBasicNodeMaterial({ fog: false });
    material.colorNode = Fn(() => {
      const n = normalize(normalWorld);
      const view = normalize(cameraPosition.sub(positionWorld));
      const facing = max(dot(n, view), 0);
      const light = dot(n, sun);
      // A soft edge to night, warmer where the sun is low through the air.
      const day = smoothstep(-0.12, 0.45, light);
      const dusk = exp(pow(abs(light.sub(0.05)).mul(6), 2).negate());
      const rim = pow(facing.oneMinus(), 3);
      const glare = shine ? pow(max(dot(normalize(sun.add(view)), n), 0), 60).mul(shine(normalize(normalLocal))).mul(day).mul(1.6) : float(0);
      return surface(normalize(normalLocal)).mul(day.mul(0.95).add(0.012)).add(vec3(1, 0.93, 0.8).mul(glare))
        .add(vec3(1, 0.42, 0.2).mul(dusk).mul(0.05))
        .add(air.mul(rim).mul(day.add(0.06)).mul(1.1));
    })();
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 96, 64), material);
    mesh.position.set(...at);
    group.add(mesh);
    spinning.push({ object: mesh, speed });

    // Air glowing just past the edge.
    const halo = new THREE.MeshBasicNodeMaterial({ fog: false, transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending });
    const n = normalize(normalWorld);
    const edge = max(dot(n, normalize(positionWorld.sub(cameraPosition))), 0);
    halo.colorNode = air.mul(pow(edge.mul(2.1), 3)).mul(smoothstep(-0.3, 0.6, dot(n, sun))).mul(0.35);
    const shell = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.09, 64, 48), halo);
    shell.position.copy(mesh.position);
    group.add(shell);
    return mesh;
  }

  // A gas giant: bands pushed about by turbulence, with one great storm.
  const giantAt: [number, number, number] = [-27, 15, -46];
  const giant = planet(8.2, giantAt, vec3(1, 0.55, 0.75), (p) => {
    const churn = fbm(p.mul(vec3(0.22, 0.75, 0.22))).sub(0.5);
    const y = p.y.add(churn.mul(0.17));
    const bands = sin(y.mul(21)).mul(0.5).add(0.5).mul(0.65).add(sin(y.mul(47).add(1.3)).mul(0.5).add(0.5).mul(0.35));
    const base = mix(vec3(0.36, 0.09, 0.2), vec3(0.98, 0.62, 0.44), bands);
    const pale = mix(base, vec3(1, 0.86, 0.72), smoothstep(0.52, 0.72, fbm(p.mul(vec3(0.5, 2.6, 0.5)), 4)).mul(0.55));
    const eye = length(vec2(p.x.sub(0.25).mul(1), p.y.add(0.28).mul(2.1)));
    const storm = smoothstep(0.24, 0.05, eye.add(churn.mul(0.1))).mul(smoothstep(0, 0.3, p.z));
    return mix(pale, vec3(0.86, 0.2, 0.16), storm.mul(0.8));
  }, 0.012);
  giant.rotation.z = 0.35;

  const ringMaterial = new THREE.MeshBasicNodeMaterial({ fog: false, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  ringMaterial.fragmentNode = Fn(() => {
    const r = length(positionLocal.xy).div(8.2);
    const grain = texture3D(noise, vec3(r.mul(2.6), 0.3, 0.7)).r.mul(0.6).add(texture3D(noise, vec3(r.mul(9.7), 0.1, 0.2)).r.mul(0.4));
    const gap = smoothstep(0.012, 0.03, abs(r.sub(1.86)));
    const body = smoothstep(1.32, 1.4, r).mul(smoothstep(2.3, 2.18, r)).mul(gap);
    // The planet's shadow falls across the far side.
    const from = positionWorld.sub(vec3(...giantAt));
    const along = dot(from, sun);
    const off = length(from.sub(sun.mul(along)));
    const shade = along.lessThan(0).select(smoothstep(7.7, 8.6, off), float(1));
    return vec4(mix(vec3(0.62, 0.36, 0.42), vec3(1, 0.82, 0.68), grain).mul(shade.mul(0.85).add(0.03)), body.mul(grain.mul(0.75).add(0.3)));
  })();
  const ring = new THREE.Mesh(new THREE.RingGeometry(8.2 * 1.3, 8.2 * 2.32, 160, 1), ringMaterial);
  ring.position.set(...giantAt);
  ring.rotation.set(-1.22, 0.24, 0);
  group.add(ring);

  // An ocean world, with land, ice at the poles and drifting cloud.
  planet(4.6, [29, 17.5, -44], vec3(0.35, 0.75, 1), (p) => {
    const height = fbm(p.mul(0.42), 6);
    const land = smoothstep(0.5, 0.54, height);
    const sea = mix(vec3(0.01, 0.06, 0.2), vec3(0.03, 0.32, 0.45), smoothstep(0.36, 0.5, height));
    const ground = mix(vec3(0.1, 0.3, 0.14), vec3(0.5, 0.4, 0.24), smoothstep(0.54, 0.64, height));
    const ice = smoothstep(0.78, 0.86, abs(p.y).add(height.sub(0.5).mul(0.4)));
    const cloud = smoothstep(0.5, 0.68, fbm(p.mul(vec3(0.6, 1.1, 0.6)).add(4.2), 6));
    return mix(mix(mix(sea, ground, land), vec3(0.85, 0.93, 1), ice), vec3(0.95), cloud.mul(0.85));
  }, 0.03, (p) => smoothstep(0.53, 0.5, fbm(p.mul(0.42), 6)).mul(smoothstep(0.66, 0.5, fbm(p.mul(vec3(0.6, 1.1, 0.6)).add(4.2), 6))));

  const rock = (tint: any) => (p: any) => {
    const n = fbm(p.mul(0.9), 6);
    const pits = smoothstep(0.42, 0.5, fbm(p.mul(1.9).add(2.7), 3));
    return tint.mul(n.mul(1.1).add(0.12)).mul(pits.mul(0.5).add(0.5));
  };
  planet(1.5, [-13, 21.5, -42], vec3(0.1, 0.1, 0.12), rock(vec3(0.85, 0.8, 0.78)), 0.02);
  planet(0.95, [19, 22.5, -45], vec3(0.12, 0.08, 0.05), rock(vec3(0.95, 0.62, 0.42)), 0.04);

  return {
    group,
    update(dt: number) {
      for (const s of spinning) s.object.rotateY(s.speed * dt);
    },
  };
}
