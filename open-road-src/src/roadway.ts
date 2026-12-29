import * as THREE from "three";
import { Noise, cellRand, clamp } from "./noise";
import { patch } from "./shared";
import { HALF, STEP, type World } from "./world";

/* The road surface and what stands beside it, in pieces of 132 m. */
const LEN = 66, POLE = 22;
const LATS = [-5.6, -4.45, -HALF, -1.9, 0, 1.9, HALF, 4.45, 5.6], DROP = [-0.7, -0.05, 0, 0, 0, 0, 0, -0.05, -0.7];

const box = (w: number, h: number, d: number, y = 0) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(0, y, 0); return g; };

function chevron() {
  const c = document.createElement("canvas"); c.width = c.height = 64; const g = c.getContext("2d")!;
  g.fillStyle = "#16181c"; g.fillRect(0, 0, 64, 64); g.fillStyle = "#f3f0e4";
  g.beginPath(); g.moveTo(12, 6); g.lineTo(32, 6); g.lineTo(54, 32); g.lineTo(32, 58); g.lineTo(12, 58); g.lineTo(34, 32); g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

interface Piece { group: THREE.Group; own: THREE.BufferGeometry[]; inst: THREE.InstancedMesh[] }

export class Roadway {
  readonly group = new THREE.Group();
  private pieces = new Map<number, Piece>();
  private noise = new Noise(991);
  private road: THREE.Material; private steel: THREE.Material; private stone: THREE.Material; private wood: THREE.Material;
  private white: THREE.Material; private lamp: THREE.MeshBasicMaterial; private sign: THREE.Material; private wire: THREE.LineBasicMaterial;
  private gPost = box(0.11, 1.0, 0.05, 0.42); private gRef = box(0.07, 0.13, 0.065, 0.78); private gRail = box(0.09, 0.95, 0.12, 0.2);
  private gFence = box(0.11, 1.35, 0.11, 0.45); private gPole: THREE.BufferGeometry; private gArm = box(1.9, 0.12, 0.12, 7.3); private gSign = box(0.75, 0.75, 0.04, 1.15);

  constructor(private world: World, dry: boolean) {
    this.road = patch(new THREE.MeshStandardMaterial({ roughness: 0.93, metalness: 0, envMapIntensity: 0.6 }), {
      key: "road", vars: "varying vec2 vR;", vertexHead: "attribute vec2 aR;", vertex: "vR = aR;",
      head: "uniform float uWet, uSnow, uSnowLine; uniform vec3 uG3, uR2; float gWet;",
      color: `{ float l = abs(vR.x), w = max(fwidth(vR.x), 0.004);
        vec4 a = texture2D(uNoise, vWP.xz / 1.35), b = texture2D(uNoise, vWP.xz / 19.0), c = texture2D(uNoise, vWP.xz / 0.37);
        float far = smoothstep(20.0, 120.0, distance(vWP, cameraPosition));
        vec3 t = vec3(0.118, 0.115, 0.110) * (0.74 + 0.34 * b.r + 0.34 * mix(a.g * 0.6 + c.r * 0.4, 0.5, far));
        float track = exp(-pow((abs(l - 1.9) - 0.78) * 3.4, 2.0)); t *= 1.0 - 0.20 * track;
        t = mix(t, t * 0.58, smoothstep(0.70, 0.73, b.g) * 0.6);
        float wear = 0.55 + 0.45 * smoothstep(0.22, 0.5, a.b * 0.6 + b.b * 0.4);
        float edge = 1.0 - smoothstep(0.055, 0.055 + w, abs(l - 3.42));
        float dash = smoothstep(0.0, 0.05, 0.5 - abs(mod(vR.y, 12.0) / 4.0 - 0.5)) * (1.0 - smoothstep(0.06, 0.06 + w, l));
        t = mix(t, vec3(0.74, 0.73, 0.69), max(edge, dash) * wear * 0.92);
        float gravel = smoothstep(${HALF.toFixed(2)} - 0.12, ${HALF.toFixed(2)} + 0.10, l + (a.r - 0.5) * 0.35);
        t = mix(t, mix(uR2, uG3, 0.35) * (0.45 + 0.75 * a.g), gravel);
        float snow = max(uSnow, smoothstep(uSnowLine, uSnowLine + 90.0, vWP.y));
        float cover = snow * smoothstep(0.30, 0.62, b.r * 0.55 + a.r * 0.45 + smoothstep(2.6, 4.2, l) * 0.6 - track * 0.42 + (1.0 - smoothstep(0.0, 0.8, l)) * 0.22);
        t = mix(t, vec3(0.78, 0.82, 0.89) * (0.86 + 0.2 * a.g), cover);
        gWet = uWet * (0.55 + 0.45 * smoothstep(0.35, 0.65, b.a)) * (1.0 - gravel * 0.7);
        diffuseColor.rgb = t * (1.0 - 0.42 * gWet); }`,
      rough: "roughnessFactor = mix(roughnessFactor, 0.13, gWet);",
    });
    this.steel = patch(new THREE.MeshStandardMaterial({ color: 0x9da3a8, roughness: 0.42, metalness: 0.75, side: THREE.DoubleSide }), { key: "std" });
    this.stone = patch(new THREE.MeshLambertMaterial({ color: 0x8d877c }), { key: "stone", vars: "varying vec2 vR;", vertexHead: "attribute vec2 aR;", vertex: "vR = aR;", head: "uniform float uSnow;",
      color: `{ vec2 q = vec2(vR.y * 2.6, vR.x * 5.6); float row = floor(q.y); q.x += row * 0.47 + sin(row * 7.3 + floor(q.x)) * 0.2; vec2 f = abs(fract(q) - 0.5);
        float gap = smoothstep(0.38, 0.5, max(f.x * 0.98, f.y)); float r = fract(sin(dot(floor(q), vec2(12.98, 78.23))) * 43758.5);
        vec4 t = texture2D(uNoise, vR.yx * vec2(0.4, 0.8)); diffuseColor.rgb *= (0.62 + 0.55 * r) * (0.75 + 0.5 * t.r) * (1.0 - 0.62 * gap);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.85, 0.92), uSnow * smoothstep(0.92, 1.02, vR.x) * 0.95); }` });
    this.wood = patch(new THREE.MeshLambertMaterial({ color: 0x6d5a45 }), { key: "plain" });
    this.white = patch(new THREE.MeshLambertMaterial({ color: 0xe6e4dc }), { key: "plain" });
    this.lamp = patch(new THREE.MeshBasicMaterial({ color: 0xffffff }), { key: "basic" });
    this.sign = patch(new THREE.MeshLambertMaterial({ map: chevron() }), { key: "sign" });
    this.wire = patch(new THREE.LineBasicMaterial({ color: 0x1b1d20 }), { key: "line" });
    const p = new THREE.CylinderGeometry(0.1, 0.15, 8.4, 7); p.translate(0, 3.6, 0); this.gPole = p;
    void dry;
  }

  setNight(n: number) { this.lamp.color.setRGB(0.55 + n * 2.4, 0.16 + n * 0.75, 0.10 + n * 0.3); }

  private make(c: number): Piece {
    const w = this.world, i0 = c * LEN; w.ensure(i0 + LEN + POLE + 80);
    const group = new THREE.Group(), own: THREE.BufferGeometry[] = [], inst: THREE.InstancedMesh[] = [];
    const ox = w.x[i0], oy = w.y[i0], oz = w.z[i0]; group.position.set(ox, oy, oz);
    const mesh = (g: THREE.BufferGeometry, m: THREE.Material, cast: boolean) => { own.push(g); const o = new THREE.Mesh(g, m); o.castShadow = cast; o.receiveShadow = true; group.add(o); };
    const at = (i: number, lat: number) => [w.x[i] + Math.cos(w.th[i]) * lat, w.z[i] + Math.sin(w.th[i]) * lat];

    // Surface.
    const K = LATS.length, P: number[] = [], M: number[] = [], R: number[] = [], I: number[] = [];
    for (let j = 0; j <= LEN; j++) {
      const i = i0 + j, grade = (w.y[i + 1] - w.y[Math.max(0, i - 1)]) / (2 * STEP), n = new THREE.Vector3(w.bank[i] * Math.cos(w.th[i]) - grade * Math.sin(w.th[i]), 1, w.bank[i] * Math.sin(w.th[i]) + grade * Math.cos(w.th[i])).normalize();
      for (let l = 0; l < K; l++) {
        const [x, z] = at(i, LATS[l]); P.push(x - ox, w.y[i] - w.bank[i] * LATS[l] + DROP[l] - oy, z - oz); M.push(n.x, n.y, n.z); R.push(LATS[l], j * STEP);
        if (j < LEN && l < K - 1) { const a = j * K + l; I.push(a, a + 1, a + K, a + 1, a + K + 1, a + K); }
      }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(M, 3)); g.setAttribute("aR", new THREE.Float32BufferAttribute(R, 2)); g.setIndex(I);
    mesh(g, this.road, false);

    // A long shape that follows the road: `shape` is a list of (sideways, height) points.
    const strip = (side: number, lat: number, on: (i: number) => number, shape: [number, number][], onLand: boolean, m: THREE.Material) => {
      const p: number[] = [], r: number[] = [], ix: number[] = [], S = shape.length; let prev = -1;
      for (let j = 0; j <= LEN; j++) {
        const i = i0 + j, k = on(i); if (k <= 0) { prev = -1; continue; }
        const [cx, cz] = at(i, side * lat), y = onLand ? w.ground(cx, cz, i) : w.y[i] - w.bank[i] * side * lat, b = p.length / 3;
        for (const [dx, dy] of shape) { const [x, z] = at(i, side * (lat + dx)); p.push(x - ox, y + dy * (dy > 0 ? k : 1) - oy, z - oz); r.push(dy, i * STEP % 1000 + dx); }
        if (prev >= 0) for (let s = 0; s < S - 1; s++) { const a = prev + s, d = b + s; if (side > 0) ix.push(a, d, a + 1, a + 1, d, d + 1); else ix.push(a, a + 1, d, a + 1, d + 1, d); }
        prev = b;
      }
      if (!ix.length) return;
      const q = new THREE.BufferGeometry(); q.setAttribute("position", new THREE.Float32BufferAttribute(p, 3)); q.setAttribute("aR", new THREE.Float32BufferAttribute(r, 2)); q.setIndex(ix);
      const flat = q.toNonIndexed(); q.dispose(); flat.computeVertexNormals(); mesh(flat, m, true);
    };
    const spots = new Map<THREE.BufferGeometry, { m: THREE.Material; v: number[] }>();
    const stand = (gm: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, turn: number) => { let s = spots.get(gm); if (!s) spots.set(gm, s = { m, v: [] }); s.v.push(x - ox, y - oy, z - oz, turn); };

    for (const side of [-1, 1]) {
      const bit = side < 0 ? 1 : 2;
      // Guard rail where the land falls away.
      const deep = (i: number) => { i = Math.max(0, Math.round(i / 6) * 6); const [x, z] = at(i, side * 17); w.nearest(x, z, Math.max(0, i - 40), Math.min(w.count - 1, i + 40)); const h = w.shaped(w.base(x, z), 0, 0); return w.y[i] - h > 2.3 || (w.place !== "desert" && h < 1.5); };
      const rail = new Map<number, boolean>(), has = (i: number) => { const k = Math.round(i / 6); let v = rail.get(k); if (v === undefined) rail.set(k, v = deep(k * 6) || deep(k * 6 - 6) || deep(k * 6 + 6)); return v; };
      for (let i = i0; i < i0 + LEN; i++) if (has(i)) w.rail[i] |= bit;
      strip(side, 4.85, i => (has(i) ? 1 : 0), [[0.03, 0.42], [-0.05, 0.47], [0.02, 0.54], [0.02, 0.59], [-0.05, 0.66], [0.03, 0.73]], false, this.steel);
      // Stone walls (hills) or wooden fences, in long stretches with gaps.
      const line = (i: number) => (has(i) ? 0 : clamp((this.noise.n(i / 210 + side * 40, 7.7) - 0.02) * 9, 0, 1));
      const walls = w.place === "hills" ? (i: number) => (this.noise.n(i / 700, side * 9 + 3.3) > -0.12 ? line(i) : 0) : () => 0;
      strip(side, 7.3, walls, [[-0.30, -0.5], [-0.20, 0.92], [-0.13, 1.02], [0.13, 1.02], [0.20, 0.92], [0.30, -0.5]], true, this.stone);
      const fence = (i: number) => (w.place !== "coast" && !walls(i) && line(i) > 0.5 ? 1 : 0);
      if (w.place !== "coast") for (const h of [0.42, 0.88]) strip(side, 7.5, fence, [[0.03, h - 0.05], [-0.03, h - 0.05], [-0.03, h + 0.05], [0.03, h + 0.05], [0.03, h - 0.05]], true, this.wood);

      for (let i = i0; i < i0 + LEN; i++) {
        const turn = -w.th[i];
        if (has(i) && i % 2 === 0) { const [x, z] = at(i, side * 4.95); stand(this.gRail, this.steel, x, w.y[i] - w.bank[i] * side * 4.9, z, turn); }
        if (fence(i) && i % 2 === 0) { const [x, z] = at(i, side * 7.55); stand(this.gFence, this.wood, x, w.ground(x, z, i), z, turn); }
        if (i % 24 === 0 && !has(i)) { const [x, z] = at(i, side * 4.7), y = w.y[i] - w.bank[i] * side * 4.7 - 0.08; stand(this.gPost, this.white, x, y, z, turn); stand(this.gRef, this.lamp, x, y, z, turn); }
        // Arrow boards on the outside of sharp bends.
        if (i % 7 === 0 && Math.abs(w.k[i]) > 1 / 62 && Math.sign(w.k[i]) === -side) { const [x, z] = at(i, side * 6.6); stand(this.gSign, this.sign, x, w.ground(x, z, i), z, turn + (side > 0 ? Math.PI : 0) + side * 0.5); stand(this.gRail, this.wood, x, w.ground(x, z, i) + 0.2, z, turn); }
      }
    }

    // Power poles and their wires, in long runs on one side.
    if (w.place !== "coast") {
      const runs = (i: number) => !w.stops.some(s => Math.abs(s.i - i) < 75) && this.noise.n(i / 1500 + 80, 2.2) > -0.05, side = this.noise.n(Math.floor(i0 / 1400) * 1.37, 4.4) > 0 ? 1 : -1;
      const foot = (i: number) => { const [x, z] = at(i, side * 13.5); return [x, w.ground(x, z, i), z]; };
      const L: number[] = [];
      for (let i = i0; i < i0 + LEN; i += POLE) if (runs(i)) {
        const [x, y, z] = foot(i); stand(this.gPole, this.wood, x, y, z, 0); stand(this.gArm, this.wood, x, y, z, -w.th[i]);
        if (!runs(i + POLE) || Math.floor((i + POLE) / 1400) !== Math.floor(i0 / 1400)) continue;
        const [x2, y2, z2] = foot(i + POLE);
        for (const o of [-0.85, 0, 0.85]) {
          const a = [x + Math.cos(w.th[i]) * o, y + 7.45, z + Math.sin(w.th[i]) * o], b = [x2 + Math.cos(w.th[i + POLE]) * o, y2 + 7.45, z2 + Math.sin(w.th[i + POLE]) * o];
          for (let s = 0; s < 10; s++) for (const t of [s / 10, (s + 1) / 10]) L.push(a[0] + (b[0] - a[0]) * t - ox, a[1] + (b[1] - a[1]) * t - 4 * 0.95 * t * (1 - t) - oy, a[2] + (b[2] - a[2]) * t - oz);
        }
      }
      if (L.length) { const lg = new THREE.BufferGeometry(); lg.setAttribute("position", new THREE.Float32BufferAttribute(L, 3)); own.push(lg); group.add(new THREE.LineSegments(lg, this.wire)); }
    }
    const o = new THREE.Object3D();
    for (const [gm, s] of spots) {
      const im = new THREE.InstancedMesh(gm, s.m, s.v.length / 4);
      for (let i = 0; i < im.count; i++) { o.position.set(s.v[i * 4], s.v[i * 4 + 1], s.v[i * 4 + 2]); o.rotation.y = s.v[i * 4 + 3]; o.updateMatrix(); im.setMatrixAt(i, o.matrix); }
      im.castShadow = true; im.receiveShadow = true; inst.push(im); group.add(im);
    }
    void cellRand;
    group.updateMatrixWorld(true); group.traverse(x => { x.matrixAutoUpdate = false; });
    return { group, own, inst };
  }

  update(idx: number, ahead: number, limit = 1) {
    const here = Math.floor(idx / LEN), a = Math.max(0, here - 4), b = here + Math.ceil(ahead / (LEN * STEP));
    for (const [c, p] of this.pieces) if (c < a || c > b) { this.drop(p); this.pieces.delete(c); }
    const order = [here, here + 1, here - 1]; for (let c = a; c <= b; c++) order.push(c);
    for (const c of order) if (c >= a && !this.pieces.has(c)) { const p = this.make(c); this.pieces.set(c, p); this.group.add(p.group); if (--limit <= 0) return; }
  }
  private drop(p: Piece) { p.group.removeFromParent(); for (const g of p.own) g.dispose(); for (const i of p.inst) i.dispose(); }
  dispose() { for (const p of this.pieces.values()) this.drop(p); this.pieces.clear(); this.group.removeFromParent(); }
}
