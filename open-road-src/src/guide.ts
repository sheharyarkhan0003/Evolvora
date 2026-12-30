import { SECTIONS, company, firstItemOf, items, topics, type Link, type Topic } from "./tour";

/* The company information on screen: the card beside a board, the page with
   the details, and the list of every stop. It works without the 3D game too. */
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const link = (l: Link) => `<a class="${l.primary ? "go" : "alt"}" href="${esc(l.url)}"${l.url.startsWith("mailto:") ? "" : ' target="_blank" rel="noopener"'}>${esc(l.label)}</a>`;

export class Guide {
  private seen = new Set<string>(); private card: HTMLElement; private nextEl: HTMLElement; private sheet: HTMLDialogElement; private list: HTMLElement;
  private shown = ""; canDrive = false;
  onDrive: (item: number) => void = () => {}; onOpen: (open: boolean) => void = () => {};

  constructor(ui: HTMLElement) {
    try { for (const id of JSON.parse(localStorage.getItem("open-road-seen") || "[]")) if (topics.some(t => t.id === id)) this.seen.add(id); } catch { /* blocked */ }
    const box = document.createElement("div");
    box.innerHTML = `
<div class="hud lead"><a class="brand" href="/" title="Back to the website"><img src="/assets/img/favicon.svg" alt="" width="32" height="32"><span>Evolvora</span></a><button class="next" type="button" title="All stops (T)"></button>
  <article class="card" hidden></article></div>
<aside class="panel left" aria-label="All stops"><header><h2>All stops</h2><button type="button" data-shut aria-label="Close list">×</button></header><div class="stops"></div></aside>
<dialog class="sheet" aria-labelledby="sheet-title"></dialog>`;
    ui.append(...box.children);
    this.card = ui.querySelector(".card")!; this.nextEl = ui.querySelector(".next")!; this.sheet = ui.querySelector(".sheet")!; this.list = ui.querySelector(".panel.left")!;
    this.nextEl.onclick = () => this.toggleList();
    ui.querySelector<HTMLElement>("[data-shut]")!.onclick = () => this.toggleList(false);
    this.card.onclick = e => { if ((e.target as HTMLElement).closest("button")) this.read(this.shown); };
    this.sheet.addEventListener("click", e => { const b = (e.target as HTMLElement).closest("button"); if (e.target === this.sheet || (b && "closeSheet" in b.dataset)) this.sheet.close(); else if (b?.dataset.read) this.read(b.dataset.read); });
    this.sheet.addEventListener("close", () => this.onOpen(false));
    this.list.addEventListener("click", e => { const b = (e.target as HTMLElement).closest<HTMLElement>("[data-read],[data-to]"); if (!b) return; if (b.dataset.read) this.read(b.dataset.read); else { this.toggleList(false); this.onDrive(firstItemOf(b.dataset.to!)); } });
    this.drawList();
  }

  get listOpen() { return this.list.classList.contains("on"); }
  get reading() { return this.sheet.open; }
  toggleList(on = !this.listOpen, focus = true) { if (on) this.drawList(); this.list.classList.toggle("on", on); document.body.classList.toggle("list-open", on); if (on && focus) this.list.querySelector<HTMLElement>("[data-shut]")!.focus(); else if (on) return; else (document.activeElement as HTMLElement)?.blur?.(); }

  private drawList() {
    this.list.querySelector(".stops")!.innerHTML = `<p>${esc(company.intro)}</p>` + SECTIONS.map(([id, name]) => {
      const l = topics.filter(t => t.section === id); return l.length ? `<h3>${name}</h3><ul>${l.map(t => `<li><button type="button" class="stop" data-read="${t.id}"><b>${esc(t.title)}</b><span>${esc(t.section === "contact" ? company.email : t.section === "services" ? t.kicker : t.kicker)}</span>${this.seen.has(t.id) ? "<em>Seen</em>" : ""}</button>${this.canDrive ? `<button type="button" class="to" data-to="${t.id}" aria-label="Drive to ${esc(t.title)}">Drive there</button>` : ""}</li>`).join("")}</ul>` : "";
    }).join("");
  }

  private mark(t: Topic) { if (this.seen.has(t.id)) return false; this.seen.add(t.id); try { localStorage.setItem("open-road-seen", JSON.stringify([...this.seen])); } catch { /* blocked */ } return this.seen.size === topics.length; }

  read(id: string) {
    const t = topics.find(x => x.id === id); if (!t) return; this.mark(t);
    const n = topics[(topics.indexOf(t) + 1) % topics.length];
    this.sheet.style.setProperty("--accent", t.accent);
    this.sheet.innerHTML = `<button type="button" class="x" data-close-sheet aria-label="Close and keep driving">×</button>
      <header><p>${esc(t.kicker)}</p><h2 id="sheet-title">${esc(t.title)}</h2><p class="sub">${esc(t.sub)}</p></header>
      ${t.images.length ? `<div class="shots">${t.images.map(i => `<img src="${i.src}" alt="${esc(i.alt)}">`).join("")}</div>` : ""}
      <div class="parts${t.parts.length > 3 ? " many" : ""}">${t.parts.map(p => `<section><h3>${esc(p.title)}</h3>${p.text ? `<p>${esc(p.text)}</p>` : ""}${p.bullets ? `<ul>${p.bullets.map(b => `<li>${esc(b)}</li>`).join("")}</ul>` : ""}${p.logos ? `<div class="logos">${p.logos.map(l => `<span><img src="${l.logo}" alt="" width="28" height="28">${esc(l.name)}</span>`).join("")}</div>` : ""}</section>`).join("")}</div>
      <footer>${t.links.map(link).join("")}<button type="button" class="more" data-read="${n.id}">Next: ${esc(n.title)}</button></footer>`;
    if (!this.sheet.open) this.sheet.showModal(); this.sheet.scrollTop = 0; this.onOpen(true);
  }
  /* The E key: read about the board on the card. */
  readShown() { if (this.shown) this.read(this.shown); }

  /* `item`: the board beside the car, or -1. Returns true when the last new topic has just been seen. */
  near(item: number, passed: boolean): boolean {
    const t = item >= 0 ? items[item].topic : null, id = t?.id || "";
    if (id !== this.shown) {
      this.shown = id; this.card.hidden = !t;
      if (t) { this.card.style.setProperty("--accent", t.accent); this.card.innerHTML = `<p class="k">${esc(t.kicker)}</p><h2>${esc(t.title)}</h2><p>${esc(t.sub)}</p><button type="button" class="go">${t.section === "careers" ? "See the job" : t.section === "contact" ? "Get in touch" : "Read more"} <kbd>E</kbd></button>`; }
    }
    if (!t || !passed || this.seen.has(t.id)) return false;
    const all = this.mark(t); if (this.listOpen) this.drawList(); return all;
  }
  status(next: { title: string; metres: number } | null, miles: boolean) {
    const s = `<span>${this.seen.size} of ${topics.length} seen</span>` + (next ? `<b>${esc(next.title)}</b> <span>in ${miles ? `${Math.round(next.metres / 160.9) / 10} mi` : next.metres >= 950 ? `${(next.metres / 1000).toFixed(1)} km` : `${Math.max(10, Math.round(next.metres / 10) * 10)} m`}</span>` : "<b>All stops</b>");
    if (this.nextEl.innerHTML !== s) this.nextEl.innerHTML = s;
  }
}
