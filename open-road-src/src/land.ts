import * as THREE from "three";
import type { Flora, Species } from "./flora";
import { cellRand, clamp, rng } from "./noise";
import { GROUND_GLSL, patch } from "./shared";
import { HALF, World } from "./world";

/* The landscape. It is cut into square tiles; near the camera and along the
   road they are small and detailed, far away large and coarse. All tiles have
   the same number of points. The road is known kilometres ahead, so tiles are
   made a few at a time, before you get there. */

const N = 32, W = N + 1, G = W + 2;      // cells a side, points a side, points with a border
const MIN = 64, ROOT = 2048;
const VERTS = W * W + W * 4;

export interface Detail { view: number; near: number; grass: number; grassFar: number; nearTrees: number }

interface Tile { mesh: THREE.Mesh; h: Float32Array; d: Float32Array | null; plants: THREE.InstancedMesh[]; grass: THREE.Mesh | null; stage: number; order: number }
class Node {
  tile: Tile | null = null; kids: Node[] | null = null;
  road: boolean; wide: boolean; lo = 0; hi = -1; dist = 0;
  constructor(readonly x: number, readonly z: number, readonly size: number, w: World) {
    const m = World.REACH + 6;
    this.lo = Math.max(0, w.indexAtZ(z + size + m) - 1); this.hi = w.indexAtZ(z - m);
    let road = false, wide = false;
    for (let i = this.lo; i <= this.hi; i += 3) {
      const rx = w.x[i], rz = w.z[i];
      if (rx > x - m && rx < x + size + m) {
        wide = true;
        if (rx > x - 14 && rx < x + size + 14 && rz > z - 14 && rz < z + size + 14) { road = true; break; }
      }
    }
    this.road = road; this.wide = wide;
  }
}

const base = new Float64Array(G * G), hs = new Float64Array(G * G), ds = new Float32Array(G * G);

export class Land {
  readonly group = new THREE.Group();
  readonly mat: THREE.Material; private grassMat: THREE.Material;
  private roots = new Map<string, Node>();
  private index: THREE.BufferAttribute[];
  private pool: THREE.BufferGeometry[] = [];
  private grassPool: THREE.InstancedBufferGeometry[] = [];
  private jobs: Node[] = [];
  private tick = 0;
  pending = 0;

  constructor(private world: World, private flora: Flora, private q: Detail) {
    // Skirts: a small wall round each tile hides the gaps between detail levels.
    const ix: number[] = [], at = (i: number, j: number) => j * W + i;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const a = at(i, j), b = at(i + 1, j), c = at(i, j + 1), d = at(i + 1, j + 1);
      if ((i + j) & 1) ix.push(a, c, b, b, c, d); else ix.push(a, c, d, a, d, b);
    }
    const edge = (e: number, i: number) => [at(i, 0), at(i, N), at(0, i), at(N, i)][e];
    for (let e = 0; e < 4; e++) for (let i = 0; i < N; i++) {
      const a = edge(e, i), b = edge(e, i + 1), c = W * W + e * W + i, d = c + 1;
      if (e === 0 || e === 3) ix.push(a, b, c, b, d, c); else ix.push(a, c, b, b, c, d);
    }
    this.index = [new THREE.BufferAttribute(new Uint16Array(ix), 1)];
    this.mat = patch(new THREE.MeshLambertMaterial(), {
      key: "land", vars: "varying float vWood; varying vec3 vUpN;",
      vertexHead: "attribute float aWood;", vertex: "vWood = aWood; vUpN = normal;", head: GROUND_GLSL,
      color: `{ vec2 p = vWP.xz; float far = distance(vWP, cameraPosition);
        vec4 A = texture2D(uNoise, p / 211.0), B = texture2D(uNoise, p / 27.0), C = texture2D(uNoise, p / 3.7);
        C = mix(C, texture2D(uNoise, p / 61.0 + 0.3), smoothstep(60.0, 500.0, far) * 0.8);
        diffuseColor.rgb = groundColor(vWP, normalize(vUpN), vWood, A, B, C); }`,
    });
    this.grassMat = patch(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), {
      key: "grass", vars: "varying vec3 vG; varying float vTip;", leafy: true,
      vertexHead: `attribute vec4 aAt; attribute float aSpin, aTip; uniform sampler2D uNoise; uniform float uTime, uGrassFar, uGrassTall; ${GROUND_GLSL}`,
      vertex: `{ vec3 at = (modelMatrix * vec4(aAt.xyz, 1.0)).xyz; vec2 p = at.xz;
        vec4 A = textureLod(uNoise, p / 211.0, 0.0), B = textureLod(uNoise, p / 27.0, 0.0), C = textureLod(uNoise, p / 3.7, 1.0);
        vG = groundColor(at, vec3(0.0, 1.0, 0.0), 0.0, A, B, C);
        float dist = distance(at, cameraPosition), s = aAt.w * uGrassTall * (1.0 - smoothstep(uGrassFar * 0.55, uGrassFar, dist)) * (0.65 + 0.8 * B.b);
        float cs = cos(aSpin), sn = sin(aSpin); vec3 q = position; q.xz *= 1.0 + dist * 0.035;
        q = vec3(q.x * cs - q.z * sn, q.y, q.x * sn + q.z * cs) * s;
        float gust = textureLod(uNoise, p / 90.0 + uTime * vec2(0.055, 0.03), 0.0).r;
        q.xz += vec2(0.9, 0.5) * aTip * s * (gust - 0.35) * 0.55 + aTip * s * 0.05 * sin(uTime * 4.0 + p.x * 1.7 + p.y);
        vTip = aTip; transformed = q + aAt.xyz; }`,
      color: "diffuseColor.rgb = vG * mix(0.60, 1.30, vTip);",
    });
  }

  setDetail(q: Detail) { this.q = q; }

  private blank() {
    const g = this.pool.pop();
    if (g) return g;
    const n = new THREE.BufferGeometry();
    n.setAttribute("position", new THREE.BufferAttribute(new Float32Array(VERTS * 3), 3));
    n.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(VERTS * 3), 3));
    n.setAttribute("aWood", new THREE.BufferAttribute(new Float32Array(VERTS), 1));
    n.setIndex(this.index[0]); n.boundingSphere = new THREE.Sphere();
    return n;
  }

  private build(n: Node) {
    const w = this.world, c = n.size / N, forest = n.size <= 2048;
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
      const o = j * G + i, x = n.x + (i - 1) * c, z = n.z + (j - 1) * c;
      const b = base[o] = w.base(x, z);
      if (n.wide) { w.nearest(x, z, n.lo, n.hi); ds[o] = w.d; hs[o] = w.shaped(b, HALF + 0.35 + (c - 2) * 0.55, 0.015 + (c - 2) * 0.17); }
      else hs[o] = b;
    }
    const g = this.blank(), P = g.attributes.position.array as Float32Array, M = g.attributes.normal.array as Float32Array, D = g.attributes.aWood.array as Float32Array;
    const h = new Float32Array(W * W), d = n.wide ? new Float32Array(W * W) : null;
    let lo = 1e9, hi = -1e9;
    for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
      const o = (j + 1) * G + i + 1, k = j * W + i, y = hs[o];
      P[k * 3] = i * c; P[k * 3 + 1] = y; P[k * 3 + 2] = j * c;
      let nx = hs[o - 1] - hs[o + 1], nz = hs[o - G] - hs[o + G];
      if (d) { d[k] = ds[o]; if (ds[o] < HALF + 2.6 + c) { nx *= 0.15; nz *= 0.15; } } // no false shading from the hidden step under the road
      const ny = 2 * c, l = 1 / Math.hypot(nx, ny, nz);
      M[k * 3] = nx * l; M[k * 3 + 1] = ny * l; M[k * 3 + 2] = nz * l;
      D[k] = forest && y > 1 && (!d || d[k] > 10) ? w.forest(n.x + i * c, n.z + j * c) : 0;
      h[k] = y; if (y < lo) lo = y; if (y > hi) hi = y;
    }
    const drop = c * 1.6 + 0.4;
    for (let e = 0; e < 4; e++) for (let i = 0; i < W; i++) {
      const k = e === 0 ? i : e === 1 ? N * W + i : e === 2 ? i * W : i * W + N, o = W * W + e * W + i;
      for (let a = 0; a < 3; a++) { P[o * 3 + a] = P[k * 3 + a]; M[o * 3 + a] = M[k * 3 + a]; }
      P[o * 3 + 1] -= drop; D[o] = D[k];
    }
    for (const a of ["position", "normal", "aWood"]) g.attributes[a].needsUpdate = true;
    g.boundingSphere!.center.set(n.size / 2, (lo + hi) / 2, n.size / 2);
    g.boundingSphere!.radius = Math.hypot(n.size * 0.71, (hi - lo) / 2 + drop) + 6;
    const mesh = new THREE.Mesh(g, this.mat);
    mesh.position.set(n.x, 0, n.z); mesh.receiveShadow = n.size <= 256; mesh.visible = false;
    mesh.updateMatrixWorld(); mesh.matrixAutoUpdate = false;
    this.group.add(mesh);
    n.tile = { mesh, h, d, plants: [], grass: null, stage: 1, order: 0 };
  }

  private read(a: Float32Array, u: number, v: number) {
    const i = Math.min(N - 1, u | 0), j = Math.min(N - 1, v | 0), fu = u - i, fv = v - j, k = j * W + i;
    return (a[k] * (1 - fu) + a[k + 1] * fu) * (1 - fv) + (a[k + W] * (1 - fu) + a[k + W + 1] * fu) * fv;
  }

  /* Trees, bushes and rocks. The same spot always gets the same tree, at every detail level. */
  private plant(n: Node) {
    const t = n.tile!; t.stage = 2;
    if (n.size > 512) return;
    const w = this.world, f = this.flora, cell = 8, cs = n.size / N, m = n.size / cell, ox = Math.round(n.x / cell), oz = Math.round(n.z / cell);
    const keep = n.size <= 128 ? 1 : n.size === 256 ? 0.7 : 0.34, grow = n.size === 512 ? 1.3 : 1;
    const lists = new Map<Species, number[]>();
    const put = (s: Species, x: number, y: number, z: number, k: number, a: number) => { let l = lists.get(s); if (!l) lists.set(s, l = []); l.push(x, y, z, k, a); };
    for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
      const ix = ox + i, iz = oz + j, r = cellRand(ix, iz, 1);
      if (cellRand(ix, iz, 2) > keep) continue;
      const lx = (i + cellRand(ix, iz, 3)) * cell, lz = (j + cellRand(ix, iz, 4)) * cell, u = lx / cs, v = lz / cs;
      const y = this.read(t.h, u, v);
      if (y < 1.6 || y > 235) continue;
      const d = t.d ? this.read(t.d, u, v) : 99;
      if (d < 8.2) continue;
      if (d < 44 && n.wide) { w.nearest(n.x + lx, n.z + lz, n.lo, n.hi); if (w.clear(w.idx, w.lat)) continue; }
      const wood = w.forest(n.x + lx, n.z + lz), a = cellRand(ix, iz, 5) * 6.283, k = 0.72 + cellRand(ix, iz, 6) * 0.65;
      const slope = Math.abs(this.read(t.h, Math.min(N, u + 1), v) - y) + Math.abs(this.read(t.h, u, Math.min(N, v + 1)) - y);
      const steep = slope / cs, kind = cellRand(ix, iz, 7);
      if (w.place === "desert") {
        if (steep > 0.6) { continue; }
        if (r < 0.030 + wood * 0.1) put(f.cactus, lx, y, lz, k * 1.1, a);
        else if (r < 0.20 + wood && n.size <= 256) put(f.bush, lx, y, lz, k * 0.75, a);
        else if (r > 0.965 && n.size <= 256) put(f.rock, lx, y, lz, k * (0.7 + 2.2 * kind ** 3), a);
        continue;
      }
      const thin = clamp(1.25 - steep, 0, 1) * (y > 150 ? clamp((235 - y) / 85, 0, 1) : 1);
      if (r < (wood * 0.86 + 0.018) * thin) {
        if (d < 10.5) continue;
        const pines = clamp((y - 45) / 90 + (cellRand(ix >> 4, iz >> 4, 8) - 0.55) * 1.3, 0, 1);
        if (w.place === "coast") put(kind < 0.36 ? f.cypress : f.oak, lx, y, lz, k * grow * (kind < 0.36 ? 1 : 0.72), a);
        else put(kind < pines ? f.pine : kind > 0.7 ? f.birch : f.oak, lx, y, lz, k * grow * 1.08, a);
      } else if (n.size <= 256 && r < wood * 0.9 + 0.075) put(f.bush, lx, y - 0.1, lz, k * 1.15, a);
      else if (n.size <= 128 && r > 0.985 - Math.min(0.1, steep * 0.12)) put(f.rock, lx, y, lz, k * (0.5 + 1.9 * kind ** 3), a);
    }
    const o = new THREE.Object3D(), near = n.size <= this.q.nearTrees;
    for (const [s, l] of lists) {
      const count = l.length / 5, plainShape = s === f.rock, flat = s === f.cactus;
      const im = new THREE.InstancedMesh(near ? s.near : s.far, plainShape ? f.rockMat : near && !flat ? f.card : f.solid, count);
      for (let i = 0; i < count; i++) {
        const b = i * 5; o.position.set(l[b], l[b + 1], l[b + 2]); o.rotation.set(0, l[b + 4], 0);
        o.scale.set(l[b + 3], l[b + 3] * (0.9 + ((l[b + 4] * 10) % 1) * 0.25), l[b + 3]); o.updateMatrix(); im.setMatrixAt(i, o.matrix);
      }
      im.position.copy(t.mesh.position); im.updateMatrixWorld(); im.matrixAutoUpdate = false;
      const bs = t.mesh.geometry.boundingSphere!; im.boundingSphere = new THREE.Sphere(bs.center.clone(), bs.radius + 12);
      im.castShadow = near; im.receiveShadow = near; im.visible = false;
      if (near && !plainShape && !flat) im.customDepthMaterial = f.depth;
      this.group.add(im); t.plants.push(im);
    }
  }

  private sow(n: Node) {
    const t = n.tile!; t.stage = 3;
    const max = Math.round(this.q.grass * (this.world.place === "desert" ? 0.10 : 1));
    if (!max) return;
    let g = this.grassPool.pop();
    if (!g || g.attributes.aSpin.count !== max) {
      g?.dispose(); g = new THREE.InstancedBufferGeometry();
      for (const a of ["position", "normal", "aTip"]) g.setAttribute(a, this.flora.blades.attributes[a]);
      g.setAttribute("aAt", new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4));
      g.setAttribute("aSpin", new THREE.InstancedBufferAttribute(new Float32Array(max), 1));
      g.boundingSphere = new THREE.Sphere();
    }
    const at = g.attributes.aAt.array as Float32Array, sp = g.attributes.aSpin.array as Float32Array, r = rng((n.x * 73 + n.z * 19) | 0);
    let c = 0;
    for (let i = 0; i < max; i++) {
      const u = r() * N, v = r() * N, spin = r() * 6.283, tall = 0.7 + r() * 0.7;
      const d = t.d ? this.read(t.d, u, v) : 99;
      if (d < 4.75 + tall * 0.3) continue;
      const y = this.read(t.h, u, v);
      if (y < 2.4) continue;
      const k = Math.min(N - 1, v | 0) * W + Math.min(N - 1, u | 0);
      if ((t.mesh.geometry.attributes.normal.array as Float32Array)[k * 3 + 1] < 0.82) continue;
      at[c * 4] = u * 2; at[c * 4 + 1] = y - 0.03; at[c * 4 + 2] = v * 2; at[c * 4 + 3] = tall * (d < 7 ? 0.55 : 1); sp[c++] = spin;
    }
    g.instanceCount = c; g.attributes.aAt.needsUpdate = true; g.attributes.aSpin.needsUpdate = true;
    g.boundingSphere!.copy(t.mesh.geometry.boundingSphere!);
    const mesh = new THREE.Mesh(g, this.grassMat);
    mesh.position.copy(t.mesh.position); mesh.updateMatrixWorld(); mesh.matrixAutoUpdate = false; mesh.receiveShadow = true; mesh.visible = false;
    t.grass = mesh; this.group.add(mesh);
  }

  private free(n: Node, all = true) {
    if (all && n.kids) { for (const k of n.kids) this.free(k); n.kids = null; }
    const t = n.tile; if (!t) return;
    this.group.remove(t.mesh); this.pool.push(t.mesh.geometry);
    for (const p of t.plants) { this.group.remove(p); p.dispose(); }
    this.freeGrass(t); n.tile = null;
  }
  private freeGrass(t: Tile) {
    if (t.grass) { this.group.remove(t.grass); this.grassPool.push(t.grass.geometry as THREE.InstancedBufferGeometry); t.grass = null; }
    if (t.stage === 3) t.stage = 2;
  }

  private show(n: Node, on: boolean) {
    const t = n.tile; if (!t) return;
    t.mesh.visible = on; for (const p of t.plants) p.visible = on;
    if (t.grass) t.grass.visible = on && n.dist < this.q.grassFar;
  }
  private hideAll(n: Node) { this.show(n, false); if (n.kids) for (const k of n.kids) this.hideAll(k); }

  /* Decide the level for this part of the land. Returns true if it can be drawn in full. */
  private visit(n: Node, cx: number, cz: number): boolean {
    const dx = Math.max(n.x - cx, 0, cx - n.x - n.size), dz = Math.max(n.z - cz, 0, cz - n.z - n.size);
    n.dist = Math.hypot(dx, dz);
    const half = n.size / 2;
    // A little extra room before joining tiles again, so they do not flicker at the border.
    const hold = n.kids ? 1.12 : 1, near = n.dist < n.size * this.q.near * hold;
    const road = n.road && n.dist < (n.size === 128 ? 240 : n.size === 256 ? 640 : n.size === 512 ? 1500 : 3200) * hold;
    if (n.size > MIN && (near || road)) {
      if (!n.kids) n.kids = [0, 1, 2, 3].map(i => new Node(n.x + (i & 1) * half, n.z + (i >> 1) * half, half, this.world));
      let ok = true; for (const k of n.kids) ok = this.visit(k, cx, cz) && ok;
      if (ok) { this.show(n, false); if (n.tile && n.size < 512) this.free(n, false); return true; }
      if (n.tile) { for (const k of n.kids) this.hideAll(k); this.show(n, true); return true; }
      return false;
    }
    if (!n.tile || n.tile.stage < 2) this.jobs.push(n);
    else if (n.size === MIN && n.dist < this.q.grassFar + 40 && n.tile.stage < 3) this.jobs.push(n);
    else if (n.tile.stage === 3 && n.dist > this.q.grassFar + 90) this.freeGrass(n.tile);
    if (!n.tile || n.tile.stage < 2) {
      // Not ready: keep drawing the finer tiles, if they are still there.
      return false;
    }
    if (n.kids) { for (const k of n.kids) this.free(k); n.kids = null; }
    this.show(n, true);
    return true;
  }

  /* Refresh the tiles; spend at most `ms` on making new ones. */
  update(cx: number, cz: number, ms: number) {
    this.tick++;
    const v = this.q.view, a = Math.floor((cx - v) / ROOT), b = Math.floor((cx + v) / ROOT), c = Math.floor((cz - v) / ROOT), d = Math.floor((cz + v) / ROOT);
    while (this.world.z[this.world.count - 1] > c * ROOT - 200) this.world.ensure(this.world.count + 200);
    const live = new Set<string>(); this.jobs.length = 0;
    for (let j = c; j <= d; j++) for (let i = a; i <= b; i++) {
      const key = i + "," + j; live.add(key);
      let n = this.roots.get(key); if (!n) this.roots.set(key, n = new Node(i * ROOT, j * ROOT, ROOT, this.world));
      this.visit(n, cx, cz);
    }
    for (const [key, n] of this.roots) if (!live.has(key)) { this.free(n); this.roots.delete(key); }
    this.pending = this.jobs.length;
    this.jobs.sort((p, q) => p.dist / p.size - q.dist / q.size || p.dist - q.dist);
    const end = performance.now() + ms;
    for (const n of this.jobs) {
      if (!n.tile) this.build(n);
      else if (n.tile.stage === 1) this.plant(n);
      else this.sow(n);
      if (performance.now() > end) break;
    }
  }

  dispose() {
    for (const n of this.roots.values()) this.free(n);
    this.roots.clear(); for (const g of [...this.pool, ...this.grassPool]) g.dispose();
    this.group.removeFromParent();
  }
}
