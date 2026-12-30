import { clamp, lerp, smooth } from "./noise";
import type { Spec } from "./vehicle";
import { HALF, STEP, type World } from "./world";

/* Car physics: free movement on the ground, tyre grip that can run out,
   hills that slow you down, grass that slows you more, and small jumps. */

export interface Controls { throttle: number; brake: number; steer: number; hand: boolean; boost: boolean }
const G = 9.81;
/* Boost (Shift): more engine power, and a higher top speed to go with it. */
const BOOST = 2.1, BOOST_TOP = 1.28;

export class Driving {
  x = 0; y = 0; z = 0; head = 0; vx = 0; vz = 0; vy = 0; yaw = 0; wheel = 0;
  pitch = 0; roll = 0; idx = 0; lat = 0; along = 0; side = 0; slip = 0; onRoad = true; air = false; braking = false; bump = 0; hit = 0;
  auto = true; cruise = 21; slowFor = -1; leftSide = true;
  private turnIn = 0; private turnV = 0; private rest = 0; private back = false; private time = 0;

  constructor(public world: World, public spec: Spec) {}

  get speed() { return this.vx * Math.sin(this.head) - this.vz * Math.cos(this.head); }
  private lane() { return (this.leftSide ? -1 : 1) * HALF * 0.49; }

  place(i: number, speed = 0) {
    const w = this.world; w.ensure(i + 200);
    this.head = w.th[i]; this.x = w.x[i] + Math.cos(this.head) * this.lane(); this.z = w.z[i] + Math.sin(this.head) * this.lane();
    this.vx = Math.sin(this.head) * speed; this.vz = -Math.cos(this.head) * speed; this.vy = this.yaw = this.wheel = this.turnIn = this.turnV = 0; this.idx = i;
    this.y = this.rest = w.ground(this.x, this.z, i); this.pitch = Math.atan((w.y[i + 1] - w.y[i]) / STEP); this.roll = 0; this.air = false;
  }

  private maxSteer(v: number, mu: number) {
    return Math.min(this.spec.turn, Math.atan(this.spec.base * mu * G * 1.08 / Math.max(v * v, 4)));
  }

  /* How far a person's steering goes. Less than the tyres can take, and never a
     sudden spin at low speed, so a held key gives a calm, steady bend. */
  private easySteer(v: number, mu: number) {
    return Math.min(this.spec.turn, Math.atan(this.spec.base * Math.min(mu * G * 0.80 / Math.max(v * v, 4), 1.05 / Math.max(v, 1))));
  }

  /* The self-driving: aim at a point ahead in our lane, slow down before bends. */
  private pilot(v: number, mu: number, c: Controls): Controls {
    const w = this.world, look = 5 + Math.abs(v) * 0.62 + this.spec.base * 0.8, i = Math.min(w.count - 2, Math.floor(this.idx + look / STEP));
    const tx = w.x[i] + Math.cos(w.th[i]) * this.lane() - this.x, tz = w.z[i] + Math.sin(w.th[i]) * this.lane() - this.z;
    const right = tx * Math.cos(this.head) + tz * Math.sin(this.head), fwd = tx * Math.sin(this.head) - tz * Math.cos(this.head);
    const angle = Math.atan(2 * this.spec.base * right / Math.max(1, right * right + fwd * fwd));
    this.cruise = clamp(this.cruise + (c.throttle - c.brake) * 0.055, 6, this.spec.top * 0.95);
    let want = c.boost ? Math.min(this.spec.top * 1.2, Math.max(this.cruise * 1.7, this.cruise + 10)) : this.cruise;
    for (let d = 0; d < 130; d += 6) {
      const j = Math.min(w.count - 1, Math.floor(this.idx + d / STEP)), vk2 = mu * G * 0.42 / Math.max(Math.abs(w.k[j]), 1e-4);
      want = Math.min(want, Math.sqrt(vk2 + 2 * 2.4 * d));
    }
    // Slow down near a board, so there is time to read it.
    if (this.slowFor > 0 && !c.boost) { const d = (this.slowFor - this.idx) * STEP; if (d > 4 && d < 120) want = Math.min(want, Math.sqrt(13 ** 2 + 2 * 1.6 * Math.max(0, d - 62))); }
    const e = want - v;
    return { steer: clamp(angle / this.maxSteer(v, mu), -1, 1), throttle: clamp(e * 0.35 + 0.12, 0, c.boost ? 1 : 0.85), brake: clamp(-e * 0.22 - 0.08, 0, 0.8), hand: false, boost: c.boost };
  }

  step(dt: number, user: Controls, wet: number, snow: number) {
    const w = this.world, sp = this.spec; this.time += dt;
    w.ensure(Math.floor(this.idx) + 600);
    let sn = Math.sin(this.head), cs = Math.cos(this.head), v = this.vx * sn - this.vz * cs, vl = this.vx * cs + this.vz * sn;
    const loose = this.onRoad ? 0 : 1, mu = sp.grip * lerp(1 - wet * 0.18 - snow * 0.34, 0.66 - snow * 0.1, loose);
    const c = this.auto ? this.pilot(v, mu, user) : user;

    // Brake pedal turns into reverse once the car has stopped.
    if (c.brake > 0.05 && v < 0.6 && !this.auto) this.back = true; else if (c.throttle > 0.05 || c.brake < 0.05) this.back = false;
    this.braking = c.brake > 0.05 && !this.back;

    // Steering: quick at low speed, gentle at high speed.
    const av = Math.abs(v), max = this.auto || c.hand ? this.maxSteer(av, mu) : this.easySteer(av, mu);
    if (this.auto) {
      this.wheel += (c.steer * max - this.wheel) * (1 - Math.exp(-dt * 12));
      this.turnIn = clamp(this.wheel / this.easySteer(av, mu), -1, 1); this.turnV = 0; // so taking over in a bend does not jerk
    } else {
      // A key is on or off. A soft spring turns that into a hand moving the wheel: it starts and ends gently.
      const w = (Math.abs(c.steer) < Math.abs(this.turnIn) || c.steer * this.turnIn < 0 ? 10.5 : 7.5) - 2 * smooth(12, 45, av);
      this.turnV += ((c.steer - this.turnIn) * w * w - 2 * w * this.turnV) * dt; this.turnIn += this.turnV * dt;
      this.wheel += (this.turnIn * max - this.wheel) * (1 - Math.exp(-dt * 22));
    }

    let a = 0;
    const drive = Math.min(sp.power * 0.55 * (c.boost ? BOOST : 1) / Math.max(Math.abs(v), 4), mu * G * (c.boost ? 0.85 : 0.62));
    if (this.back) a -= v > -7 ? Math.min(drive, 4) * c.brake : 0; else a += c.throttle * drive * (v > sp.top * (c.boost ? BOOST_TOP : 1) ? 0 : 1);
    a -= G * Math.sin(this.pitch) * 0.7;
    const resist = 0.10 + Math.abs(v) * 0.006 + sp.power * 0.55 / sp.top ** 3 * v * v * 0.9 + loose * (0.55 + Math.abs(v) * 0.075) * (sp.name === "4×4" ? 0.45 : 1) + (this.back ? 0 : c.brake * Math.min(sp.brake, mu * G)) + (c.hand ? 4.2 : 0) + (!c.throttle && !c.brake ? 0.35 : 0);
    if (!this.air) {
      v += a * dt; const r = resist * dt; v = Math.abs(v) <= r ? 0 : v - Math.sign(v) * r;
      // Tyres stop sideways sliding, but only as hard as they can grip.
      const hold = mu * G * (c.hand ? 0.42 : 1.12) * dt, before = vl; vl -= clamp(vl, -hold, hold); this.side += ((before - vl) / dt * -1 - this.side) * Math.min(1, dt * 9);
      const turn = v * Math.tan(this.wheel) / sp.base * (c.hand && Math.abs(v) > 6 ? 1.55 : 1);
      this.yaw += (turn - this.yaw) * (1 - Math.exp(-dt * 10));
    }
    this.along += (a - this.along - (this.braking ? c.brake * 7 : 0)) * Math.min(1, dt * 9);
    this.slip += ((Math.abs(vl) > 1.1 && !this.air ? Math.min(1, Math.abs(vl) / 6) : 0) - this.slip) * Math.min(1, dt * 10);
    this.vx = sn * v + cs * vl; this.vz = -cs * v + sn * vl;
    this.head += this.yaw * dt; this.x += this.vx * dt; this.z += this.vz * dt;

    // Guard rails.
    w.ground(this.x, this.z, this.idx); this.idx = clamp(w.idx, 1, w.count - 3); this.lat = w.lat;
    const i = Math.floor(this.idx), wall = 4.8 - 0.98, out = Math.abs(this.lat) - wall; this.hit *= 0.9;
    if (out > 0 && out < 1.4 && w.d < 9 && (w.rail[i] & (this.lat < 0 ? 1 : 2))) {
      const s = Math.sign(this.lat), nx = Math.cos(w.th[i]) * s, nz = Math.sin(w.th[i]) * s, vn = this.vx * nx + this.vz * nz;
      this.x -= nx * out; this.z -= nz * out;
      if (vn > 0) {
        this.vx -= nx * vn * 1.15; this.vz -= nz * vn * 1.15; const f = 1 - Math.min(0.25, vn * 0.012); this.vx *= f; this.vz *= f; this.hit = Math.min(1, this.hit + vn * 0.2);
        const off = Math.atan2(Math.sin(this.head - w.th[i]), Math.cos(this.head - w.th[i])); if (off * s > 0) this.head -= off * Math.min(1, dt * 14);
      }
    }
    this.onRoad = w.d < HALF + 0.7;

    // Height and slope from the ground under the four corners.
    sn = Math.sin(this.head); cs = Math.cos(this.head);
    const hb = sp.base / 2, ht = 0.8, g = (f: number, r: number) => w.ground(this.x + sn * f + cs * r, this.z - cs * f + sn * r, this.idx);
    const fl = g(hb, -ht), fr = g(hb, ht), bl = g(-hb, -ht), br = g(-hb, ht), mid = (fl + fr + bl + br) / 4, rise = (mid - this.rest) / dt; this.rest = mid;
    const e = 1 - Math.exp(-dt * 16);
    if (this.y > mid + 0.10 && this.vy < rise + 0.5) { this.air = true; }
    this.vy -= G * dt; this.y += this.vy * dt;
    if (this.y <= mid || (!this.air && this.y - mid < 0.12)) {
      if (this.air && this.vy < -2.5) this.bump = Math.max(-0.12, this.vy * 0.02);
      this.y = this.y < mid ? mid : lerp(this.y, mid, e); this.vy = clamp(rise, -30, 14); this.air = false;
    }
    if (!this.air) { this.pitch += (Math.atan((fl + fr - bl - br) / 2 / sp.base) - this.pitch) * e; this.roll += (Math.atan((fr + br - fl - bl) / 2 / (ht * 2)) - this.roll) * e; }
    const shake = loose * smooth(1, 18, Math.abs(v)) * 0.018;
    this.bump += (Math.sin(this.time * 41) * shake + Math.sin(this.time * 67) * shake * 0.6 - this.bump) * Math.min(1, dt * 12);
  }

  /* In the sea, or far from the road. */
  get lost() { return (this.world.place !== "desert" && this.y < 0.2) || this.world.d > 900; }
}
