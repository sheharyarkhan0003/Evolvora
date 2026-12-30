import "./style.css";
import * as THREE from "three";
import { Sound } from "./audio";
import { Boards } from "./boards";
import { Driving, type Controls } from "./driving";
import { Flora } from "./flora";
import { Land, type Detail } from "./land";
import { Guide } from "./guide";
import { clamp, hashSeed, lerp } from "./noise";
import { Roadway } from "./roadway";
import { U } from "./shared";
import { Sky, type Season, type Weather } from "./sky";
import { company, items, plan } from "./tour";
import { SPECS, Vehicle, type VehicleId } from "./vehicle";
import { STEP, World, type Place, type RoadStyle } from "./world";

type Quality = "low" | "medium" | "high";
type Cam = "chase" | "far" | "hood" | "film";
const QUALITY: Record<Quality, Detail & { shadow: number; ratio: number }> = {
  low: { view: 2600, near: 0.75, grass: 1400, grassFar: 60, nearTrees: 64, shadow: 1024, ratio: 1 },
  medium: { view: 4200, near: 1.0, grass: 5000, grassFar: 90, nearTrees: 128, shadow: 2048, ratio: 1.25 },
  high: { view: 5600, near: 1.15, grass: 10000, grassFar: 130, nearTrees: 128, shadow: 2048, ratio: 2 },
};
const COLORS = ["#8c1210", "#e2b13c", "#1f4f8f", "#1d4a37", "#d9d6cc", "#17191c"];
const START = 320; // point on the road where a new drive begins

/* ---------- saved choices, and the world written in the address ---------- */
const S = {
  place: "hills" as Place, style: "winding" as RoadStyle, seed: Math.random().toString(36).slice(2, 8), season: "summer" as Season, weather: "clear" as Weather,
  hour: 8.2, moving: false, vehicle: "coupe" as VehicleId, color: COLORS[0], quality: "" as Quality | "", left: true, miles: false, sound: false,
};
const touch = matchMedia("(pointer: coarse)").matches, one = <T extends string>(v: unknown, l: readonly T[], d: T) => (l.includes(v as T) ? v as T : d);
const LISTS = { place: ["hills", "coast", "desert"], style: ["gentle", "winding", "twisty"], season: ["spring", "summer", "autumn", "winter"], weather: ["clear", "cloudy", "rain", "fog"], vehicle: ["coupe", "wagon", "bus"], quality: ["low", "medium", "high"] } as const;
try {
  const o = JSON.parse(localStorage.getItem("open-road") || "{}");
  for (const k of ["place", "style", "season", "weather", "vehicle"] as const) (S as Record<string, unknown>)[k] = one(o[k], LISTS[k] as readonly string[], S[k]);
  if ((LISTS.quality as readonly string[]).includes(o.quality)) S.quality = o.quality;
  if (COLORS.includes(o.color)) S.color = o.color;
  if (o.hour >= 0 && o.hour <= 24) S.hour = +o.hour;
  for (const k of ["moving", "left", "miles", "sound"] as const) if (typeof o[k] === "boolean") S[k] = o[k];
} catch { /* storage is blocked: use the defaults */ }
let startAt = START;
function readHash() {
  const m = /^#(hills|coast|desert)-(gentle|winding|twisty)-([a-z0-9]{1,16})(?:@([\d.]+))?$/i.exec(location.hash); if (!m) return false;
  S.place = m[1] as Place; S.style = m[2] as RoadStyle; S.seed = m[3]; startAt = START + Math.floor(clamp(+(m[4] || 0), 0, 300) * 1000 / STEP); return true;
}
readHash();
const save = () => { try { const { seed: _s, ...rest } = S; localStorage.setItem("open-road", JSON.stringify(rest)); } catch { /* blocked */ } };
const guess = (): Quality => (touch || (navigator.hardwareConcurrency || 4) <= 4 ? "low" : "medium");
let quality: Quality = S.quality || guess();

/* ---------- screen ---------- */
const canvas = document.querySelector<HTMLCanvasElement>("#view")!, ui = document.querySelector<HTMLElement>("#ui")!;
const ic = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const seg = (key: string, title: string, items: [string, string][]) => `<fieldset><legend>${title}</legend><div class="seg" data-seg="${key}">${items.map(([v, l]) => `<button type="button" data-v="${v}">${l}</button>`).join("")}</div></fieldset>`;
ui.innerHTML = `
<div class="shade"></div>
<div class="hud">
  <div class="speed"><b data-speed>0</b><span data-unit>km/h</span><div data-info></div></div>
  <div class="bar">
    <button data-b="auto" title="Self-driving (F)" aria-label="Self-driving">${ic('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="2.2"/><path d="M3.8 10.5 10 11.4M20.2 10.5 14 11.4M12 14.2v6"/>')}</button>
    <button data-b="cam" title="Camera (C)" aria-label="Change camera">${ic('<path d="M3 8h4l2-3h6l2 3h4v11H3z"/><circle cx="12" cy="13" r="3.6"/>')}</button>
    <button data-b="sound" title="Sound (M)" aria-label="Sound">${ic('<path d="M4 9.5v5h3.5L12 18V6L7.5 9.5z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>')}</button>
    <button data-b="menu" title="Settings (Esc)" aria-label="Settings">${ic('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>')}</button>
  </div>
  <div class="touch"><button data-t="l" aria-label="Steer left">◀</button><button data-t="r" aria-label="Steer right">▶</button><button data-t="b" aria-label="Brake">▼</button><button data-t="g" aria-label="Accelerate">▲</button><button data-t="n" aria-label="Boost: go faster">Boost</button></div>
</div>
<div class="toast" role="status"></div>
<section class="start"><p class="who">${company.name}</p><h1>Drive through our work</h1><p>We are a software house in Lahore. Follow the road past our projects, services and open positions, then keep driving as long as you like.</p>
  <div class="row"><button class="go" disabled>Building the road…</button><button class="alt" data-watch hidden>Let the car drive</button><button class="alt" data-list>See everything as a list</button></div></section>
<aside class="panel" aria-label="Settings"><header><h2>Settings</h2><button data-close aria-label="Close settings">×</button></header>
  ${seg("place", "Place", [["hills", "Hills"], ["coast", "Coast"], ["desert", "Desert"]])}
  ${seg("style", "Road", [["gentle", "Gentle"], ["winding", "Winding"], ["twisty", "Twisty"]])}
  <fieldset><div class="world"><button type="button" data-new>New world</button><button type="button" data-share>Copy link to here</button></div></fieldset>
  ${seg("season", "Season", [["spring", "Spring"], ["summer", "Summer"], ["autumn", "Autumn"], ["winter", "Winter"]])}
  ${seg("weather", "Weather", [["clear", "Clear"], ["cloudy", "Cloudy"], ["rain", "Rain"], ["fog", "Fog"]])}
  <fieldset><label class="lab" for="hour"><span>Time of day</span><span data-clock></span></label><input id="hour" type="range" min="0" max="24" step="0.1"><label class="check"><input type="checkbox" data-c="moving"> Let time pass while driving</label></fieldset>
  ${seg("vehicle", "Vehicle", (Object.keys(SPECS) as VehicleId[]).map(k => [k, SPECS[k].name]))}
  <fieldset><legend>Paint</legend><div class="dots">${COLORS.map((c, i) => `<button type="button" data-color="${c}" style="background:${c}" aria-label="Paint ${["red", "yellow", "blue", "green", "white", "black"][i]}"></button>`).join("")}</div></fieldset>
  ${seg("quality", "Picture quality", [["low", "Low"], ["medium", "Medium"], ["high", "High"]])}
  <fieldset><label class="check"><input type="checkbox" data-c="left"> Drive on the left</label><label class="check"><input type="checkbox" data-c="miles"> Show miles</label></fieldset>
  <div class="keys-box"><div class="lab">Keys</div><dl class="keys"><dt>W A S D / arrows</dt><dd>Drive</dd><dt>Shift (hold)</dt><dd>Boost: go faster</dd><dt>E</dt><dd>Read about the board</dd><dt>T</dt><dd>List of all stops</dd><dt>Space</dt><dd>Handbrake</dd><dt>F</dt><dd>Self-driving on or off</dd><dt>C</dt><dd>Change camera</dd><dt>Drag mouse</dt><dd>Look around</dd><dt>R</dt><dd>Back to the road</dd><dt>H</dt><dd>Hide the screen buttons</dd><dt>M</dt><dd>Sound</dd></dl></div>
</aside>`;
const $ = <T extends HTMLElement>(q: string) => ui.querySelector<T>(q)!;
const shade = $(".shade"), startEl = $(".start"), goBtn = $<HTMLButtonElement>(".go"), watchBtn = $<HTMLButtonElement>("[data-watch]"), panel = $(".panel"), toastEl = $(".toast"), speedEl = $("[data-speed]"), infoEl = $("[data-info]");
document.body.classList.toggle("is-touch", touch); document.body.classList.add("bare");
let toastT = 0; const toast = (m: string, ms = 3200) => { toastEl.textContent = m; toastEl.classList.add("on"); clearTimeout(toastT); toastT = window.setTimeout(() => toastEl.classList.remove("on"), ms); };

const guide = new Guide(ui); $("[data-list]").onclick = () => guide.toggleList();

/* ---------- engine ---------- */
let renderer: THREE.WebGLRenderer;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" }); }
catch (e) { shade.classList.add("off"); goBtn.hidden = true; $(".start p:not(.who)").textContent = "The 3D drive needs WebGL, which is turned off in this browser. You can still see all our work in the list."; guide.toggleList(true); throw e; }
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(58, 1, 0.35, 9000), sky = new Sky(renderer, scene), flora = new Flora(), sound = new Sound();
let boards: Boards, fonts = false;
let world: World, land: Land, road: Roadway, car: Vehicle, drive: Driving, ratio = 1;

function resize() { renderer.setPixelRatio(ratio); renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); }
function applyQuality() { const q = QUALITY[quality]; ratio = Math.min(devicePixelRatio || 1, q.ratio); sky.setShadow(q.shadow); U.uGrassFar.value = q.grassFar; resize(); }
function makeCar() { const old = car; car = new Vehicle(S.vehicle, S.color); scene.add(car.group); old?.dispose(); if (drive) drive.spec = car.spec; }
function makeWorld(at: number) {
  land?.dispose(); road?.dispose(); boards?.dispose();
  world = new World(hashSeed(S.seed + S.place), S.place, S.style, plan); world.ensure(at + 1500);
  land = new Land(world, flora, QUALITY[quality]); road = new Roadway(world, S.place === "desert"); boards = new Boards(world, renderer); scene.add(land.group, road.group, boards.group);
  const auto = drive?.auto ?? true; drive = new Driving(world, car.spec); drive.auto = auto; drive.leftSide = S.left; drive.place(at, started ? 0 : 16);
  sky.setLand(S.place, S.season); history.replaceState(null, "", `#${S.place}-${S.style}-${S.seed}`); snap = true; building = true;
}
let started = false, snap = true, building = true, cam: Cam = "film";
applyQuality(); makeCar(); makeWorld(startAt);
addEventListener("resize", resize);

// Board texts need the site's fonts. Do not wait for them longer than two seconds.
void Promise.race([Promise.all(['700 40px "Space Grotesk"', '600 40px Inter'].map(f => document.fonts.load(f))), new Promise(r => setTimeout(r, 2000))]).catch(() => 0).then(() => { fonts = true; makeCar(); });

/* Go to a stop from the list. */
guide.canDrive = true;
// The list of stops starts open where it fits beside the game. On a phone it would cover the Drive button.
if (matchMedia("(min-width: 900px)").matches) guide.toggleList(true, false);
guide.onDrive = item => {
  if (!started) begin(true); world.ensure(Math.floor(drive.idx) + 4500);
  const l = world.stops.filter(s => s.item === item), s = l.find(x => x.i > drive.idx + 20) || l[l.length - 1]; if (!s) return;
  shade.classList.remove("off"); setTimeout(() => { drive.place(Math.max(20, s.i - 62), 14); setAuto(true, false); snap = true; building = true; }, 380);
};
let paused = false; guide.onOpen = o => { paused = o; keys.clear(); held.clear(); last = performance.now(); };

async function rebuild(at = START) { shade.classList.remove("off"); await new Promise(r => setTimeout(r, 380)); makeWorld(at); }

/* ---------- input ---------- */
const keys = new Set<string>(), held = new Set<string>(); let look = 0, tilt = 0, lookIdle = 9;
const setAuto = (on: boolean, say = true) => { drive.auto = on; if (on) drive.cruise = Math.max(12, drive.speed || 20); sync(); if (say) toast(on ? "The car drives itself. Up and down change the speed." : "You are driving."); };
const nextCam = () => { const l: Cam[] = ["chase", "far", "hood", "film"]; cam = l[(l.indexOf(cam) + 1) % 4]; snap = true; toast({ chase: "Camera: behind", far: "Camera: far behind", hood: "Camera: bonnet", film: "Camera: film" }[cam], 1400); };
const setSound = (on: boolean) => { S.sound = on; sound.set(on); save(); sync(); };
const menu = (on: boolean) => { panel.classList.toggle("on", on); if (on) $("[data-close]").focus(); else (document.activeElement as HTMLElement)?.blur(); };
const toRoad = () => { drive.place(Math.floor(drive.idx)); snap = true; };
addEventListener("keydown", e => {
  if (!started || e.ctrlKey || e.metaKey || e.altKey || guide.reading) return; const k = e.key.toLowerCase();
  if (k === "escape" && guide.listOpen) { guide.toggleList(false); return; }
  if (k === "escape") { menu(!panel.classList.contains("on")); return; }
  const inPanel = !!document.activeElement?.closest(".panel, .lead"); if (inPanel && (k === " " || k === "shift" || k.startsWith("arrow"))) return;
  if (k === " " || k.startsWith("arrow")) e.preventDefault();
  if (!e.repeat) { if (k === "f") setAuto(!drive.auto); else if (k === "c") nextCam(); else if (k === "m") setSound(!S.sound); else if (k === "r") toRoad(); else if (k === "e") { guide.readShown(); return; } else if (k === "t") { guide.toggleList(); return; } else if (k === "h") document.body.classList.toggle("bare"); }
  keys.add(k);
});
addEventListener("keyup", e => keys.delete(e.key.toLowerCase())); addEventListener("blur", () => { keys.clear(); held.clear(); });
let drag: number | null = null, px = 0, py = 0, moved = 0; const ray = new THREE.Raycaster(), spot = new THREE.Vector2();
const boardAt = (x: number, y: number) => { spot.set(x / innerWidth * 2 - 1, 1 - y / innerHeight * 2); ray.setFromCamera(spot, camera); ray.far = 220; const h = ray.intersectObjects(boards.faces, false)[0]; return h ? items[h.object.userData.stop.item].topic : null; };
canvas.addEventListener("pointerdown", e => { drag = e.pointerId; moved = 0; px = e.clientX; py = e.clientY; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener("pointermove", e => { if (drag !== e.pointerId) { if (started && e.pointerType === "mouse") canvas.style.cursor = boardAt(e.clientX, e.clientY) ? "pointer" : ""; return; } moved += Math.abs(e.clientX - px) + Math.abs(e.clientY - py); look -= (e.clientX - px) * 0.005; tilt = clamp(tilt + (e.clientY - py) * 0.003, -0.15, 0.9); px = e.clientX; py = e.clientY; lookIdle = 0; });
for (const t of ["pointerup", "pointercancel"] as const) canvas.addEventListener(t, e => { if (t === "pointerup" && drag !== null && moved < 8 && started) { const b = boardAt(e.clientX, e.clientY); if (b) guide.read(b.id); } drag = null; });
ui.querySelectorAll<HTMLElement>("[data-t]").forEach(b => {
  const id = b.dataset.t!, off = () => { held.delete(id); b.classList.remove("held"); };
  b.addEventListener("pointerdown", e => { e.preventDefault(); b.setPointerCapture(e.pointerId); held.add(id); b.classList.add("held"); }); for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) b.addEventListener(t, off); b.addEventListener("contextmenu", e => e.preventDefault());
});
let padWas: boolean[] = [], idle = -1, boosting = false;
function controls(dt: number): Controls {
  const d = (...k: string[]) => k.some(x => keys.has(x)), raw = (d("arrowright", "d") || held.has("r") ? 1 : 0) - (d("arrowleft", "a") || held.has("l") ? 1 : 0);
  const c: Controls = { throttle: d("arrowup", "w") || held.has("g") ? 1 : 0, brake: d("arrowdown", "s") || held.has("b") ? 1 : 0, steer: raw, hand: d(" "), boost: d("shift") || held.has("n") };
  const p = navigator.getGamepads?.().find(x => x && x.mapping === "standard");
  if (p) {
    const ax = p.axes[0] || 0, s = Math.abs(ax) < 0.1 ? 0 : Math.sign(ax) * ((Math.abs(ax) - 0.1) / 0.9) ** 1.5; if (s) c.steer = s;
    c.throttle = Math.max(c.throttle, p.buttons[7]?.value || 0); c.brake = Math.max(c.brake, p.buttons[6]?.value || 0); c.hand ||= !!p.buttons[0]?.pressed; c.boost ||= !!p.buttons[5]?.pressed;
    if (Math.abs(p.axes[2] || 0) > 0.15) { look -= p.axes[2] * dt * 2.6; lookIdle = 0; }
    const hit = (i: number) => p.buttons[i]?.pressed && !padWas[i]; if (started) { if (hit(3)) nextCam(); if (hit(2)) setAuto(!drive.auto); if (hit(1)) toRoad(); } padWas = p.buttons.map(b => b.pressed);
  }
  if (!started) return { throttle: 0, brake: 0, steer: 0, hand: false, boost: false };
  // Boost also works as the pedal, so Shift alone is enough. Braking always wins.
  if (c.brake || c.hand) c.boost = false; if (c.boost && !drive.auto) c.throttle = 1;
  if (raw || c.throttle || c.brake || c.hand || Math.abs(c.steer) > 0.1) idle = -1;
  if (drive.auto && (Math.abs(c.steer) > 0.25 || c.hand)) setAuto(false);
  return c;
}

/* ---------- settings ---------- */
const clock = (h: number) => `${String(Math.floor(h) % 24).padStart(2, "0")}:${String(Math.floor(h % 1 * 60)).padStart(2, "0")}`;
function sync() {
  ui.querySelectorAll<HTMLElement>("[data-seg]").forEach(s => s.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String((s.dataset.seg === "quality" ? quality : (S as Record<string, unknown>)[s.dataset.seg!]) === b.dataset.v))));
  ui.querySelectorAll<HTMLElement>("[data-color]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.color === S.color)));
  ui.querySelectorAll<HTMLInputElement>("[data-c]").forEach(b => { b.checked = !!(S as Record<string, unknown>)[b.dataset.c!]; });
  $("[data-b=auto]").setAttribute("aria-pressed", String(drive.auto)); $("[data-b=sound]").setAttribute("aria-pressed", String(S.sound));
  $<HTMLInputElement>("#hour").value = String(S.hour); $("[data-clock]").textContent = clock(S.hour); $("[data-unit]").textContent = S.miles ? "mph" : "km/h";
}
panel.addEventListener("click", e => {
  const b = (e.target as HTMLElement).closest("button"); if (!b) return;
  const key = b.parentElement?.dataset.seg, v = b.dataset.v;
  if (key && v && (S as Record<string, unknown>)[key] !== v) {
    (S as Record<string, unknown>)[key] = v;
    if (key === "place" || key === "style") void rebuild(); else if (key === "season") sky.setLand(S.place, S.season); else if (key === "vehicle") makeCar();
    else if (key === "quality") { quality = v as Quality; applyQuality(); void rebuild(Math.floor(drive.idx)); }
  }
  if (b.dataset.color) { S.color = b.dataset.color; car.setColor(S.color); }
  if ("new" in b.dataset) { S.seed = Math.random().toString(36).slice(2, 8); void rebuild(); }
  if ("share" in b.dataset) { const km = ((drive.idx - START) * STEP / 1000).toFixed(2), url = `${location.href.split("#")[0]}#${S.place}-${S.style}-${S.seed}@${Math.max(0, +km)}`; if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => toast("Link copied. It opens this same road, at this spot."), () => toast(url, 9000)); else toast(url, 9000); }
  if ("close" in b.dataset) menu(false);
  save(); sync();
});
panel.addEventListener("input", e => {
  const t = e.target as HTMLInputElement; if (t.id === "hour") S.hour = +t.value;
  if (t.dataset.c) { (S as Record<string, unknown>)[t.dataset.c] = t.checked; drive.leftSide = S.left; } save(); sync();
});
$("[data-b=auto]").onclick = () => setAuto(!drive.auto); $("[data-b=cam]").onclick = nextCam; $("[data-b=sound]").onclick = () => setSound(!S.sound); $("[data-b=menu]").onclick = () => menu(!panel.classList.contains("on"));
addEventListener("hashchange", () => { if (readHash()) { void rebuild(startAt); sync(); } });
function begin(auto: boolean) {
  started = true; startEl.classList.add("off"); document.body.classList.remove("bare"); cam = "chase"; snap = true; drive.auto = auto; if (S.sound) sound.set(true); sync(); (document.activeElement as HTMLElement)?.blur(); idle = auto ? -1 : 0;
  toast(auto ? "The car drives itself. Steer at any time to take over." : touch ? "Use the buttons to drive. The wheel icon turns on self-driving." : "Drive with W A S D or the arrow keys. Hold Shift to go faster. F turns on self-driving.", 5200);
}
goBtn.onclick = () => begin(false); watchBtn.onclick = () => begin(true); sync();

/* ---------- camera ---------- */
const cp = new THREE.Vector3(), cl = new THREE.Vector3(), tp = new THREE.Vector3(), tl = new THREE.Vector3(), vel = new THREE.Vector3(); let camYaw = 0, camTurn = 0, film = new THREE.Vector3(), filmAt = -1, camY = 0;
const turnTo = (a: number, b: number, k: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k;
function placeCamera(dt: number) {
  const sp = car.spec, v = drive.speed; lookIdle += dt; if (lookIdle > 2.2 && drag === null) { const k = 1 - Math.exp(-dt * 2.4); look = turnTo(look, 0, k); tilt *= 1 - k; }
  let fov = 56 + clamp(v, 0, 60) * 0.26; const x = car.group.position.x, y = car.group.position.y, z = car.group.position.z;
  if (cam === "hood") {
    const f = S.vehicle === "bus" ? 5.0 : 0.55, h = S.vehicle === "bus" ? 2.35 : S.vehicle === "wagon" ? 1.55 : 1.16, a = shown.head - look, q = Math.tan(shown.pitch);
    camera.position.set(x + Math.sin(shown.head) * f, y + h + q * f + drive.bump, z - Math.cos(shown.head) * f); cl.set(camera.position.x + Math.sin(a) * 20, camera.position.y + q * 20 - 0.9 - tilt * 10, camera.position.z - Math.cos(a) * 20);
    camera.up.set(0, 1, 0); camera.lookAt(cl); camera.rotateZ(-shown.roll * 0.8); snap = false; fov += 6;
  } else if (cam === "film") {
    // Stand by the road ahead and watch the car go past, then move on.
    const i = Math.floor(drive.idx);
    if (snap || i > filmAt + 26 || Math.abs(filmAt - i) > 130) { filmAt = i + 40; world.ensure(filmAt + 80); const sd = (filmAt >> 3) & 1 ? 1 : -1, lat = sd * (6.4 + (filmAt % 5) * 0.8), fx = world.x[filmAt] + Math.cos(world.th[filmAt]) * lat, fz = world.z[filmAt] + Math.sin(world.th[filmAt]) * lat; film.set(fx, world.ground(fx, fz, filmAt) + 1.5 + (filmAt % 7) * 0.55, fz); snap = false; }
    camera.position.copy(film); tl.set(x, y + 1.0, z); const dist = film.distanceTo(tl); camera.lookAt(tl); fov = clamp(1500 / Math.max(dist, 14), 26, 56);
  } else {
    const far = cam === "far" ? 1.75 : 1, travel = Math.abs(v) > 3 && v > 0 ? Math.atan2(drive.vx, -drive.vz) : drive.head;
    // The camera follows on a soft spring, so it eases into a bend and out of it.
    if (snap) { camYaw = shown.head; camTurn = 0; } else { const off = turnTo(0, camYaw - turnTo(shown.head, travel, 0.35), 1), w = 7.5, k = Math.exp(-w * dt), t = (camTurn + w * off) * dt; camYaw += (off + t) * k - off; camTurn = (camTurn - w * t) * k; } camY = snap ? y : lerp(camY, y, 1 - Math.exp(-dt * 9));
    const a = camYaw + look, d = sp.cam * far * (1 + clamp(v, 0, 60) * 0.0025), up = sp.camUp * (far > 1 ? 1.7 : 1) + tilt * d - Math.sin(shown.pitch) * d * 0.55;
    tp.set(x - Math.sin(a) * d * Math.cos(tilt * 0.8), camY + up, z + Math.cos(a) * d * Math.cos(tilt * 0.8));
    const g = world.ground(tp.x, tp.z, drive.idx) + 0.7; if (tp.y < g) tp.y = g;
    cp.copy(tp); camera.position.copy(cp); cl.set(x + Math.sin(a) * 5, camY + sp.camUp * 0.56 + Math.sin(shown.pitch) * 4, z - Math.cos(a) * 5); camera.lookAt(cl); snap = false;
  }
  if (boosting && cam !== "film") fov += 9; if (camera.aspect < 0.8) fov += 14; if (Math.abs(camera.fov - fov) > 0.02) { camera.fov = lerp(camera.fov, fov, cam === "film" ? 1 : 1 - Math.exp(-dt * 3)); camera.updateProjectionMatrix(); }
}

/* ---------- the loop ---------- */
let last = performance.now(), left = 0, hudT = 0, slow = 0, fine = 0, frames = 0, fps = 60; const euler = new THREE.Euler(0, 0, 0, "YXZ"); const H = 1 / 120;
/* The physics runs in fixed small steps, which do not line up with the screen's frames.
   Draw the car between the last two steps, or it shakes a little in every bend. */
const pose = () => ({ x: drive.x, y: drive.y, z: drive.z, head: drive.head, pitch: drive.pitch, roll: drive.roll }); let prev = pose(), shown = pose();
function step(dt: number, now: number) {
  U.uTime.value = (U.uTime.value + dt) % 36000; const snowing = S.season === "winter" && S.place !== "desert";
  if (S.moving && started) S.hour = (S.hour + dt / 50) % 24;
  // The company stops: which board is beside the car, and which one comes next.
  if (started && !building) {
    const at = drive.idx; let near = -1, passed = false, slow = -1, ahead: { title: string; metres: number } | null = null;
    for (const s of world.stops) { const d = s.i - at, it = items[s.item]; if (d < -14 || !it.topic) continue; if (d < 62 && near < 0) { near = s.item; passed = d < 14; } if (d > 2 && slow < 0) slow = s.i; if (d > 14 && !ahead) ahead = { title: it.kind === "hq" ? "Evolvora HQ" : it.topic.title, metres: d * STEP }; if (ahead) break; }
    drive.slowFor = slow; if (guide.near(near, passed)) toast("You have seen every stop. The road goes on, and the boards come back later.", 6000);
    if (hudT < dt) guide.status(ahead, S.miles);
    if (idle >= 0 && (idle += dt) > 7) { idle = -1; if (!drive.auto) { setAuto(true, false); toast("The car drives itself until you steer."); } }
  }
  boosting = false;
  if (!building && !paused) { const c = controls(dt); boosting = c.boost; left = Math.min(left + dt, 0.1); while (left >= H) { prev = pose(); drive.step(H, c, sky.wet, U.uSnow.value > 0.5 ? 1 : 0); left -= H; } if (drive.lost) { toRoad(); toast("Back to the road."); } }
  shown = pose(); if (!snap && Math.hypot(shown.x - prev.x, shown.z - prev.z) < 3) { const k = clamp(left / H, 0, 1); for (const n of Object.keys(shown) as (keyof typeof shown)[]) shown[n] = lerp(prev[n], shown[n], k); }
  car.group.position.set(shown.x, shown.y, shown.z); euler.set(shown.pitch, -shown.head, -shown.roll); car.group.quaternion.setFromEuler(euler);
  car.update(building || paused ? 0 : dt, { speed: drive.speed, steer: drive.wheel, along: drive.along, side: drive.side, braking: drive.braking, night: Math.max(sky.night, S.weather === "fog" || S.weather === "rain" ? 0.35 : 0), bump: drive.bump });
  placeCamera(dt); vel.set(drive.vx, 0, drive.vz); sky.update(car.group.position, camera.position, vel, S.hour, S.weather, snowing); road.setNight(sky.night);
  land.update(camera.position.x, camera.position.z, building ? 40 : quality === "low" ? 3 : 4.5); road.update(Math.floor(drive.idx), Math.min(QUALITY[quality].view * 0.5, 2200), building ? 6 : 1); if (fonts) boards.update(drive.idx, sky.night, 420);
  if (building && land.pending < 12) { building = false; shade.classList.add("off"); goBtn.disabled = false; goBtn.textContent = "Drive"; watchBtn.hidden = false; }
  hudT -= dt; if (hudT < 0) { hudT = 0.1; document.body.classList.toggle("boost", boosting); speedEl.textContent = String(Math.round(Math.abs(drive.speed) * (S.miles ? 2.237 : 3.6))); const m = Math.max(0, (drive.idx - START) * STEP); infoEl.textContent = `${S.miles ? (m / 1609.34).toFixed(1) + " mi" : (m / 1000).toFixed(1) + " km"} · ${clock(S.hour)}`; }
  if (paused) { sound.update(0, 1, 0, 0, false, 0, false); return; }
  sound.update(drive.speed, car.spec.top, boosting ? 1.4 : drive.auto ? 0.35 : keys.has("w") || keys.has("arrowup") || held.has("g") ? 1 : 0, drive.slip, !drive.onRoad, S.weather === "rain" && !snowing ? 1 : 0, S.vehicle === "bus");
  void now;
}
function watch(dt: number) { // keep it smooth: fewer pixels if frames stay slow, more again if there is room
  if (building || dt > 0.2) return; frames++; fps = lerp(fps, 1 / Math.max(dt, 1e-3), 0.05); if (fps < 42) { slow += dt; fine = 0; } else { slow = 0; if (fps > 57) fine += dt; }
  const top = Math.min(devicePixelRatio || 1, QUALITY[quality].ratio); if (slow > 1.6 && ratio > 0.62) { ratio = Math.max(0.6, ratio * 0.85); slow = 0; resize(); } else if (fine > 12 && ratio < top) { ratio = Math.min(top, ratio * 1.1); fine = 0; resize(); }
}
renderer.setAnimationLoop(now => { const raw = (now - last) / 1000; last = now; if (document.hidden) return; const dt = clamp(raw, 0, 0.05); step(dt, now); renderer.render(scene, camera); watch(raw); });
document.addEventListener("visibilitychange", () => { last = performance.now(); sound.hush(document.hidden); });
if (/[?&]debug\b/.test(location.search)) (window as unknown as { road: unknown }).road = { S, U, get drive() { return drive; }, get world() { return world; }, get boards() { return boards; }, guide, scene, items, get land() { return land; }, get cam() { return cam; }, set cam(c: Cam) { cam = c; snap = true; }, renderer, camera, sky, sync, step: (n: number, d = 1 / 60) => { for (let i = 0; i < n; i++) step(d, 0); }, get building() { return building; }, get fps() { return fps; } };
