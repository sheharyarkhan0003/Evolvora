import * as THREE from "three";
import { patch } from "./shared";
import { items, type Item } from "./tour";
import type { Stop, World } from "./world";

/* Draws the stops: billboards, gates over the road, and the Evolvora building. */
const HEAD = '"Space Grotesk", "Segoe UI", sans-serif', BODY = 'Inter, "Segoe UI", sans-serif';
const pics = new Map<string, Promise<HTMLImageElement | null>>();
const pic = (src: string) => { let p = pics.get(src); if (!p) pics.set(src, p = new Promise(r => { const i = new Image(); i.onload = () => { i.decode().then(() => r(i), () => r(i)); }; i.onerror = () => r(null); i.src = src; })); return p; };
const LOGO = ["M48 10 L16 60 L48 110 L70 110 L44 63 L44 57 L70 10 Z", "M50 10 H112 L92 42 H30 Z", "M54 46 H104 L84 78 H34 Z", "M50 78 H112 L92 110 H30 Z"];
function logo(g: CanvasRenderingContext2D, x: number, y: number, s: number, flat?: string) {
  g.save(); g.translate(x, y); g.scale(s / 120, s / 120);
  if (flat) g.fillStyle = flat; else { const q = g.createLinearGradient(12, 0, 108, 120); q.addColorStop(0, "#5cc0f5"); q.addColorStop(0.45, "#3b82f6"); q.addColorStop(1, "#2f4fd8"); g.fillStyle = q; }
  for (const p of LOGO) g.fill(new Path2D(p)); g.restore();
}
function lines(g: CanvasRenderingContext2D, text: string, width: number) {
  const out: string[] = []; for (const para of text.split("\n")) { let l = ""; for (const w of para.split(" ")) { const t = l ? l + " " + w : w; if (l && g.measureText(t).width > width) { out.push(l); l = w; } else l = t; } out.push(l); } return out;
}
/* The biggest size that fits the box. */
function block(g: CanvasRenderingContext2D, text: string, x: number, y: number, w: number, max: number, min: number, rows: number, weight: number, face: string, gap = 1.12) {
  let s = max, l: string[]; for (;;) { g.font = `${weight} ${s}px ${face}`; l = lines(g, text, w); if ((l.length <= rows && l.every(a => g.measureText(a).width <= w)) || s <= min) break; s -= 4; }
  for (const a of l.slice(0, rows)) { y += s * gap; g.fillText(a, x, y); } return y;
}

const W = 1536, H = 768;
function paint(g: CanvasRenderingContext2D, it: Item, img: HTMLImageElement | null, logos: (HTMLImageElement | null)[]) {
  g.fillStyle = "#fbfaf6"; g.fillRect(0, 0, W, H);
  let x = 70, w = W - 140;
  if (img) {
    // Screenshot on the accent colour, words beside it.
    const pw = 820; g.fillStyle = it.accent; g.fillRect(0, 0, pw, H);
    const k = Math.min((pw - 72) / img.width, (H - 72) / img.height), iw = img.width * k, ih = img.height * k; g.save(); g.shadowColor = "rgba(0,0,0,.35)"; g.shadowBlur = 28; g.shadowOffsetY = 10; g.drawImage(img, (pw - iw) / 2, (H - ih) / 2, iw, ih); g.restore();
    x = pw + 46; w = W - x - 46;
  } else { g.fillStyle = it.accent; g.fillRect(0, 0, 26, H); }
  // Draw the words; if they reach the footer, start again a little smaller.
  const words = (k: number) => {
    g.fillStyle = it.accent; let y = block(g, it.kicker, x, 50, w, 56 * k, 30, 2, 700, BODY);
    g.fillStyle = "#10182b"; y = block(g, it.title, x, y + 14, w, (it.logos ? 120 : img ? 124 : 190) * k, 50, it.logos ? 1 : 2, 700, HEAD, 1.04);
    if (it.text) { g.fillStyle = "#33405c"; y = block(g, it.text, x, y + 26 * k, w, (img ? 58 : 80) * k, 34, img ? 5 : 3, 600, BODY, 1.24); }
    if (it.bullets) { y += 26 * k; for (const b of it.bullets) { const f = (img ? 48 : 88) * k; g.fillStyle = it.accent; g.fillRect(x, y + f * 0.62, 16, 16); g.fillStyle = "#1d2740"; y = block(g, b, x + 38, y, w - 38, f, 28, 3, 600, BODY, 1.16) + 18 * k; } }
    return y;
  };
  for (let k = 1; k > 0.55; k -= 0.07) { g.fillStyle = "#fbfaf6"; g.fillRect(x - 20, 0, W - x + 20, H); if (words(k) < H - 140) break; }
  if (it.logos) { const n = it.logos.length, cols = Math.ceil(n / 2), cw = (W - 140) / cols; it.logos.forEach((l, i) => { const cx = 70 + (i % cols) * cw, cy = 330 + Math.floor(i / cols) * 200, im = logos[i]; if (im) g.drawImage(im, cx, cy, 104, 104); g.fillStyle = "#1d2740"; g.font = `600 40px ${BODY}`; g.fillText(l.name, cx, cy + 152); }); }
  if (!it.logos) { logo(g, x, H - 118, 62); g.fillStyle = "#33405c"; g.font = `600 36px ${BODY}`; g.fillText("evolvoratech.com", x + 78, H - 74); }
}

interface Built { group: THREE.Group; free: (() => void)[]; face?: THREE.Mesh }

export class Boards {
  readonly group = new THREE.Group();
  private built = new Map<Stop, Built>();
  private light = { value: 1 };
  private steel = patch(new THREE.MeshStandardMaterial({ color: 0x59626c, roughness: 0.5, metalness: 0.6 }), { key: "std" });
  private frame = patch(new THREE.MeshStandardMaterial({ color: 0x1b2230, roughness: 0.6 }), { key: "std" });
  private wall = patch(new THREE.MeshStandardMaterial({ color: 0xe9e6de, roughness: 0.85 }), { key: "std" });
  private box = new THREE.BoxGeometry(1, 1, 1);
  constructor(private world: World, private renderer: THREE.WebGLRenderer) {}

  private canvas(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, b: Built) {
    const c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d", { willReadFrequently: true })!; draw(g); // kept in normal memory: copying it to the 3D scene is then quick
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    const m = patch(new THREE.MeshBasicMaterial({ map: t }), { key: "boardface", head: "uniform float uLit;", color: "diffuseColor.rgb *= uLit;" }), hook = m.onBeforeCompile;
    m.onBeforeCompile = (s, r) => { hook.call(m, s, r); s.uniforms.uLit = this.light; };
    b.free.push(() => { t.dispose(); m.dispose(); });
    return { m, redraw: (d: (g: CanvasRenderingContext2D) => void) => { d(g); t.needsUpdate = true; } };
  }
  private part(b: Built, m: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, cast = true) { const o = new THREE.Mesh(this.box, m); o.scale.set(w, h, d); o.position.set(x, y, z); o.castShadow = cast; o.receiveShadow = true; b.group.add(o); return o; }
  private plane(b: Built, m: THREE.Material, w: number, h: number, x: number, y: number, z: number) { const g = new THREE.PlaneGeometry(w, h), o = new THREE.Mesh(g, m); o.position.set(x, y, z); b.group.add(o); b.free.push(() => g.dispose()); return o; }

  private billboard(b: Built, it: Item, width: number) {
    const h = width / 2, y = 2.1 + h / 2, c = this.canvas(W, H, g => { g.fillStyle = "#fbfaf6"; g.fillRect(0, 0, W, H); }, b); let gone = false; b.free.push(() => { gone = true; });
    void Promise.all([it.image ? pic(it.image) : null, ...(it.logos || []).map(l => pic(l.logo))]).then(([im, ...ls]) => { if (!gone) this.todo.push(() => { if (!gone) { c.redraw(g => paint(g, it, im, ls)); face.visible = true; } }); });
    const face = b.face = this.plane(b, c.m, width, h, 0, y, 0.13); face.visible = false; // nothing is sent to the graphics card until it is painted
    this.part(b, this.frame, width + 0.3, h + 0.3, 0.2, 0, y, 0);
    for (const s of [-1, 1]) { this.part(b, this.steel, 0.26, h + 14, 0.26, s * width * 0.3, y - 6.8, -0.24); this.part(b, this.steel, 0.07, 0.07, 1.1, s * width * 0.25, y + h / 2 + 0.2, 0.55, false); this.part(b, this.frame, 0.7, 0.14, 0.22, s * width * 0.25, y + h / 2 + 0.2, 1.1, false); }
  }

  private make(s: Stop): Built {
    const w = this.world, it = items[s.item], b: Built = { group: new THREE.Group(), free: [] }, th = w.th[s.i], g = b.group;
    const at = (lat: number, y: number) => g.position.set(w.x[s.i] + Math.cos(th) * lat, y, w.z[s.i] + Math.sin(th) * lat);
    if (it.kind === "gate") {
      at(0, w.y[s.i]); g.rotation.y = -th; const pw = 9.6, ph = 2.1, y = 7.0;
      const c = this.canvas(1536, 336, q => { q.fillStyle = it.accent; q.fillRect(0, 0, 1536, 336); q.strokeStyle = "rgba(255,255,255,.85)"; q.lineWidth = 6; q.strokeRect(16, 16, 1504, 304); logo(q, 64, 74, 188, "#fff"); q.fillStyle = "#fff"; const e = block(q, it.title, 300, 28, 1180, 146, 80, 1, 700, HEAD, 1); block(q, it.text, 304, e + 12, 1176, 74, 44, 1, 500, BODY, 1.1); }, b);
      b.face = this.plane(b, c.m, pw, ph, 0, y, 0.24); this.part(b, this.frame, pw + 0.2, ph + 0.2, 0.2, 0, y, 0.1);
      for (const x of [-1, 1]) this.part(b, this.steel, 0.34, 14, 0.34, x * 6.4, 0.9, 0);
      for (const dy of [-0.65, 0.65]) this.part(b, this.steel, 13.1, 0.2, 0.2, 0, y + dy, -0.12);
    } else if (it.kind === "board") {
      const lat = s.side * 12.6, gx = w.x[s.i] + Math.cos(th) * lat, gz = w.z[s.i] + Math.sin(th) * lat;
      at(lat, Math.max(w.y[s.i], w.ground(gx, gz, s.i)) - 0.2); g.rotation.y = -th - s.side * 0.30; this.billboard(b, it, 13);
    } else {
      // The Evolvora building, with the contact board in front.
      at(0, w.y[s.i]); g.rotation.y = -th; const S = s.side, X = S * 31;
      const win = patch(new THREE.MeshStandardMaterial({ color: 0x24394f, roughness: 0.08, metalness: 0.55 }), { key: "windows", vars: "varying vec3 vN2;", vertex: "vN2 = position * vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));", head: "uniform float uDark;",
        color: `{ vec2 q = vec2((vN2.x + vN2.z) / 1.6, vN2.y / 3.4 + 0.5); vec2 f = fract(q); float bar = max(step(f.x, 0.05), step(f.y, 0.09)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05), bar); }`,
        glow: `{ vec2 q = vec2((vN2.x + vN2.z) / 1.6, vN2.y / 3.4 + 0.5); vec2 id = floor(q); float r = fract(sin(dot(id, vec2(12.9, 78.2))) * 43758.5); vec2 f = fract(q); outgoingLight += vec3(1.0, 0.78, 0.46) * uDark * 0.38 * step(0.42, r) * step(0.05, f.x) * step(0.09, f.y); }` }), hook = win.onBeforeCompile;
      win.onBeforeCompile = (q, r) => { hook.call(win, q, r); q.uniforms.uDark = this.dark; }; b.free.push(() => win.dispose());
      this.part(b, this.wall, 24, 9, 38, X, -4.35, 0); // a level base that reaches into the slope
      this.part(b, win, 15, 10.2, 26, X + S * 1.5, 5.3, 0); this.part(b, this.wall, 15.8, 0.5, 26.8, X + S * 1.5, 10.6, 0); this.part(b, this.wall, 15.5, 0.32, 26.5, X + S * 1.5, 3.7, 0); this.part(b, this.wall, 15.5, 0.32, 26.5, X + S * 1.5, 7.1, 0);
      this.part(b, this.wall, 7, 13.8, 7, X - S * 3, 7.0, 12.2); this.part(b, this.frame, 3.2, 0.3, 6, X - S * 7.2, 3.4, -4);
      const mark = this.canvas(512, 512, q => { q.fillStyle = "#0d1630"; q.fillRect(0, 0, 512, 512); logo(q, 66, 66, 380); }, b), name = this.canvas(1536, 256, q => { q.fillStyle = "#0d1630"; q.fillRect(0, 0, 1536, 256); q.fillStyle = "#fff"; q.textAlign = "center"; q.textBaseline = "middle"; q.font = `700 172px ${HEAD}`; q.fillText("Evolvora HQ", 768, 138, 1440); }, b);
      this.plane(b, mark.m, 5, 5, X - S * 3, 10.6, 15.72); const sm = this.plane(b, mark.m, 5, 5, X - S * 6.52, 10.6, 12.2); sm.rotation.y = -S * Math.PI / 2;
      this.part(b, this.frame, 0.3, 2.4, 14, X - S * 6.3, 12.2, -2); const nm = this.plane(b, name.m, 13.6, 2.27, X - S * 6.47, 12.2, -2); nm.rotation.y = -S * Math.PI / 2;
      const c: Built = { group: new THREE.Group(), free: b.free }; c.group.position.set(S * 11.8, -0.1, 22); c.group.rotation.y = -S * 0.30; this.billboard(c, it, 11.5); g.add(c.group); b.face = c.face;
    }
    if (b.face) b.face.userData.stop = s;
    this.group.add(g); g.updateMatrixWorld(true); return b;
  }
  private dark = { value: 0 };

  private todo: (() => void)[] = [];
  update(idx: number, night: number, ahead: number) {
    const job = this.todo.shift(); if (job) { job(); return; } // one picture a frame
    this.light.value = 0.92 - night * 0.42; this.dark.value = night;
    for (const [s, b] of this.built) if (s.i < idx - 50 || s.i > idx + ahead + 60) { this.group.remove(b.group); for (const f of b.free) f(); this.built.delete(s); }
    for (const s of this.world.stops) if (s.i > idx - 40 && s.i < idx + ahead && !this.built.has(s)) { this.built.set(s, this.make(s)); return; }
  }
  /* The boards a click can hit. */
  get faces() { return [...this.built.values()].map(b => b.face).filter((f): f is THREE.Mesh => !!f); }
  dispose() { for (const b of this.built.values()) for (const f of b.free) f(); this.built.clear(); this.group.removeFromParent(); this.box.dispose(); for (const m of [this.steel, this.frame, this.wall]) m.dispose(); }
}
