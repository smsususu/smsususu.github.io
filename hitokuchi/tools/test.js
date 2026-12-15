const { JSDOM } = require("jsdom");
const fs = require("fs");
const DIR = process.argv[2];
const read = (f) => fs.readFileSync(DIR + "/" + f, "utf8");
const html = read("index.html").replace(/<script src="[^"]+"><\/script>/g, "");
const scripts = ["data.js", "app.js"].map(read);
function boot(store) {
  const dom = new JSDOM(html, { url: "https://example.test/hitokuchi/", runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window;
  for (const [k, v] of Object.entries(store || {})) w.localStorage.setItem(k, v);
  w.sent = [];
  w.fetch = (u, o) => { if (o && o.body) w.sent.push(JSON.parse(o.body)); return Promise.resolve({ ok: false, json: async () => ({}) }); };
  w.navigator.clipboard = { writeText: async () => {} };
  w.eval(scripts[0]); w.eval(scripts[1] + ";window.__state=state;");
  return w;
}
const dump = (w) => { const o = {}; for (let i = 0; i < w.localStorage.length; i++) { const k = w.localStorage.key(i); o[k] = w.localStorage.getItem(k); } return o; };
const $ = (w, id) => w.document.getElementById(id);
const visible = (w) => ["cover","home","library","reader","reveal"].filter((s) => !$(w, s).hidden);
let ok = 0, fail = 0;
const check = (n, c, i) => { if (c) ok++; else { fail++; console.log("FAIL", n, i === undefined ? "" : JSON.stringify(i)); } };
const tap = (w) => $(w, "reader").dispatchEvent(new w.MouseEvent("click", { clientX: 300, bubbles: true }));

// 1 初めての端末：表紙
let w = boot();
check("初回は表紙", visible(w).join() === "cover", visible(w));
$(w, "cover-start").click();
check("表紙の読む→本文", visible(w).join() === "reader", visible(w));
const first = w.__state.currentId;
if (w.__state.pages.length > 1) tap(w);
const pageMid = w.__state.page;

// 2 読みかけで開き直す：ホーム、続きを読む
let store = dump(w);
w = boot(store);
check("2回目はホーム", visible(w).join() === "home", visible(w));
check("読みかけ→続きを読む", $(w, "home-random").textContent === "続きを読む", $(w, "home-random").textContent);
check("開いただけでshowを記録しない", !w.sent.some((e) => e.event && e.event.type === "show"), w.sent.map(e=>e.event.type));
check("openは送る", w.sent.some((e) => e.event && e.event.type === "open"));
$(w, "home-random").click();
check("続きを読む→同じ作品", w.__state.currentId === first && visible(w).join() === "reader", [w.__state.currentId, first]);
check("同じページから", w.__state.page === pageMid, [w.__state.page, pageMid]);

// 3 読み終えて開き直す
let guard = 0; while (!$(w, "reader").hidden && guard++ < 500) tap(w);
check("読了→開示", visible(w).join() === "reveal");
$(w, "reveal-like").click();
store = dump(w);
w = boot(store);
check("読了後もホーム", visible(w).join() === "home");
check("読了後→ランダムに読む", $(w, "home-random").textContent === "ランダムに読む", $(w, "home-random").textContent);
check("これまでの本数", $(w, "home-stats").textContent.includes("1"), $(w, "home-stats").textContent);
check("いいね棚1本", $(w, "home-liked").textContent.includes("1本"), $(w, "home-liked").textContent);
$(w, "home-random").click();
check("新しい作品", visible(w).join() === "reader" && w.__state.currentId !== first);

// 4 メニューからホーム→ボタン表記
$(w, "menu-button").click(); $(w, "sheet-home").click();
check("メニュー→ホーム", visible(w).join() === "home");
check("読みかけ表記", $(w, "home-random").textContent === "続きを読む");
// 5 いいね棚→読み返し→ホームへ
$(w, "home-liked").click();
check("棚", visible(w).join() === "library");
w.document.querySelector(".library-item").click();
check("読み返し", visible(w).join() === "reader" && w.__state.mode === "reread");
// 6 表紙を一度見た古い端末（読みかけなし）
w = boot({ hitokuchi_cover_seen: "1" });
check("古い端末・状態なし→ホーム", visible(w).join() === "home" && $(w, "home-random").textContent === "ランダムに読む");
$(w, "home-random").click();
check("→本文", visible(w).join() === "reader");
console.log(`ok ${ok} / fail ${fail}`);
