// NOTE: this is a TS template literal. No backticks or dollar-brace inside.
export const WEBVIEW_HTML = `<!doctype html>
<html><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style id="styling">:root{/*__DRAWDY_STYLING__*/}</style>
<style>
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; }
body { font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; font-size: 13px;
  background: var(--drawdy-background, #fff); color: var(--drawdy-foreground, #111);
  padding: 12px; overflow-y: auto; }
h1 { font-size: 14px; margin: 0 0 4px; }
h2 { font-size: 11px; text-transform: uppercase; letter-spacing: .05em; opacity: .6; margin: 16px 0 6px; }
p.hint { margin: 0; opacity: .65; line-height: 1.4; }
.chips { display: flex; flex-wrap: wrap; gap: 4px; }
.chip { border: 1px solid var(--drawdy-border, #ddd); background: transparent; color: inherit;
  border-radius: 8px; padding: 3px 8px; font: inherit; cursor: pointer; }
.chip:hover { background: rgb(128 128 128 / .15); }
.chip.on { background: #6c5ce7; border-color: #6c5ce7; color: #fff; }
.chip.has { text-decoration: underline wavy #6c5ce7; text-underline-offset: 3px; }
textarea { width: 100%; min-height: 64px; margin-top: 8px; padding: 8px; font: inherit; color: inherit;
  background: transparent; border: 1px solid var(--drawdy-border, #ddd); border-radius: 10px; resize: vertical; }
button.add { margin-top: 6px; width: 100%; height: 34px; border: 0; border-radius: 10px; font: inherit;
  font-weight: 600; background: #6c5ce7; color: #fff; cursor: pointer; }
button.add:disabled { opacity: .35; cursor: default; }
.item { display: flex; gap: 8px; align-items: flex-start; padding: 6px 0; border-bottom: 1px solid var(--drawdy-border, #ddd); }
.item b { text-decoration: underline wavy #6c5ce7; text-underline-offset: 3px; }
.item span.m { opacity: .8; flex: 1; }
.item button { border: 0; background: transparent; color: inherit; cursor: pointer; opacity: .6; font-size: 15px; }
.row { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
.row input[type=range] { flex: 1; }
[hidden] { display: none !important; }
</style></head>
<body>
<h1>Word Meaning</h1>
<p class="hint" id="empty">Select one text element on the board, then pick a word (Shift+click another word to pick a phrase).</p>
<div id="main" hidden>
  <h2>1. Pick the word</h2>
  <div class="chips" id="chips"></div>
  <h2>2. Write its meaning</h2>
  <textarea id="meaning" placeholder="Type the meaning here..."></textarea>
  <button class="add" id="add" disabled>Add meaning</button>
  <h2>Meanings on this text</h2>
  <div id="list"></div>
</div>
<h2>Settings</h2>
<div class="row"><span>Underline colour</span><input type="color" id="color" value="#6c5ce7" /></div>
<div class="row"><span>Position fix</span><input type="range" id="tune" min="0.7" max="1.3" step="0.01" value="1" /></div>
<p class="hint" style="margin-top:4px">If underlines drift to the right or left of the word on long lines, nudge the slider.</p>
<script>
var api = acquireDrawdyApi();
var st = { sel: null, anns: [], settings: { tune: 1, color: "#6c5ce7" } };
var a = -1, b = -1;
var $ = function (id) { return document.getElementById(id); };
function renderChips() {
  var box = $("chips"); box.innerHTML = "";
  if (!st.sel) return;
  var lo = Math.min(a, b), hi = Math.max(a, b);
  st.sel.tokens.forEach(function (t, i) {
    var el = document.createElement("button");
    el.className = "chip" + (a >= 0 && i >= lo && i <= hi ? " on" : "");
    var has = st.anns.some(function (x) { return x.start < t.e && x.end > t.s; });
    if (has) el.className += " has";
    el.textContent = t.w;
    el.onclick = function (ev) {
      if (ev.shiftKey && a >= 0) { b = i; } else { a = i; b = i; }
      renderChips(); upd();
    };
    box.appendChild(el);
  });
}
function renderList() {
  var box = $("list"); box.innerHTML = "";
  if (!st.anns.length) { var p = document.createElement("p"); p.className = "hint"; p.textContent = "None yet."; box.appendChild(p); return; }
  st.anns.forEach(function (x) {
    var row = document.createElement("div"); row.className = "item";
    var w = document.createElement("b"); w.textContent = x.word;
    var m = document.createElement("span"); m.className = "m"; m.textContent = x.meaning;
    var d = document.createElement("button"); d.textContent = "\\u00d7"; d.title = "Remove";
    d.onclick = function () { api.postMessage({ type: "remove", elementId: st.sel.elementId, id: x.id }); };
    row.appendChild(w); row.appendChild(m); row.appendChild(d); box.appendChild(row);
  });
}
function upd() { $("add").disabled = !(a >= 0 && $("meaning").value.trim()); }
function render() {
  $("empty").hidden = !!st.sel; $("main").hidden = !st.sel;
  if (st.sel && a >= st.sel.tokens.length) { a = -1; b = -1; }
  renderChips(); renderList(); upd();
  $("color").value = st.settings.color; $("tune").value = st.settings.tune;
}
$("meaning").oninput = upd;
$("meaning").onkeydown = function (e) { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) $("add").click(); };
$("add").onclick = function () {
  var lo = Math.min(a, b), hi = Math.max(a, b), t = st.sel.tokens;
  api.postMessage({ type: "add", elementId: st.sel.elementId, start: t[lo].s, end: t[hi].e, meaning: $("meaning").value.trim() });
  $("meaning").value = ""; a = -1; b = -1; renderChips(); upd();
};
function sendSettings() { api.postMessage({ type: "settings", color: $("color").value, tune: parseFloat($("tune").value) }); }
$("color").onchange = sendSettings; $("tune").onchange = sendSettings;
api.onMessage(function (m) {
  if (!m || typeof m !== "object") return;
  if (m.type === "styling") { document.getElementById("styling").textContent = ":root{" + m.css + "}"; }
  if (m.type === "state") {
    var changed = !st.sel || !m.sel || st.sel.elementId !== m.sel.elementId || st.sel.text !== m.sel.text;
    st = { sel: m.sel, anns: m.anns, settings: m.settings };
    if (changed) { a = -1; b = -1; }
    render();
  }
});
api.postMessage({ type: "ready" });
</script></body></html>`;
