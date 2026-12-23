// Hand-written GLSL for the set: haze beams, stage floor, sky, board faces and the final grade.
import * as THREE from 'three';

/** Tileable 3D noise, sampled by the haze and the sky instead of computing it per pixel. */
export function noiseTexture(size = 32) {
  const data = new Uint8Array(size ** 3);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 256;
  const texture = new THREE.Data3DTexture(data, size, size, size);
  texture.format = THREE.RedFormat;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

/** A spotlight cone, ray-marched through drifting smoke. Apex at the origin, pointing down. */
export const BEAM = { height: 15, radius: 2.7 };

export function hazeMaterial(noise: THREE.Data3DTexture, color: number) {
  return new THREE.ShaderMaterial({
    uniforms: { noise: { value: noise }, color: { value: new THREE.Color(color) }, time: { value: 0 }, strength: { value: 1 }, floorY: { value: -2.6 } },
    defines: { STEPS: 18, H: BEAM.height.toFixed(1), R: BEAM.radius.toFixed(1) },
    vertexShader: `
      varying vec3 vLocal; varying vec3 vCam; varying vec3 vWorld;
      void main() {
        vLocal = position;
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        vCam = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: `
      precision highp sampler3D;
      uniform sampler3D noise; uniform vec3 color; uniform float time, strength, floorY;
      varying vec3 vLocal; varying vec3 vCam; varying vec3 vWorld;
      void main() {
        float far = length(vLocal - vCam);
        vec3 rd = (vLocal - vCam) / far;
        float span = min(far, R * 2.6);
        float stepLen = span / float(STEPS);
        // Per-pixel jitter hides the banding between steps.
        float t = far - span + stepLen * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        float light = 0.0;
        for (int i = 0; i < STEPS; i++, t += stepLen) {
          vec3 p = vCam + rd * t;
          float down = -p.y / H;
          if (down <= 0.0 || down >= 1.0) continue;
          float edge = length(p.xz) / (R * down + 0.04);
          if (edge >= 1.0) continue;
          vec3 w = mix(cameraPosition, vWorld, t / far);
          if (w.y < floorY) continue;
          vec3 q = w * 0.11 + vec3(time * 0.018, -time * 0.035, time * 0.01);
          float smoke = texture(noise, q).r * 0.65 + texture(noise, q * 2.7 + 0.37).r * 0.35;
          smoke = smoothstep(0.25, 0.85, smoke);
          light += pow(1.0 - edge, 1.6) * (1.0 - down) * (0.25 + 1.5 * smoke) * stepLen;
          light += 0.05 * stepLen / (1.0 + down * down * 90.0);
        }
        gl_FragColor = vec4(color * light * 0.34 * strength, 1.0);
      }`,
    side: THREE.BackSide, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
  });
}

/** Stage floor: blurred mirror, LED grid, rings of light rolling outwards. Works with Reflector. */
export const floorShader = {
  name: 'StageFloor',
  uniforms: {
    color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null },
    colorA: { value: new THREE.Color() }, colorB: { value: new THREE.Color() }, time: { value: 0 }, mirror: { value: 1 },
  },
  vertexShader: `
    uniform mat4 textureMatrix; varying vec4 vUv; varying vec3 vWorld;
    void main() {
      vUv = textureMatrix * vec4(position, 1.0);
      vec4 world = modelMatrix * vec4(position, 1.0);
      vWorld = world.xyz;
      gl_Position = projectionMatrix * viewMatrix * world;
    }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform vec3 color, colorA, colorB; uniform float time, mirror;
    varying vec4 vUv; varying vec3 vWorld;
    float line(float x, float width) { float d = abs(fract(x - 0.5) - 0.5); return 1.0 - smoothstep(0.0, width + fwidth(x) * 1.5, d); }
    void main() {
      vec2 p = vWorld.xz;
      float r = length(p);
      vec3 base = vec3(0.006, 0.003, 0.016);

      if (mirror > 0.5) {
        // Poisson-ish blur that widens with distance, like polished stone.
        vec2 uv = vUv.xy / vUv.w;
        float spread = 0.0015 + r * 0.00022;
        vec3 refl = vec3(0.0);
        // Every slab is polished a little differently.
        vec2 slab = floor(p / 1.6 + 0.5);
        float worn = fract(sin(dot(slab, vec2(12.9898, 78.233))) * 43758.5453);
        spread *= 0.85 + worn * 0.3;
        for (int i = 0; i < 14; i++) {
          float a = float(i) * 2.39996, d = sqrt(float(i) + 0.5);
          refl += texture2D(tDiffuse, uv + vec2(cos(a), sin(a)) * d * spread).rgb;
        }
        float fresnel = 0.28 + 0.6 * pow(1.0 - abs(normalize(cameraPosition - vWorld).y), 3.0);
        base += refl / 14.0 * fresnel * (0.8 + 0.3 * worn);
      }

      float fade = exp(-r * 0.11);
      vec3 hue = mix(colorA, colorB, 0.5 + 0.5 * sin(r * 0.35 - time * 0.5));
      float grid = max(line(p.x / 1.6, 0.008), line(p.y / 1.6, 0.008));
      float wave = pow(0.5 + 0.5 * sin(r * 1.15 - time * 2.2), 14.0);
      base += hue * (grid * (0.05 + 0.55 * wave) + wave * 0.025) * fade;
      // Pools of light where the beams land.
      for (int i = 0; i < 4; i++) {
        vec2 c = vec2(float(i) * 4.6 - 6.9 + sin(time * 0.45 + float(i) * 1.7) * 3.0, -4.0);
        base += (mod(float(i), 2.0) < 0.5 ? colorA : colorB) * exp(-dot(p - c, p - c) * 0.35) * 0.09;
      }
      float edge = smoothstep(19.0, 27.0, r);
      gl_FragColor = vec4(mix(base, vec3(0.003, 0.002, 0.008), edge), 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};

/** A slow nebula with a few twinkling stars behind everything. */
export function skyMaterial(noise: THREE.Data3DTexture) {
  return new THREE.ShaderMaterial({
    uniforms: { noise: { value: noise }, colorA: { value: new THREE.Color() }, colorB: { value: new THREE.Color() }, time: { value: 0 } },
    vertexShader: `varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      precision highp sampler3D;
      uniform sampler3D noise; uniform vec3 colorA, colorB; uniform float time;
      varying vec3 vDir;
      float fbm(vec3 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { v += a * texture(noise, p).r; p *= 2.1; a *= 0.5; } return v; }
      void main() {
        vec3 d = normalize(vDir);
        vec3 p = d * 0.16 + vec3(time * 0.0025, 0.0, time * 0.0015);
        float warp = fbm(p * 1.7);
        float a = smoothstep(0.42, 0.78, fbm(p + warp * 0.12));
        float b = smoothstep(0.45, 0.8, fbm(p * 1.3 - warp * 0.1 + 0.5));
        float horizon = exp(-abs(d.y - 0.02) * 4.0);
        vec3 col = vec3(0.0035, 0.0018, 0.011);
        col += colorA * a * a * 0.075 + colorB * b * b * 0.06;
        col += mix(colorA, colorB, warp) * horizon * 0.045;
        float star = smoothstep(0.985, 1.0, texture(noise, d * 2.6).r);
        col += vec3(0.8, 0.85, 1.0) * star * (0.35 + 0.3 * sin(time * 2.0 + d.x * 90.0));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide, depthWrite: false,
  });
}

/** The lit face of a board tile: glass gradient, moving foil sheen and a neon bevel. */
export function faceMaterial(label: THREE.Texture, header: boolean, seed: number) {
  return new THREE.ShaderMaterial({
    uniforms: { label: { value: label }, time: { value: 0 }, seed: { value: seed }, header: { value: header ? 1 : 0 }, flash: { value: 0 }, aspect: { value: 1 } },
    vertexShader: `
      varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal); vV = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform sampler2D label; uniform float time, seed, header, flash, aspect;
      varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      void main() {
        vec2 q = (vUv - 0.5) * vec2(aspect, 1.0);
        vec2 half_ = vec2(aspect, 1.0) * 0.5 - 0.1;
        float d = length(max(abs(q) - half_, 0.0)) - 0.07;
        if (d > 0.012) discard;

        vec3 low = mix(vec3(0.006, 0.012, 0.11), vec3(0.12, 0.012, 0.2), header);
        vec3 high = mix(vec3(0.028, 0.09, 0.52), vec3(0.22, 0.07, 0.72), header);
        vec3 col = mix(low, high, smoothstep(0.0, 1.0, vUv.y));
        col += high * 0.7 * exp(-dot(q, q) * 4.0);
        col *= 0.93 + 0.07 * sin(vUv.y * 160.0);

        float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.0);
        float sweep = fract(time * 0.16 + seed) * 4.0 - 1.5;
        float band = exp(-pow((vUv.x + vUv.y * 0.45 - sweep) * 6.0, 2.0));
        vec3 foil = 0.5 + 0.5 * cos(6.2831 * (vec3(0.0, 0.33, 0.67) + vUv.x * 0.6 + time * 0.05));
        col += band * (0.07 + foil * 0.08) + foil * fres * 0.18;

        float rim = smoothstep(-0.035, -0.004, d);
        vec3 neon = mix(vec3(0.05, 0.6, 1.0), vec3(1.0, 0.1, 0.45), 0.5 + 0.5 * sin(time * 0.9 + seed * 6.0 + vUv.x * 2.0));
        col = mix(col, neon * 1.5, rim * 0.85);

        vec4 ink = texture2D(label, vUv);
        col = mix(col, ink.rgb * (1.0 + band * 0.12), ink.a);
        col += flash * vec3(1.6, 1.2, 0.5);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** Last pass on the big screen: lens fringing, vignette, grain and the impact punch. */
export const gradeShader = {
  uniforms: { tDiffuse: { value: null }, time: { value: 0 }, punch: { value: 0 } },
  vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float time, punch; varying vec2 vUv;
    void main() {
      vec2 c = vUv - 0.5;
      float r2 = dot(c, c);
      vec2 uv = vUv - c * punch * 0.035 * (1.0 - r2);
      vec2 shift = c * (r2 * 0.0035 + punch * 0.02);
      vec3 col = vec3(texture2D(tDiffuse, uv + shift).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - shift).b);
      col = mix(col, col * col * (3.0 - 2.0 * col), 0.18);
      col *= 1.0 - smoothstep(0.18, 0.75, r2) * 0.55;
      col += (fract(sin(dot(vUv * 913.7 + fract(time), vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.016;
      col += punch * punch * 0.18;
      gl_FragColor = vec4(col, 1.0);
    }`,
};

/** Softens what is far behind the stage, like a long lens, then adds the half-resolution haze. */
export const hazeComposite = {
  uniforms: { tDiffuse: { value: null }, tHaze: { value: null }, tDepth: { value: null }, focus: { value: 1 }, texel: { value: new THREE.Vector2() } },
  vertexShader: gradeShader.vertexShader,
  fragmentShader: `
    uniform sampler2D tDiffuse, tHaze, tDepth; uniform vec2 texel; uniform float focus; varying vec2 vUv;
    // Matches the camera's near and far planes.
    float distanceAt(vec2 uv) { float z = texture2D(tDepth, uv).r * 2.0 - 1.0; return 24.0 / (120.1 - z * 119.9); }
    void main() {
      vec3 col = texture2D(tDiffuse, vUv).rgb;
      float here = distanceAt(vUv);
      float blur = smoothstep(17.0, 32.0, here) * focus;
      if (blur > 0.02) {
        float total = 1.0;
        for (int i = 0; i < 9; i++) {
          float a = float(i) * 2.39996, d = sqrt((float(i) + 0.5) / 9.0);
          vec2 uv = vUv + vec2(cos(a), sin(a)) * d * blur * texel * 2.6;
          // Things in focus must not smear into the background.
          float w = smoothstep(15.0, 19.0, distanceAt(uv));
          col += min(texture2D(tDiffuse, uv).rgb, vec3(4.0)) * w;
          total += w;
        }
        col /= total;
      }
      vec3 haze = texture2D(tHaze, vUv).rgb * 0.4;
      haze += (texture2D(tHaze, vUv + texel).rgb + texture2D(tHaze, vUv - texel).rgb
        + texture2D(tHaze, vUv + vec2(texel.x, -texel.y)).rgb + texture2D(tHaze, vUv + vec2(-texel.x, texel.y)).rgb) * 0.15;
      gl_FragColor = vec4(col + haze, 1.0);
    }`,
};
