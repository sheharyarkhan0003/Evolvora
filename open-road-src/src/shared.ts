import * as THREE from "three";
import { Noise } from "./noise";

/* One set of light, haze and season values, used by every material, so the
   whole picture changes together. */

function noiseTexture() {
  const S = 256, d = new Uint8Array(S * S * 4), ch: Float32Array[] = [];
  for (let c = 0; c < 4; c++) {
    const n = new Noise(77 + c * 13), a = new Float32Array(S * S);
    let lo = 9, hi = -9;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      let s = 0, amp = 1, f = 4;
      for (let o = 0; o < 5; o++) { s += amp * n.n(x / S * f, y / S * f, f); amp *= 0.55; f *= 2; }
      a[y * S + x] = s; lo = Math.min(lo, s); hi = Math.max(hi, s);
    }
    for (let i = 0; i < a.length; i++) a[i] = (a[i] - lo) / (hi - lo);
    ch.push(a);
  }
  for (let i = 0; i < S * S; i++) for (let c = 0; c < 4; c++) d[i * 4 + c] = ch[c][i] * 255;
  const t = new THREE.DataTexture(d, S, S);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}

const col = (h = 0xffffff) => ({ value: new THREE.Color(h) });
export const U = {
  uNoise: { value: noiseTexture() },
  uTime: { value: 0 },
  uSun: { value: new THREE.Vector3(0, 1, 0) },
  uSunCol: col(), uGlow: col(), uZenith: col(), uHorizon: col(),
  uHaze: { value: 0.0003 }, uCloud: { value: 0.4 }, uNight: { value: 0 },
  uShade: { value: 0.4 },          // strength of the cloud shadows on the ground
  uWet: { value: 0 }, uSnow: { value: 0 }, uSnowLine: { value: 260 },
  uG1: col(), uG2: col(), uG3: col(), uR1: col(), uR2: col(), uSand: col(), uWood: col(),
  uStrata: { value: 0 }, uSea: { value: 1 },
  uLeafA: col(), uLeafB: col(), uNeedle: col(),
  uGrassFar: { value: 110 }, uGrassTall: { value: 1 },
};

/* Sky colour in a direction. The haze uses it too, so hills fade into the sky behind them. */
export const SKY_GLSL = /* glsl */`
uniform sampler2D uNoise; uniform float uTime, uHaze, uCloud, uNight, uShade;
uniform vec3 uSun, uSunCol, uGlow, uZenith, uHorizon;
vec3 skyBase(vec3 d){
  float h = clamp(d.y, 0.0, 1.0);
  vec3 c = mix(uHorizon, uZenith, 1.0 - pow(1.0 - h, 3.2));
  float s = max(dot(d, uSun), 0.0);
  float low = 1.0 - h;
  c += uGlow * (0.55 * pow(s, 5.0) * low * low + 0.35 * pow(s, 60.0));
  return c;
}
vec3 hazed(vec3 c, vec3 wp){
  vec3 v = wp - cameraPosition; float dist = length(v); vec3 d = v / max(dist, 1e-3);
  float thin = exp(-max(wp.y - 30.0, 0.0) * 0.0016);
  float f = 1.0 - exp(-pow(dist * uHaze * mix(0.45, 1.0, thin), 1.35));
  d.y = max(d.y, 0.015);
  return mix(c, skyBase(normalize(d)), f);
}`;

export const GROUND_GLSL = /* glsl */`
uniform vec3 uG1, uG2, uG3, uR1, uR2, uSand, uWood; uniform float uSnow, uSnowLine, uStrata, uSea, uWet;
vec3 groundColor(vec3 p, vec3 n, float wood, vec4 A, vec4 B, vec4 C){
  vec3 g = mix(uG1, uG2, smoothstep(0.32, 0.68, A.r));
  g = mix(g, uG3, smoothstep(0.52, 0.74, B.g * 0.45 + A.b * 0.55) * 0.75);
  g = mix(g, uWood, wood * 0.6);
  g *= 0.72 + 0.56 * C.r * (0.6 + 0.8 * B.a);
  float s = 1.0 - n.y;
  vec3 rock = mix(uR1, uR2, B.r) * (0.62 + 0.7 * C.g);
  if (uStrata > 0.5) {
    float b1 = texture2D(uNoise, vec2(p.y / 58.0 + A.r * 0.10, 0.37)).r;
    float b2 = texture2D(uNoise, vec2(p.y / 17.0 + A.g * 0.12, 0.71)).g;
    rock = mix(uR1, uR2, smoothstep(0.34, 0.66, b1 * 0.65 + b2 * 0.35)) * (0.74 + 0.5 * C.g);
  }
  g = mix(g, rock, smoothstep(0.15, 0.33, s + (B.b - 0.5) * 0.16 + (A.g - 0.5) * 0.08 + max(p.y - 170.0, 0.0) * 0.0006));
  float shore = (1.0 - smoothstep(0.8, 3.6, p.y + (B.r - 0.5) * 3.0)) * uSea;
  g = mix(g, uSand * (0.8 + 0.4 * C.r) * mix(0.55, 1.0, smoothstep(-0.2, 1.1, p.y)), shore);
  float snow = max(uSnow, smoothstep(uSnowLine, uSnowLine + 90.0, p.y + (A.b - 0.5) * 120.0));
  snow *= smoothstep(0.58, 0.8, n.y + (B.r - 0.5) * 0.35 + (C.b - 0.5) * 0.12) * smoothstep(0.3, 1.5, p.y);
  g = mix(g, vec3(0.80, 0.85, 0.93) * (0.9 + 0.14 * B.a), snow * 0.96);
  return g * (1.0 - 0.28 * uWet * (1.0 - snow));
}`;

interface PatchOptions {
  key: string;
  vars?: string;            // shared by both shaders
  vertexHead?: string; vertex?: string;       // after <begin_vertex>
  head?: string; color?: string;              // changes diffuseColor
  rough?: string;                             // changes roughnessFactor
  glow?: string;                              // changes outgoingLight before the haze
  leafy?: boolean;                            // two-sided cards that light up against the sun
}

/* Adds haze, cloud shadows and our own colour code to a three.js material. */
export function patch<T extends THREE.Material>(m: T, o: PatchOptions): T {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vWP;\n${o.vars || ""}\n${o.vertexHead || ""}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\n${o.vertex || ""}`)
      .replace("#include <project_vertex>", `#include <project_vertex>
        { vec4 w4 = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          w4 = instanceMatrix * w4;
        #endif
        vWP = (modelMatrix * w4).xyz; }`);
    let f = s.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vWP;\n${o.vars || ""}\n${SKY_GLSL}\n${o.head || ""}`)
      .replace("#include <color_fragment>", `#include <color_fragment>\n${o.color || ""}`)
      .replace("#include <opaque_fragment>", `
        { float cs = texture2D(uNoise, (vWP.xz + uTime * vec2(9.0, 5.0)) / 2100.0).r;
          outgoingLight *= 1.0 - uShade * smoothstep(0.46, 0.66, cs); }
        ${o.leafy ? "outgoingLight += diffuseColor.rgb * uSunCol * 0.17 * pow(max(dot(normalize(vWP - cameraPosition), uSun), 0.0), 4.0);" : ""}
        ${o.glow || ""}
        outgoingLight = hazed(outgoingLight, vWP);
        #include <opaque_fragment>`);
    if (o.rough) f = f.replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>\n${o.rough}`);
    if (o.leafy) f = f.replace("#include <normal_fragment_begin>", "float faceDirection = 1.0;\nvec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;");
    s.fragmentShader = f;
  };
  m.customProgramCacheKey = () => o.key;
  return m;
}

/* A plain coloured material with the shared haze. */
export const plain = (color: number, extra: THREE.MeshLambertMaterialParameters = {}) =>
  patch(new THREE.MeshLambertMaterial({ color, ...extra }), { key: "plain" });
