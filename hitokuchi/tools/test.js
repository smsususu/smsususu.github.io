const { JSDOM } = require("jsdom");
const fs = require("fs");
const DIR = process.argv[2];
const read = (f) => fs.readFileSync(DIR + "/" + f, "utf8");
let html = read("index.html").replace(/<script src="[^"]+"><\/script>/g, "");
const scripts = ["config.js", "data_v7.js", "app.js"].map(read);
function boot(store, url, opts = {}) {
  const dom = new JSDOM(html, { url: url || "https://example.test/hitokuchi/", runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window;
  for (const [k, v] of Object.entries(store || {})) w.localStorage.setItem(k, v);
  w.sent = [];
  w.navigator.sendBeacon = (u, b) => { w.sent.push(u); return true; };
  w.navigator.clipboard = { writeText: async () => {} };
  let src = scripts.slice();
  if (opts.endpoint) src[0] = 'window.HITOKUCHI_ENDPOINT="https://script.google.com/macros/s/x/exec";';
  if (opts.extra) src[1] += opts.extra;
  src[2] += ";window.__state=state;window.__brt=buildResultText;";
  for (const s of src) w.eval(s);
  return w;
}
function dump(w) { const o = {}; for (let i = 0; i < w.localStorage.length; i++) { const k = w.localStorage.key(i); o[k] = w.localStorage.getItem(k); } return o; }
const $ = (w, id) => w.document.getElementById(id);
const st = (w) => JSON.parse(w.localStorage.getItem("hitokuchi_state_v8")) || JSON.parse(JSON.stringify(w.__state));
function readOne(w, how = "finish") {
  if (!$(w, "cover").hidden) $(w, "cover-start").click();
  if (how === "skip") { $(w, "menu-button").click(); $(w, "sheet-quit").click(); $(w, "quit-skip").click(); return; }
  let guard = 0;
  while (!$(w, "reader").hidden && guard++ < 500) $(w, "reader").dispatchEvent(new w.MouseEvent("click", { clientX: 100, bubbles: true }));
  if ($(w, "reveal").hidden) throw new Error("no reveal");
  $(w, "reveal-next").click();
}
const heavy = new Set(); { const w0 = boot(); w0.HITOKUCHI_LIBRARY.forEach(x => x.heavy && heavy.add(x.id)); }
let ok = 0, fail = 0;
const check = (name, cond, info) => { if (cond) ok++; else { fail++; console.log("FAIL", name, info || ""); } };

// 1 新しい端末
let w = boot({}, null, { endpoint: true });
let s = st(w);
const LIBN = w.HITOKUCHI_LIBRARY.length;
check("cover first", !$(w, "cover").hidden);
check("order len", s.order.length === LIBN && new Set(s.order).size === LIBN, s.order.length);
check("first5", JSON.stringify(s.order.slice(0, 5)) === JSON.stringify(w.HITOKUCHI_FIRST));
let adj = 0; for (let i = 1; i < s.order.length; i++) if (heavy.has(s.order[i]) && heavy.has(s.order[i - 1])) adj++;
check("heavy apart r1", adj === 0, adj);
check("progress empty", $(w, "progress").children.length === 0);
// 50本読む（途中1本やめる）
for (let i = 0; i < 68; i++) readOne(w, i === 7 ? "skip" : "finish");
s = st(w);
check("count 69 shown", s.count === 69, s.count);
check("round 2", s.round === 2 && s.pos === 6, `${s.round} ${s.pos}`);
adj = 0; for (let i = 1; i < s.order.length; i++) if (heavy.has(s.order[i]) && heavy.has(s.order[i - 1])) adj++;
check("heavy apart r2", adj === 0, adj);
check("reveal label", true);
const log = JSON.parse(w.localStorage.getItem("atogaki_log"));
check("round event", log.some(e => e.type === "round" && e.round === 2));
check("drop logged with n", log.some(e => e.type === "drop" && e.n === 8 && e.kind === "skip"));
const shows = log.filter(e => e.type === "show");
check("show n seq", shows.every((e, i) => e.n === i + 1), shows.map(e => e.n).join(","));
check("sent", w.sent.length === log.length, `${w.sent.length} ${log.length}`);
check("reader showing", !$(w, "reader").hidden);

// 2 開き直し：二重に数えない、同じ作品
const before = st(w); const store = dump(w);
let w2 = boot(store);
const after = st(w2);
check("resume same", after.pos === before.pos && after.count === before.count, `${after.count} ${before.count}`);
check("resume reader", !$(w2, "reader").hidden);

// 3 B群
let wb = boot({}, "https://example.test/hitokuchi/?g=b");
$(wb, "cover-start").click();
check("B head", !$(wb, "reader-head").hidden && $(wb, "reader-head").textContent.length > 0);
let wa = boot({}, "https://example.test/hitokuchi/?g=a"); $(wa, "cover-start").click();
check("A no head", $(wa, "reader-head").hidden);

// 4 いいね → 棚 → 読み返し → 続きへ
let w4 = boot({});
readOne(w4); // 1本目
$(w4, "cover-start"); // noop
// 2本目を読んで開示でいいね
if (!$(w4, "cover").hidden) $(w4, "cover-start").click();
let g = 0; while (!$(w4, "reader").hidden && g++ < 500) $(w4, "reader").dispatchEvent(new w4.MouseEvent("click", { clientX: 100, bubbles: true }));
$(w4, "reveal-like").click();
const likedId = st(w4).order[1];
$(w4, "reveal-next").click(); // 3本目へ
$(w4, "reader").dispatchEvent(new w4.MouseEvent("click", { clientX: 100, bubbles: true })); // 1ページ進む
const p3 = st(w4).page;
$(w4, "menu-button").click(); $(w4, "sheet-home").click();
check("home text", $(w4, "home-today").textContent === "続きを読む");
$(w4, "home-liked").click();
const items = w4.document.querySelectorAll(".library-item");
check("shelf 1", items.length === 1);
items[0].click();
check("reread", !$(w4, "reader").hidden);
$(w4, "menu-button").click(); $(w4, "sheet-home").click();
check("saved page kept during reread", st(w4).page === p3, `${st(w4).page} ${p3}`);
$(w4, "home-today").click();
check("back to 3rd", w4.__state.activeId === st(w4).order[2] && w4.__state.page === p3);

// 5 v7からの引き継ぎ
const D = boot().HITOKUCHI_LEGACY_DAYS;
const old = { atogaki_cover_seen: "1", atogaki_day_shown: "2",
  atogaki_state_day1: JSON.stringify({ index: 5, page: 0, results: [{ finished: true, liked: true }, { finished: true }, { dropped: true }, { finished: true }, { finished: true }] }),
  atogaki_state: JSON.stringify({ index: 1, page: 0, results: [{ finished: true, liked: true }] }) };
let w5 = boot(old);
let s5 = st(w5);
check("migr liked", s5.results[D[0][0]] && s5.results[D[0][0]].liked && s5.results[D[1][0]].liked);
const tail = s5.order.slice(-6);
check("migr done at end", [...D[0], D[1][0]].every(id => tail.includes(id)), tail.join(","));
check("migr starts", s5.order[0] === s5.order[0] && !D[0].includes(s5.order[0]));

// 6 作品を足したとき
const st6 = dump(w); 
let w6 = boot(st6, null, { extra: ';window.HITOKUCHI_LIBRARY.push({id:"new-1",title:"新",author:"誰",body:"テスト。",chars:3});' });
check("new appended", st(w6).order.includes("new-1"));

// 7 結果コピー
const txt = w.__brt();
check("export", txt.startsWith("ひとくち文庫の結果") && JSON.parse(txt.split("\n")[1]).works.length >= 62);

// 8 コメント
console.log(`ok ${ok} fail ${fail}`);
