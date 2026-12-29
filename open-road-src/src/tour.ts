import content from "./content.json";
import type { Plan } from "./world";

/* What the road shows: the company's projects, services, tools and open jobs.
   content.json is written by build-site.js from the same text as the website. */
export interface Link { label: string; url: string; primary?: boolean; external?: boolean }
export interface Logo { name: string; color: string; logo: string }
export interface Part { title: string; text?: string; bullets?: string[]; logos?: Logo[] }
export type Section = "work" | "services" | "careers" | "contact";
/* A topic is what a visitor reads. One topic can have more than one board. */
export interface Topic { id: string; section: Section; kicker: string; title: string; sub: string; accent: string; images: { src: string; alt: string }[]; parts: Part[]; links: Link[] }
export interface Item { kind: "gate" | "board" | "hq"; topic: Topic | null; accent: string; kicker: string; title: string; text: string; image?: string; bullets?: string[]; logos?: Logo[] }

const C = content, co = C.company, BLUE = "#2f6fe4", GREEN = "#12805c", PLUM = "#6b3fd0";
const DEEP: Record<string, string> = { campus: "#1f5fd0", prime: "#0b7285", silaai: "#12805c" };

export const company = co;
export const topics: Topic[] = [
  ...C.projects.map(p => ({
    id: p.id, section: "work" as const, kicker: `${p.tag} · ${p.status}`, title: p.name, sub: p.oneLine, accent: DEEP[p.id] || BLUE,
    images: [p.image, p.image2].filter((s): s is string => !!s).map((src, i) => ({ src, alt: i ? `${p.name}: another screen` : p.imageAlt })),
    parts: [{ title: "The problem", text: p.problem }, { title: "What we built", text: p.built, bullets: p.bullets }, { title: "Where it is now", text: p.now }], links: p.links as Link[],
  })),
  { id: "services", section: "services", kicker: "Services", title: "What we can build for you", sub: co.intro, accent: BLUE, images: [], parts: C.services.map(s => ({ title: s.name, text: s.text })), links: [{ label: "Start a project", url: co.contactUrl, primary: true }, { label: "All services", url: co.servicesUrl }] },
  { id: "stack", section: "services", kicker: "Tech stack", title: "The tools we build with", sub: C.stack.map(g => g.title).join(", "), accent: PLUM, images: [], parts: C.stack.map(g => ({ title: g.title, text: g.text, logos: g.items })), links: [{ label: "About us", url: co.aboutUrl }] },
  ...C.jobs.map(j => ({ id: `job-${j.id}`, section: "careers" as const, kicker: `Open position · ${j.type}`, title: j.title, sub: j.location, accent: GREEN, images: [], parts: [{ title: "The job", text: j.summary }, { title: "Where", text: `${j.location}, ${j.type.toLowerCase()}` }], links: [{ label: "Read and apply", url: j.url, primary: true }, { label: "All open positions", url: co.careersUrl }] })),
  { id: "contact", section: "contact", kicker: "Contact", title: "Let's build your project", sub: `${co.email} · ${co.phone.replace(/ /g, "\u00a0")}`, accent: BLUE, images: [], parts: [{ title: co.name, text: co.about }, { title: "Talk to us", text: `Email ${co.email} or call ${co.phone}.` }], links: [{ label: "Start a project", url: co.contactUrl, primary: true }, { label: "Email us", url: `mailto:${co.email}` }, { label: "About us", url: co.aboutUrl }] },
];
export const SECTIONS: [Section, string][] = [["work", "Our work"], ["services", "What we do"], ["careers", "Open positions"], ["contact", "Contact"]];
const topic = (id: string) => topics.find(t => t.id === id)!;
const gate = (title: string, text: string, accent = "#17366f"): Item => ({ kind: "gate", topic: null, accent, kicker: "", title, text });
const nJobs = C.jobs.length, count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/* The order along the road. */
export const items: Item[] = [
  gate(`Welcome to ${co.name.split(" ")[0]}`, co.tagline),
  gate("Our work", `${count(C.projects.length, "project")} ahead`),
  ...C.projects.flatMap((p): Item[] => {
    const t = topic(p.id), first: Item = { kind: "board", topic: t, accent: t.accent, kicker: p.tag, title: p.name, text: p.oneLine, image: p.image || undefined };
    return [first, { kind: "board", topic: t, accent: t.accent, kicker: p.status, title: p.name, text: "", bullets: p.bullets.slice(0, 3), image: p.image2 || undefined }];
  }),
  gate("What we do", "Software for your business"),
  ...[0, 3].filter(i => i < C.services.length).map((i): Item => ({ kind: "board", topic: topic("services"), accent: BLUE, kicker: "Services", title: i ? "We also do" : "We build", text: "", bullets: C.services.slice(i, i + 3).map(s => s.name) })),
  { kind: "board", topic: topic("stack"), accent: PLUM, kicker: "Tech stack", title: "The tools we build with", text: "", logos: C.stack.flatMap(g => g.items) },
  ...(nJobs ? [gate("We are hiring", `${count(nJobs, "open position")} ahead`, "#0f5a42")] : []),
  ...C.jobs.map((j): Item => ({ kind: "board", topic: topic(`job-${j.id}`), accent: GREEN, kicker: "Open position", title: j.title, text: `${j.type} · ${j.location}` })),
  { kind: "hq", topic: topic("contact"), accent: BLUE, kicker: "Contact", title: "Let's build your project", text: `${co.email}\n${co.phone}` },
];
/* Distances in road points (2 m each). */
export const plan: Plan = { first: 385, gaps: items.map((it, i) => (i && items[i - 1].kind === "gate" ? 62 : it.kind === "gate" ? 70 : it.kind === "hq" ? 115 : 98)), wide: items.map(i => i.kind === "hq"), rest: 1300 };
export const firstItemOf = (id: string) => items.findIndex(i => i.topic?.id === id);
