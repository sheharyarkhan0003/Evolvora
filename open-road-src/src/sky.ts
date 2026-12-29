import * as THREE from "three";
import type { Place } from "./world";
import { clamp, lerp, smooth } from "./noise";
import { SKY_GLSL, U } from "./shared";

export type Season = "spring" | "summer" | "autumn" | "winter";
export type Weather = "clear" | "cloudy" | "rain" | "fog";

/* Colours of the sky through the day, by the sun's height (sine of its angle). */
const KEYS = [
  { h: -0.30, zen: 0x081226, hor: 0x1b2c4a, sun: 0x9fb6e6, glow: 0x000000, si: 0.62, amb: 0.52 },
  { h: -0.12, zen: 0x0e1a3a, hor: 0x3a3a5c, sun: 0x8fa0d0, glow: 0x7a3a30, si: 0.2, amb: 0.58 },
  { h: 0.01, zen: 0x274a80, hor: 0xd98a5e, sun: 0xff8a45, glow: 0xff7a2c, si: 1.3, amb: 0.75 },
  { h: 0.16, zen: 0x2f66a8, hor: 0xe8bd90, sun: 0xffb673, glow: 0xffa050, si: 3.0, amb: 1.0 },
  { h: 0.42, zen: 0x2a68b8, hor: 0xb4cfe2, sun: 0xffe6c4, glow: 0xffd9a0, si: 3.7, amb: 1.2 },
  { h: 1.00, zen: 0x2262b4, hor: 0xb0d0e8, sun: 0xfff3e0, glow: 0xffe8c8, si: 3.9, amb: 1.3 },
];
const A = new THREE.Color(), B = new THREE.Color();
const LAND: Record<Place, Record<Season, number[]>> = {
  //            grass a, grass b, dry patches, rock a, rock b, sand, forest floor, leaf a, leaf b, needles
  hills: {
    spring: [0x5f8434, 0x779a42, 0x949f55, 0x6f6c66, 0x8f8b82, 0xa8976f, 0x425a2a, 0x628c38, 0x8aac50, 0x2f5232],
    summer: [0x5d7434, 0x7d8a42, 0xa69a5a, 0x6f6c66, 0x8f8b82, 0xa8976f, 0x3f5228, 0x4a682c, 0x6b8238, 0x2c4a2c],
    autumn: [0x7d7a32, 0x978438, 0xa87c3c, 0x6b655e, 0x8b8378, 0xa08c66, 0x7a5228, 0xb8561c, 0xd99a2a, 0x34502c],
    winter: [0x75734c, 0x8a8460, 0x94845e, 0x66666a, 0x85868c, 0x988c74, 0x6a6652, 0x77684c, 0x8c7c5c, 0x34523c],
  },
  coast: {
    spring: [0x6d9038, 0x8aa244, 0xb0a458, 0x8a7a66, 0xab9a82, 0xd8c49a, 0x4a6230, 0x5a8434, 0x7ca046, 0x31552f],
    summer: [0x9a9444, 0xb5a254, 0xc8ab66, 0x8f7c66, 0xb09a80, 0xdcc89e, 0x5c6432, 0x4d7030, 0x6c863c, 0x2f5030],
    autumn: [0xa08a44, 0xb0904c, 0xba9658, 0x8a7864, 0xa8947c, 0xd2bc92, 0x74602f, 0xa8641f, 0xc99434, 0x35502e],
    winter: [0x7f8458, 0x938f68, 0x9d9070, 0x7e766c, 0x9c9288, 0xc4b594, 0x656850, 0x6f6c4c, 0x858060, 0x355240],
  },
  desert: {
    spring: [0xc09058, 0xcfa068, 0xa8a058, 0xa3522f, 0xd08a58, 0xd0a878, 0x98965a, 0x7f8c48, 0x98a05a, 0x56753e],
    summer: [0xc48c54, 0xd4a068, 0xc99a5c, 0xa04a2a, 0xd48a56, 0xd8b080, 0xa89058, 0x8a8a4a, 0xa09a5a, 0x5a743e],
    autumn: [0xb87e4c, 0xc8925c, 0xb68a50, 0x964628, 0xc67e50, 0xcca070, 0x9c7c48, 0x9a7c3e, 0xb0924c, 0x5c7040],
    winter: [0xa88460, 0xb89672, 0xa89270, 0x8c4e38, 0xb47c5e, 0xbca080, 0x8c7c60, 0x808058, 0x949068, 0x587050],
  },
};

const SKY_VERT = `varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }`;
const SKY_FRAG = /* glsl */`
varying vec3 vDir; ${SKY_GLSL}
float h21(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
void main(){
  vec3 d = normalize(vDir); vec3 c = skyBase(d);
  float up = max(d.y, 0.0);
  if (uNight > 0.01 && d.y > 0.0) {
    vec3 g = d * 190.0; vec3 id = floor(g); float r = h21(id);
    float star = smoothstep(0.986, 1.0, r) * smoothstep(0.42, 0.05, length(fract(g) - 0.5));
    c += vec3(0.8, 0.88, 1.0) * star * uNight * 1.6 * smoothstep(0.02, 0.25, d.y);
  }
  float s = dot(d, uSun);
  float disc = mix(smoothstep(0.99985, 0.99994, s) * 14.0, smoothstep(0.99990, 0.99994, s) * 2.2, uNight);
  // Two layers of clouds on a high flat ceiling.
  float cl = 0.0;
  if (d.y > 0.008) {
    vec2 q = d.xz / (d.y + 0.10);
    vec2 w = uTime * vec2(0.0011, 0.0006);
    float n1 = texture2D(uNoise, q * 0.055 + w).r, n2 = texture2D(uNoise, q * 0.21 + w * 2.1 + n1 * 0.06).g, n3 = texture2D(uNoise, q * 0.75 + w * 3.0).b;
    float n = n1 * 0.60 + n2 * 0.29 + n3 * 0.11;
    float e = mix(0.70, 0.22, uCloud);
    cl = smoothstep(e, e + 0.22, n);
    vec2 toSun = normalize(uSun.xz + 1e-4) * 0.35;
    float m1 = texture2D(uNoise, (q + toSun) * 0.055 + w).r * 0.60 + n2 * 0.29 + n3 * 0.11;
    float lit = clamp(0.62 + (n - m1) * 3.2 - (n - e) * 0.55, 0.0, 1.0);
    vec3 dark = mix(uHorizon, uZenith, 0.45) * mix(0.85, 0.62, uCloud) + uSunCol * 0.02;
    vec3 bright = uHorizon * 0.55 + uSunCol * 0.20 + uGlow * 0.35 * pow(max(s, 0.0), 6.0);
    vec3 cc = mix(dark, bright, lit);
    cl *= smoothstep(0.008, 0.16, d.y);
    c = mix(c, cc, cl * 0.93);
  }
  c += (uSunCol * 0.25 + vec3(uNight * 0.7)) * disc * (1.0 - cl * 0.96) * smoothstep(-0.01, 0.01, d.y);
  gl_FragColor = vec4(min(c, vec3(9.0)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const WATER_FRAG = /* glsl */`
varying vec3 vW; ${SKY_GLSL}
uniform vec3 uDeep, uShallow; 
void main(){
  vec3 v = vW - cameraPosition; float dist = length(v); vec3 d = v / dist;
  vec2 p = vW.xz; float t = uTime;
  vec4 a = texture2D(uNoise, p / 47.0 + t * vec2(0.011, 0.007)), b = texture2D(uNoise, p / 13.0 - t * vec2(0.021, -0.013)), e = texture2D(uNoise, p / 260.0 + t * 0.002);
  vec2 g = (vec2(a.r, a.g) - 0.5) * 0.30 + (vec2(b.b, b.r) - 0.5) * 0.22;
  g *= mix(1.0, 0.25, smoothstep(100.0, 1800.0, dist));
  vec3 n = normalize(vec3(g.x, 1.0, g.y));
  float f = 0.03 + 0.97 * pow(1.0 - max(dot(-d, n), 0.0), 5.0);
  f = min(f, 0.72);
  vec3 r = reflect(d, n); r.y = abs(r.y);
  float day = clamp(uSun.y * 3.0 + 0.25, 0.03, 1.0) * (1.0 - uNight * 0.93);
  vec3 c = mix(mix(uDeep, uShallow, e.r * 0.7) * day, skyBase(r), f);
  c += uSunCol * (1.0 - uCloud * 0.85) * pow(max(dot(r, uSun), 0.0), 340.0) * 1.6;
  gl_FragColor = vec4(hazed(c, vW), 0.95);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Sky {
  readonly group = new THREE.Group();
  readonly sun = new THREE.DirectionalLight(0xffffff, 3);
  private amb = new THREE.HemisphereLight(0xffffff, 0x555544, 1);
  private water: THREE.Mesh;
  private pmrem: THREE.PMREMGenerator;
  private envScene = new THREE.Scene();
  private env: THREE.WebGLRenderTarget | null = null;
  private envKey = "";
  private drops: THREE.LineSegments; private flakes: THREE.Points;
  private dropU = { uCam: { value: new THREE.Vector3() }, uTime: U.uTime, uVel: { value: new THREE.Vector3() }, uAmt: { value: 0 } };
  night = 0; hour = 9; wet = 0;

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene) {
    const mat = new THREE.ShaderMaterial({ vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, uniforms: U as never, side: THREE.BackSide, depthWrite: false });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), mat);
    dome.frustumCulled = false; dome.renderOrder = 10; // drawn last, only where nothing else is
    this.envScene.add(new THREE.Mesh(new THREE.SphereGeometry(5, 32, 16), mat));
    this.pmrem = new THREE.PMREMGenerator(renderer);

    const wm = new THREE.ShaderMaterial({
      vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: WATER_FRAG, transparent: true,
      uniforms: { ...U, uDeep: { value: new THREE.Color(0x06303f) }, uShallow: { value: new THREE.Color(0x1c6a74) } } as never,
    });
    const wg = new THREE.PlaneGeometry(14000, 14000, 24, 24); wg.rotateX(-Math.PI / 2);
    this.water = new THREE.Mesh(wg, wm); this.water.frustumCulled = false; this.water.renderOrder = 11;

    const s = this.sun; s.castShadow = true;
    s.shadow.bias = -0.0004; s.shadow.normalBias = 0.06;
    const c = s.shadow.camera; c.left = c.bottom = -85; c.right = c.top = 85; c.near = 10; c.far = 620;
    this.setShadow(2048);

    // Rain and snow: a box of drops around the camera that wraps for ever.
    const N = 5200, line = new Float32Array(N * 6), end = new Float32Array(N * 2), pt = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const x = Math.random(), y = Math.random(), z = Math.random();
      line.set([x, y, z, x, y, z], i * 6); end[i * 2 + 1] = 1; pt.set([x, y, z], i * 3);
    }
    const lg = new THREE.BufferGeometry(); lg.setAttribute("position", new THREE.BufferAttribute(line, 3)); lg.setAttribute("aEnd", new THREE.BufferAttribute(end, 1));
    const pg = new THREE.BufferGeometry(); pg.setAttribute("position", new THREE.BufferAttribute(pt, 3));
    const wrap = `uniform vec3 uCam, uVel; uniform float uTime, uAmt; varying float vA;
      vec3 place(vec3 p, vec3 size, vec3 fall){ vec3 q = p * size + fall * uTime; return uCam + mod(q - uCam, size) - size * 0.5; }`;
    this.drops = new THREE.LineSegments(lg, new THREE.ShaderMaterial({
      uniforms: this.dropU, transparent: true, depthWrite: false,
      vertexShader: `${wrap} attribute float aEnd; void main(){ vec3 w = place(position, vec3(34.,18.,34.), vec3(1.5,-17.,.6)); w += (vec3(1.5,-17.,.6) - uVel) * 0.028 * aEnd; vA = uAmt * (1. - aEnd * .7); gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.); }`,
      fragmentShader: `varying float vA; void main(){ gl_FragColor = vec4(.72,.78,.86, vA * .30); }`,
    }));
    this.flakes = new THREE.Points(pg, new THREE.ShaderMaterial({
      uniforms: this.dropU, transparent: true, depthWrite: false,
      vertexShader: `${wrap} void main(){ vec3 w = place(position, vec3(46.,24.,46.), vec3(1.2,-2.1,.7)); w.x += sin(uTime * 1.3 + position.y * 40.) * .5; vec4 m = viewMatrix * vec4(w, 1.); vA = uAmt * smoothstep(.8, 3., -m.z); gl_Position = projectionMatrix * m; gl_PointSize = clamp(70. / -m.z, 1.5, 11.); }`,
      fragmentShader: `varying float vA; void main(){ float r = length(gl_PointCoord - .5); gl_FragColor = vec4(.93,.95,1., vA * .85 * smoothstep(.5, .15, r)); }`,
    }));
    for (const o of [this.drops, this.flakes]) { o.frustumCulled = false; o.renderOrder = 12; o.visible = false; }
    this.group.add(dome, this.water, s, s.target, this.amb, this.drops, this.flakes);
    scene.add(this.group);
  }

  setShadow(size: number) {
    this.sun.castShadow = size > 0;
    if (size && this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose(); this.sun.shadow.map = null;
    }
  }

  setLand(place: Place, season: Season) {
    const c = LAND[place][season];
    [U.uG1, U.uG2, U.uG3, U.uR1, U.uR2, U.uSand, U.uWood, U.uLeafA, U.uLeafB, U.uNeedle].forEach((u, i) => u.value.set(c[i]));
    const winter = season === "winter";
    U.uSnow.value = winter ? (place === "hills" ? 1 : place === "coast" ? 0.35 : 0.25) : 0;
    U.uSnowLine.value = place === "desert" ? 9999 : winter ? 60 : season === "summer" ? 330 : 270;
    U.uStrata.value = place === "desert" ? 1 : 0;
    U.uSea.value = place === "desert" ? 0 : 1;
    U.uGrassTall.value = place === "desert" ? 0.75 : winter ? 0.6 : season === "summer" ? 1.15 : 1;
    this.water.visible = place !== "desert";
  }

  /* Work out all light for this moment. */
  update(focus: THREE.Vector3, cam: THREE.Vector3, vel: THREE.Vector3, hour: number, weather: Weather, snowing: boolean) {
    this.hour = hour;
    const a = (hour - 6) / 12 * Math.PI, sy = Math.sin(a) * 0.86;
    let k = 0; while (k < KEYS.length - 2 && KEYS[k + 1].h < sy) k++;
    const p = KEYS[k], q = KEYS[k + 1], t = clamp((sy - p.h) / (q.h - p.h), 0, 1);
    const mix = (u: { value: THREE.Color }, m: "zen" | "hor" | "sun" | "glow") => u.value.set(p[m]).lerp(A.set(q[m]), t);
    mix(U.uZenith, "zen"); mix(U.uHorizon, "hor"); mix(U.uSunCol, "sun"); mix(U.uGlow, "glow");
    let power = lerp(p.si, q.si, t), amb = lerp(p.amb, q.amb, t);
    this.night = U.uNight.value = 1 - smooth(-0.16, 0.0, sy);

    // The moon takes over from the sun below the horizon.
    const moon = sy < -0.10, az = moon ? a + Math.PI : a;
    const h = moon ? Math.max(0.3, -sy) : Math.max(sy, 0.035);
    U.uSun.value.set(Math.cos(az) * 0.85, h, -0.42 - 0.25 * Math.sin(az)).normalize();
    if (moon) power *= smooth(-0.10, -0.2, sy); else power *= smooth(-0.10, 0.03, sy) || 0.0001;

    const grey = weather === "clear" ? 0 : weather === "cloudy" ? 0.55 : weather === "rain" ? 0.9 : 0.8;
    const L = B.copy(U.uHorizon.value).lerp(U.uZenith.value, 0.35), lum = L.r * 0.3 + L.g * 0.55 + L.b * 0.15;
    A.setRGB(lum * 0.96, lum, lum * 1.05);
    U.uZenith.value.lerp(A, grey * 0.85); A.multiplyScalar(1.25); U.uHorizon.value.lerp(A, grey * 0.8);
    U.uGlow.value.multiplyScalar(1 - grey * 0.85);
    power *= 1 - grey * 0.78; amb *= 1 + grey * 0.12;
    U.uCloud.value = weather === "clear" ? 0.46 : weather === "cloudy" ? 0.72 : 1;
    U.uShade.value = weather === "clear" ? 0.42 : weather === "cloudy" ? 0.3 : 0;
    U.uHaze.value = weather === "clear" ? 0.00021 : weather === "cloudy" ? 0.00030 : weather === "rain" ? 0.00085 : 0.0048;
    const falling = weather === "rain" ? 1 : 0;
    this.wet = U.uWet.value = snowing ? 0 : falling;
    this.dropU.uAmt.value = falling; this.dropU.uCam.value.copy(cam); this.dropU.uVel.value.copy(vel);
    this.drops.visible = falling > 0 && !snowing; this.flakes.visible = falling > 0 && snowing;

    this.sun.color.copy(U.uSunCol.value); this.sun.intensity = power;
    U.uSunCol.value.multiplyScalar(Math.min(power, 4));
    this.amb.color.copy(U.uZenith.value).lerp(U.uHorizon.value, 0.78);
    const m = Math.max(this.amb.color.r, this.amb.color.g, this.amb.color.b, 1e-3);
    this.amb.color.multiplyScalar(1 / m);
    this.amb.groundColor.copy(U.uG1.value).lerp(this.amb.color, 0.35).multiplyScalar(0.6);
    this.amb.intensity = amb * 1.25;

    // Shadows follow the car in whole texels, so their edges do not crawl.
    const s = this.sun, texel = 170 / s.shadow.mapSize.x * 8;
    s.target.position.set(Math.round(focus.x / texel) * texel, Math.round(focus.y / texel) * texel, Math.round(focus.z / texel) * texel);
    s.position.copy(s.target.position).addScaledVector(U.uSun.value, 320);
    s.target.updateMatrixWorld();
    this.water.position.set(Math.round(cam.x / 100) * 100, 0, Math.round(cam.z / 100) * 100);

    // The car's reflections, refreshed only when the light has really changed.
    const key = `${Math.round(hour * 5)}|${weather}`;
    if (key !== this.envKey) {
      this.envKey = key;
      const next = this.pmrem.fromScene(this.envScene, 0, 0.1, 20);
      this.scene.environment = next.texture;
      this.env?.dispose(); this.env = next;
    }
    this.scene.environmentIntensity = 0.75;
    this.renderer.toneMappingExposure = lerp(0.95, 1.35, this.night);
  }
}
