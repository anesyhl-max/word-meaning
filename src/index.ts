import type { DriverModule } from "@drawdy/driver-protocol";
import { WEBVIEW_HTML } from "./webview-html";

type Ann = { id: string; start: number; end: number; word: string; meaning: string };
type Seg = { key: string; annId: string; word: string; meaning: string; x: number; y: number; w: number; h: number };
type Settings = { tune: number; color: string };
type El = {
  id: string; type?: string; text?: string; x?: number; y?: number; width?: number; height?: number;
  rotation?: number; meta?: Record<string, unknown>;
  textLines?: { text: string; start: number; end: number; y: number; height: number }[];
};

const ICON =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 14 12 3l5 11M9 10h6"/><path d="M3 20c2-2 3 2 5 0s3 2 5 0 3 2 5 0 2 1 3 0"/></svg>';
const PROPS = ["type", "text", "textLines", "x", "y", "width", "height", "meta", "rotation"];

let D: { manifest: any; issue: (r: any) => Promise<any>; generateId: () => string; styling: any } | null = null;
let rid = 0;
let settings: Settings = { tune: 1, color: "#6c5ce7" };
let byId = new Map<string, El>();
let segs: Seg[] = [];
let shown = new Set<string>();
let tipFor: string | null = null;
let selectedId: string | null = null;
let running = false, pending = false, needFull = false;
const buttonId = () => D!.manifest.driverId + ":btn";
const webviewId = () => D!.manifest.driverId + ":webview";
const cmd = (req: any): Promise<any> =>
  D!.issue({ ...req, driverId: D!.manifest.driverId, requestId: String(rid++) });
const val = (r: any) => (r && r.res && r.res.error === undefined ? r.res.value : undefined);

function cssVars(styling: any): string {
  return Object.entries(styling || {})
    .filter(([, v]) => typeof v === "string")
    .map(([k, v]) =>
      k === "theme" ? "color-scheme: " + v + ";" : "--drawdy-" + k.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase()) + ": " + v + ";")
    .join("");
}
function post(message: unknown) {
  if (D) void cmd({ type: "command:webview:post-message", req: { webviewDomId: webviewId(), message } });
}

// ---- text geometry (approximate: Drawdy gives line positions but not per-glyph x) ----
const NARROW = "iljtfI.,;:'|!()[]";
const WIDE = "mwMW@";
function cw(ch: string): number {
  if (ch === " ") return 0.5;
  if (NARROW.includes(ch)) return 0.45;
  if (WIDE.includes(ch)) return 1.5;
  if (ch >= "A" && ch <= "Z") return 1.2;
  return 1;
}
const weigh = (s: string) => { let t = 0; for (const ch of s) t += cw(ch); return t; };

function tokens(text: string) {
  const out: { w: string; s: number; e: number }[] = [];
  const re = /[\p{L}\p{N}][\p{L}\p{N}'\u2019\-]*/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) out.push({ w: m[0], s: m.index, e: m.index + m[0].length });
  return out;
}
function annsOf(el: El): Ann[] {
  const a = el.meta && (el.meta as any).wordMeanings;
  return Array.isArray(a) ? (a as Ann[]) : [];
}
// If the text was edited, find the phrase again (nearest to its old position).
function resolve(text: string, a: Ann): { s: number; e: number } | null {
  if (text.slice(a.start, a.end) === a.word) return { s: a.start, e: a.end };
  let best = -1, i = text.indexOf(a.word);
  while (i !== -1) { if (best < 0 || Math.abs(i - a.start) < Math.abs(best - a.start)) best = i; i = text.indexOf(a.word, i + 1); }
  return best < 0 ? null : { s: best, e: best + a.word.length };
}
function buildSegs(el: El, anns: Ann[]): Seg[] {
  const text = el.text ?? "";
  const ex = el.x ?? 0, ey = el.y ?? 0, ew = el.width ?? 0;
  let lines = el.textLines && el.textLines.length ? el.textLines : null;
  if (!lines) lines = [{ text, start: 0, end: text.length, y: 0, height: el.height ?? 20 }];
  const lh = lines[0].height || 20;
  const maxW = Math.max(1, ...lines.map((l) => weigh(l.text.trimEnd())));
  const u1 = ew / maxW, u2 = (lh / 1.25) * 0.52;
  const unit = (u1 >= 0.75 * u2 && u1 <= 1.5 * u2 ? u1 : u2) * settings.tune;
  const out: Seg[] = [];
  for (const a of anns) {
    const r = resolve(text, a);
    if (!r) continue;
    lines.forEach((l, i) => {
      const s = Math.max(r.s, l.start), e = Math.min(r.e, l.end);
      if (e <= s) return;
      const pre = l.text.slice(0, s - l.start), part = l.text.slice(s - l.start, e - l.start).trimEnd();
      if (!part) return;
      out.push({
        key: a.id + ":" + i, annId: a.id, word: a.word, meaning: a.meaning,
        x: ex + weigh(pre) * unit, y: ey + l.y, w: weigh(part) * unit, h: l.height,
      });
    });
  }
  return out;
}

// ---- loading + drawing ----
async function load() {
  const v = val(await cmd({ type: "command:scene:get-drawdy-elements", req: { properties: PROPS } }));
  const list: El[] = (v && v.drawdyElements) || [];
  byId = new Map(list.map((e) => [e.id, e]));
  segs = [];
  for (const el of list) {
    if (el.type !== "text" || (el.rotation && Math.abs(el.rotation) > 0.001)) continue;
    const a = annsOf(el);
    if (a.length) segs.push(...buildSegs(el, a));
  }
  postState();
}
async function place() {
  const keep = new Set<string>();
  if (segs.length) {
    const p0 = val(await cmd({ type: "command:camera:canvas-to-screen", req: { x: 0, y: 0 } }));
    const p1 = val(await cmd({ type: "command:camera:canvas-to-screen", req: { x: 1000, y: 0 } }));
    const vp = val(await cmd({ type: "command:camera:get-viewport-rect" }));
    if (p0 && p1) {
      const k = (p1.x - p0.x) / 1000;
      const th = Math.max(2, 2.2 * k);
      await Promise.all(
        segs.map(async (s) => {
          const r = vp && vp.rect;
          if (r && (s.x > r.x + r.width || s.x + s.w < r.x || s.y > r.y + r.height || s.y + s.h < r.y)) return;
          const id = D!.manifest.driverId + ":ul:" + s.key;
          keep.add(id);
          await cmd({
            type: "command:dom:upsert-floating-element",
            req: {
              domId: id,
              position: { x: p0.x + s.x * k, y: p0.y + (s.y + s.h * 0.93) * k },
              schema: { type: "box", styles: { width: [Math.max(2, s.w * k), "px"], height: [th, "px"], backgroundColor: settings.color, borderRadius: [th / 2, "px"], pointerEvents: "none" } },
            },
          });
        }),
      );
    }
  }
  for (const id of shown) if (!keep.has(id)) void cmd({ type: "command:dom:remove-floating-element", req: { domId: id } });
  shown = keep;
}
async function refresh(full: boolean) {
  if (!D) return;
  if (full) needFull = true;
  if (running) { pending = true; return; }
  running = true;
  try {
    do {
      pending = false;
      if (needFull) { needFull = false; await load(); }
      await place();
    } while (pending);
  } catch { /* ignore, next event retries */ }
  running = false;
}

// ---- hover tooltip ----
async function hover(cx: number, cy: number, dx: number, dy: number) {
  const hit = segs.find((s) => cx >= s.x - 2 && cx <= s.x + s.w + 2 && cy >= s.y && cy <= s.y + s.h + 4);
  const tipId = D!.manifest.driverId + ":tip";
  if (!hit) {
    if (tipFor) { tipFor = null; void cmd({ type: "command:dom:remove-floating-element", req: { domId: tipId } }); }
    return;
  }
  if (tipFor === hit.annId) return;
  tipFor = hit.annId;
  const width = Math.min(280, Math.max(110, hit.meaning.length * 7 + 28));
  await cmd({
    type: "command:dom:upsert-floating-element",
    req: {
      domId: tipId,
      position: { x: dx + 14, y: dy + 18 },
      schema: {
        type: "column",
        styles: { width: [width, "px"], padding: [9, "px"], backgroundColor: "#1f1d2b", borderRadius: [8, "px"], pointerEvents: "none", gap: 3 },
        children: [
          { type: "text", child: hit.word, styles: { color: "#b8b0ff", fontSize: [11, "px"], fontWeight: "semibold" } },
          { type: "text", child: hit.meaning, styles: { color: "#ffffff", fontSize: [13, "px"] } },
        ],
      },
    },
  });
}

// ---- panel state ----
function postState() {
  const el = selectedId ? byId.get(selectedId) : undefined;
  if (el && el.type === "text" && el.text) {
    post({ type: "state", settings, sel: { elementId: el.id, text: el.text, tokens: tokens(el.text) },
      anns: annsOf(el).map((a) => ({ id: a.id, word: a.word, meaning: a.meaning, start: a.start, end: a.end })) });
  } else post({ type: "state", settings, sel: null, anns: [] });
}
async function onSelect(ids: string[]) {
  selectedId = ids.length === 1 ? ids[0] : null;
  if (selectedId && !byId.has(selectedId)) await load();
  postState();
}
async function writeAnns(elementId: string, anns: Ann[]) {
  await cmd({ type: "command:scene:update-drawdy-elements", req: { updates: [{ drawdyElementId: elementId, properties: { meta: { wordMeanings: anns } } }] } });
  await refresh(true);
}
async function onPanel(m: any) {
  if (!m || typeof m !== "object") return;
  if (m.type === "ready") { post({ type: "styling", css: cssVars(D!.styling) }); await load(); postState(); return; }
  if (m.type === "add") {
    const el = byId.get(m.elementId);
    if (!el || !el.text || typeof m.meaning !== "string") return;
    const word = el.text.slice(m.start, m.end);
    if (!word.trim()) return;
    await writeAnns(el.id, [...annsOf(el), { id: D!.generateId(), start: m.start, end: m.end, word, meaning: m.meaning }]);
  } else if (m.type === "remove") {
    const el = byId.get(m.elementId);
    if (el) await writeAnns(el.id, annsOf(el).filter((a) => a.id !== m.id));
  } else if (m.type === "settings") {
    settings = { tune: Number(m.tune) || 1, color: typeof m.color === "string" ? m.color : settings.color };
    void cmd({ type: "command:kv-storage:set", req: { key: "wm-settings", payload: settings } });
    await load();
    await refresh(false);
  }
}

export const activate: DriverModule["activate"] = async ({ manifest, issueCommand, styling, generateId }) => {
  D = { manifest, issue: issueCommand as any, generateId, styling };
  try {
    const got = val(await cmd({ type: "command:kv-storage:get", req: { key: "wm-settings" } }));
    const g = got && got.got;
    if (g && typeof g.tune === "number" && typeof g.color === "string") settings = { tune: g.tune, color: g.color };
  } catch { /* defaults */ }

  await cmd({ type: "command:dom:create-action-button", req: { domElementId: buttonId(), svg: ICON } });
  const sub = (type: string, req?: any) => cmd(req === undefined ? { type } : { type, req });
  await sub("subscription:dom:element-clicked", { domElementId: buttonId() });
  await sub("subscription:dom:theme-changed");
  await sub("subscription:webview:message", { webviewDomId: webviewId() });
  for (const t of ["added", "removed", "replaced", "updated"]) await sub("subscription:scene:elements-" + t, { properties: PROPS });
  await sub("subscription:camera:moved-rapid");
  await sub("subscription:scene:pointer-position");
  await sub("subscription:scene:drawdy-element-selection");
  await refresh(true);
};

export const onEvent: DriverModule["onEvent"] = async (e: any) => {
  if (!D) return;
  switch (e.type) {
    case "subscription:dom:theme-changed":
      D.styling = e.body.styling; post({ type: "styling", css: cssVars(D.styling) }); return;
    case "subscription:dom:element-clicked":
      if (e.body.domElementId !== buttonId()) return;
      await cmd({ type: "command:webview:create", req: { webviewDomId: webviewId(), htmlContent: WEBVIEW_HTML.replace("/*__DRAWDY_STYLING__*/", cssVars(D.styling)), keepStateWhenClosed: true } });
      return;
    case "subscription:webview:message":
      if (e.body.webviewDomId === webviewId()) await onPanel(e.body.message);
      return;
    case "subscription:scene:elements-added":
    case "subscription:scene:elements-removed":
    case "subscription:scene:elements-replaced":
    case "subscription:scene:elements-updated":
      await refresh(true); return;
    case "subscription:camera:moved-rapid":
      await refresh(false); return;
    case "subscription:scene:pointer-position":
      await hover(e.body.position.canvasSpace.x, e.body.position.canvasSpace.y, e.body.position.domSpace.x, e.body.position.domSpace.y); return;
    case "subscription:scene:drawdy-element-selection":
      await onSelect(e.body.drawdyElementIds || []); return;
    default: return;
  }
};
