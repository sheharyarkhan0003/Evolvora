/* All sound is made in code: engine, wind, tyres and rain. */
export class Sound {
  on = false;
  private c: AudioContext | null = null; private out!: GainNode;
  private osc: OscillatorNode[] = []; private eng!: GainNode; private tone!: BiquadFilterNode;
  private wind!: GainNode; private windF!: BiquadFilterNode; private tyre!: GainNode; private tyreF!: BiquadFilterNode; private rain!: GainNode;

  private start() {
    const c = this.c = new AudioContext(); this.out = c.createGain(); this.out.gain.value = 0; this.out.connect(c.destination);
    this.tone = c.createBiquadFilter(); this.tone.type = "lowpass"; this.eng = c.createGain(); this.eng.gain.value = 0; this.tone.connect(this.eng).connect(this.out);
    for (const [type, g] of [["sawtooth", 0.30], ["square", 0.12], ["triangle", 0.55]] as [OscillatorType, number][]) { const o = c.createOscillator(), v = c.createGain(); o.type = type; v.gain.value = g; o.connect(v).connect(this.tone); o.start(); this.osc.push(o); }
    const b = c.createBuffer(1, c.sampleRate * 3, c.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const hiss = (type: BiquadFilterType, f: number, q: number): [GainNode, BiquadFilterNode] => { const s = c.createBufferSource(); s.buffer = b; s.loop = true; const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q; const g = c.createGain(); g.gain.value = 0; s.connect(fl).connect(g).connect(this.out); s.start(); return [g, fl]; };
    [this.wind, this.windF] = hiss("lowpass", 300, 0.3); [this.tyre, this.tyreF] = hiss("bandpass", 900, 1.2); [this.rain] = hiss("highpass", 1800, 0.2);
  }
  set(on: boolean) { this.on = on; if (on && !this.c) this.start(); if (this.c) { if (on) void this.c.resume(); this.out.gain.setTargetAtTime(on ? 0.5 : 0, this.c.currentTime, 0.15); } }
  hush(quiet: boolean) { if (this.c && this.on) this.out.gain.setTargetAtTime(quiet ? 0 : 0.5, this.c.currentTime, 0.1); }

  update(speed: number, top: number, load: number, slip: number, offroad: boolean, rain: number, heavy: boolean) {
    if (!this.c || !this.on) return;
    const t = this.c.currentTime, v = Math.abs(speed), k = Math.min(0.999, v / top);
    // Six gears: the note climbs in each gear, then drops at the change.
    const gears = [0, 0.13, 0.26, 0.42, 0.6, 0.8, 1.02]; let g = 0; while (g < 5 && k > gears[g + 1]) g++;
    const inGear = (k - gears[g]) / (gears[g + 1] - gears[g]), rev = v < 0.5 ? 0.16 : 0.30 + g * 0.035 + inGear * (0.46 - g * 0.03), f = (heavy ? 34 : 48) + rev * (heavy ? 60 : 118);
    [1, 0.5, 2.003].forEach((m, i) => this.osc[i].frequency.setTargetAtTime(f * m * (i === 2 ? 0.5 : 1), t, 0.07));
    this.tone.frequency.setTargetAtTime(170 + rev * 520 + load * 620, t, 0.08); this.eng.gain.setTargetAtTime(0.10 + load * 0.13, t, 0.1);
    this.wind.gain.setTargetAtTime(Math.min(0.55, (v / 45) ** 1.6 * 0.5), t, 0.2); this.windF.frequency.setTargetAtTime(220 + v * 14, t, 0.2);
    const roll = offroad ? Math.min(0.32, v * 0.02) : 0; this.tyreF.frequency.setTargetAtTime(offroad ? 260 : 1150, t, 0.05); this.tyre.gain.setTargetAtTime(Math.max(roll, slip * 0.30), t, 0.05);
    this.rain.gain.setTargetAtTime(rain * 0.07, t, 0.4);
  }
}
