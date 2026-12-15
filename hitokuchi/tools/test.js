const { JSDOM } = require("jsdom");
const fs = require("fs");
const DIR = process.argv[2];
const read = (f) => fs.readFileSync(DIR + "/" + f, "utf8");
const html = read("index.html").replace(/<script src="[^"]+"><\/script>/g, "");
const scripts = ["data.js", "app.js"].map(read);
function boot(store, tweak) {
  const dom = new JSDOM(html, { url: "https://example.test/hitokuchi/", runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window;
  for (const [k, v] of Object.entries(store || {})) w.localStorage.setItem(k, v);
  w.sent = [];
  w.fetch = (u, o) => { if (o && o.body) w.sent.push(JSON.parse(o.body)); return Promise.resolve({ ok: false, json: async () => ({}) }); };
  w.navigator.clipboard = { writeText: async () => {} };
  w.HTMLElement.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 800, right: 400, bottom: 800 });
  w.eval(scripts[0]); if (tweak) tweak(w.ATOGAKI_WORKS); w.eval(scripts[1] + ";window.__state=state;window.__split=splitIntoPages;window.__toast=showToast;");
  return w;
}
const dump = (w) => { const o = {}; for (let i = 0; i < w.localStorage.length; i++) { const k = w.localStorage.key(i); o[k] = w.localStorage.getItem(k); } return o; };
const $ = (w, id) => w.document.getElementById(id);
const visible = (w) => ["home","stats","library","reader","reveal"].filter((s) => !$(w, s).hidden);
let ok = 0, fail = 0;
const check = (n, c, i) => { if (c) ok++; else { fail++; console.log("FAIL", n, i === undefined ? "" : JSON.stringify(i)); } };
// メニューから棚を開いて件数を数える（ホームに戻る）
const shelfCount = (w, kind) => { $(w, "menu-button").click(); $(w, kind === "liked" ? "sheet-liked" : "sheet-history").click(); const n = w.document.querySelectorAll("#library-list .library-item").length; $(w, "library-back").click(); return n; };
// 縦書き：左側のタップで次へ、右端のタップで前へ
const tap = (w) => $(w, "reader").dispatchEvent(new w.MouseEvent("click", { clientX: 100, bubbles: true }));
const tapRight = (w) => $(w, "reader").dispatchEvent(new w.MouseEvent("click", { clientX: 380, bubbles: true }));

// 1 初めての端末：表紙
let w = boot();
check("初回もホーム", visible(w).join() === "home" && !$(w, "cover"), visible(w));
check("初回：ボタンは「読む」", $(w, "home-random").textContent === "読む", $(w, "home-random").textContent);
check("初回：日付あり、説明と案内なし", !$(w, "home").textContent.includes("読み終えたときだけ") && $(w, "home-date").textContent.includes("年") && !$(w, "home-help") && !$(w, "home-lead"));
check("ホームに棚のボタンなし", !$(w, "home-liked") && !$(w, "home-history") && !$(w, "home-stats"));
check("縦書きの題字", $(w, "home").querySelector(".home-spine-text").textContent === "ひとくち文庫");
check("今日のひとことなし", !$(w, "home-quote") && !$(w, "home").textContent.includes("今日のひとこと"));
check("メニューの一番上が検索欄", $(w, "sheet").firstElementChild === $(w, "sheet-search") && $(w, "search-input").placeholder.includes("作者"));
check("メニューに棚と足あと", !!$(w, "sheet-liked") && !!$(w, "sheet-history") && !!$(w, "sheet-stats"));
check("メニューに表紙なし", !$(w, "sheet-cover"));
$(w, "home-random").click();
check("読む→本文", visible(w).join() === "reader", visible(w));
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
check("読了後→読む", $(w, "home-random").textContent === "読む", $(w, "home-random").textContent);
$(w, "menu-button").click(); $(w, "sheet-stats").click();
check("足あと", visible(w).join() === "stats" && $(w, "stats-total").textContent === "1" && $(w, "stats-week").textContent === "1" && $(w, "stats-streak").textContent === "1", [$(w, "stats-total").textContent, $(w, "stats-week").textContent, $(w, "stats-streak").textContent]);
$(w, "stats-back").click();
check("いいね棚1本", shelfCount(w, "liked") === 1);
$(w, "home-random").click();
check("新しい作品", visible(w).join() === "reader" && w.__state.currentId !== first);

// 4 メニューからホーム→ボタン表記
$(w, "menu-button").click(); $(w, "sheet-home").click();
check("メニュー→ホーム", visible(w).join() === "home");
check("読みかけ表記", $(w, "home-random").textContent === "続きを読む");
// 5 いいね棚→読み返し→ホームへ
$(w, "menu-button").click(); $(w, "sheet-liked").click();
check("棚", visible(w).join() === "library");
w.document.querySelector(".library-item").click();
check("読み返し", visible(w).join() === "reader" && w.__state.mode === "reread");
// 6 表紙を一度見た古い端末（読みかけなし）
w = boot({ hitokuchi_cover_seen: "1" });
check("古い端末・状態なし→ホーム", visible(w).join() === "home" && $(w, "home-random").textContent === "読む");
$(w, "home-random").click();
check("→本文", visible(w).join() === "reader");
// 7 読書履歴・いいねだけ・結果コピーなし（2026-12-15）
w = boot(store);
check("履歴1本", shelfCount(w, "history") === 1);
check("ホームに作品名を出さない", !$(w, "home").textContent.includes(w.ATOGAKI_WORKS.find((x) => x.id === first).title) && !$(w, "home").querySelector(".library-item"));
$(w, "menu-button").click(); $(w, "sheet-liked").click();
check("いいねの棚", visible(w).join() === "library" && $(w, "library-heading").textContent === "いいねした話" && w.document.querySelectorAll(".library-item").length === 1);
w = boot(store);
check("保存ボタンなし", !$(w, "reveal-save") && !$(w, "home-saved"));
check("結果をコピーなし", !$(w, "sheet-copy") && !w.document.body.textContent.includes("結果をコピー"));
$(w, "menu-button").click(); $(w, "sheet-history").click();
check("履歴の棚", visible(w).join() === "library" && $(w, "library-heading").textContent === "読書履歴");
w.document.querySelector(".library-item").click();
check("履歴から読み返し", visible(w).join() === "reader" && w.__state.mode === "reread" && w.__state.currentId === first);
// やめた作品：作者を見て次へは履歴に入り、見ずに次へは入らない
w = boot();
$(w, "home-random").click();
const a1 = w.__state.currentId;
$(w, "menu-button").click(); $(w, "sheet-quit").click(); $(w, "quit-skip").click();
const a2 = w.__state.currentId;
$(w, "menu-button").click(); $(w, "sheet-quit").click(); $(w, "quit-reveal").click();
check("見ずに次へは履歴に入らない", !w.__state.history.some((h) => h.id === a1));
check("作者を見て次へは履歴に入る", w.__state.history[0] && w.__state.history[0].id === a2);
// 前の版の端末：保存した作品はいいねに、読み終えた作品は履歴に
const ids = w.ATOGAKI_WORKS.slice(0, 3).map((x) => x.id);
const old = { shelf: { [ids[0]]: { saved: true, finished: true }, [ids[1]]: { likes: 2, liked: true, finished: true }, [ids[2]]: { dropped: true } }, readCount: 3, bag: [] };
w = boot({ hitokuchi_cover_seen: "1", hitokuchi_state_v2: JSON.stringify(old) });
check("旧保存→いいねに含む", shelfCount(w, "liked") === 2);
check("旧読了→履歴", shelfCount(w, "history") === 2);
check("旧連打→1回に", w.__state.shelf[ids[1]].likes === 1 && w.__state.shelf[ids[1]].likeSent === true, w.__state.shelf[ids[1]]);
// 検索：作品名でも作者名でも同じ欄で（2026-12-15）
w = boot({ hitokuchi_cover_seen: "1" });
const search = (q) => { $(w, "menu-button").click(); $(w, "search-input").value = q; $(w, "sheet-search").dispatchEvent(new w.Event("submit", { cancelable: true })); return [...w.document.querySelectorAll("#library-list .library-item")]; };
const sw = w.ATOGAKI_WORKS.find((x) => x.title.length >= 3);
let hits = search(sw.title);
check("検索：作品名", visible(w).join() === "library" && hits.some((b) => b.textContent.includes(sw.title)) && $(w, "library-heading").textContent.includes(sw.title), [sw.title, hits.length]);
const byAuthor = w.ATOGAKI_WORKS.filter((x) => x.author === sw.author).length;
hits = search(sw.author);
check("検索：作者名（同じ欄）", $(w, "library-page-info").textContent.endsWith(" / " + Math.ceil(byAuthor / 6)) && hits.every((b) => b.textContent.includes(sw.author)), [sw.author, byAuthor]);
hits = search(sw.author.slice(0, 1) + " " + sw.title.slice(0, 2));
check("検索：空白で区切って両方", hits.some((b) => b.textContent.includes(sw.title)));
hits = search("ぜったいにないことば");
check("検索：見つからない", hits.length === 0 && $(w, "library-list").textContent.includes("見つかりませんでした"));
hits = search(sw.title); const pickTitle = hits[0].querySelector(".library-item-title").textContent;
w.sent.length = 0; hits[0].click();
check("検索→その作品を読む", visible(w).join() === "reader" && w.__state.mode === "search" && w.ATOGAKI_WORKS.find((x) => x.id === w.__state.currentId).title === pickTitle, [w.__state.mode, pickTitle]);
guard = 0; while (!$(w, "reader").hidden && guard++ < 500) tap(w);
check("検索から読み終える→履歴に入り、ホームへ戻るボタン", visible(w).join() === "reveal" && w.__state.history[0].id === w.__state.currentId && w.__state.readCount === 1 && $(w, "reveal-next").textContent === "ホームに戻る");
check("検索から読んだ話は記録に送らない", !w.sent.some((e) => e.event && (e.event.type === "show" || e.event.type === "finish")), w.sent.map((e) => e.event && e.event.type));
// 読み仮名：「｜親字《よみ》」は <ruby> で出し、字数や送る記録には読み仮名を入れない
w = boot({ hitokuchi_cover_seen: "1" }, (ws) => { const x = ws[0]; x.body = "一人の｜下人《げにん》が、｜羅生門《らしょうもん》の下で雨やみを待っていた。<b>字</b>はそのまま。" + x.body; ws.length = 1; });
w.sent.length = 0; $(w, "home-random").click();
const rubies = [...$(w, "page-text").querySelectorAll("ruby")];
check("読み仮名を ruby で出す", rubies.length === 2 && rubies[0].querySelector("rt").textContent === "げにん" && rubies[0].firstChild.textContent === "下人" && !$(w, "page-text").textContent.includes("｜") && !$(w, "page-text").textContent.includes("《"), rubies.map((r) => r.outerHTML));
tap(w);
check("本文はHTMLとして読まない", !$(w, "page-text").querySelector("b") && $(w, "page-text").textContent.includes("<b>字</b>"), $(w, "page-text").textContent.slice(0, 80));
const showEv = w.sent.find((e) => e.event && e.event.type === "show");
check("記録の字数は読み仮名を除く", showEv && showEv.event.chars === w.ATOGAKI_WORKS[0].body.replace(/｜([^《]*)《[^》]*》/g, "$1").length, showEv && showEv.event);
// 8 いいねは押す／外す、回数表示なし、本文へは左タップ（2026-12-15）
w = boot({ hitokuchi_cover_seen: "1" });
$(w, "home-random").click();
guard = 0; while (!$(w, "reader").hidden && guard++ < 500) tap(w);
check("開示へ", visible(w).join() === "reveal");
check("回数表示なし", !$(w, "reveal").textContent.includes("/10") && !$(w, "reveal-back"));
check("感想画面に進み具合の線なし", $(w, "progress").children.length === 0);
check("底本は畳んだリンク", !$(w, "reveal-footer").hidden ? $(w, "reveal-footer").textContent === "底本・出典" : true, $(w, "reveal-footer").textContent);
const wReveal = w;
const sent = [];
w.fetch = (u, o) => { if (o && o.body) sent.push(JSON.parse(o.body)); return Promise.resolve({ ok: false }); };
const like = $(w, "reveal-like"), cid = w.__state.currentId;
like.click();
check("いいねで付く", w.__state.shelf[cid].likes === 1 && like.getAttribute("aria-pressed") === "true" && like.classList.contains("selected"));
like.click();
check("もう一度で外れる", w.__state.shelf[cid].likes === 0 && like.getAttribute("aria-pressed") === "false");
like.click();
const kinds = sent.filter((b) => b.kind === "log").map((b) => b.event.type + (b.event.n ? ":" + b.event.n : ""));
check("likeは1回だけ送る", kinds.filter((k) => k.startsWith("like")).join() === "like:1" && kinds.includes("unlike") && kinds.includes("relike"), kinds);
const clickAt = (x) => $(w, "reveal").dispatchEvent(new w.MouseEvent("click", { bubbles: true, clientX: x }));
w.HTMLElement.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 800, right: 400, bottom: 800 });
clickAt(100);
check("左タップでは戻らない", visible(w).join() === "reveal");
clickAt(380);
check("右タップで本文へ", visible(w).join() === "reader" && $(w, "progress").children.length > 0);
// 11 縦書きのページ割り：測れる環境を模して、はみ出さない・文を失わない・読み仮名を割らない（2026-12-15）
{
  const v = boot({ hitokuchi_cover_seen: "1" }, (ws) => {
    const x = ws[0];
    x.body = "あ".repeat(700) + "。" + "一人の｜下人《げにん》が待っていた。".repeat(40) + "おわり。";
    ws.length = 1;
  });
  const colChars = 30, colW = 36, plain = (t) => t.replace(/｜([^《]*)《[^》]*》/g, "$1").replace(/\n/g, "");
  Object.defineProperty(v.HTMLElement.prototype, "offsetHeight", { configurable: true, get() { return 600; } });
  Object.defineProperty(v.HTMLElement.prototype, "offsetWidth", { configurable: true, get() { return Math.ceil(plain(this.textContent).length / colChars) * colW; } });
  Object.defineProperty(v.document.getElementById("app"), "clientWidth", { configurable: true, get() { return 400; } });
  Object.defineProperty(v.document.getElementById("app"), "clientHeight", { configurable: true, get() { return 800; } });
  const body = v.ATOGAKI_WORKS[0].body, pages = v.__split(body), limit = 400 - 64;
  const width = (t) => Math.ceil(plain(t).length / colChars) * colW;
  check("縦書き：どのページも幅に収まる", pages.every((p) => width(p) <= limit), pages.map(width));
  check("縦書き：割っても本文は欠けない", pages.join("") === body, [pages.join("").length, body.length]);
  check("縦書き：長い1文は割る", pages.length >= 4 && plain(pages[0]).length <= 9 * colChars, pages.map((p) => plain(p).length));
  check("縦書き：読み仮名の語は割らない", pages.every((p) => !/｜[^《]*$/.test(p) && !/^[^｜]*《/.test(p)));
  check("縦書き：最後のページに「了」の余白", width(pages[pages.length - 1] + "\n\n—了—") <= limit);
  // 右端タップで前のページ、左矢印で次
  v.document.querySelector("#home-random").click();
  tap(v); const p1 = v.__state.page; tapRight(v);
  check("縦書き：左で次・右で前", p1 === 1 && v.__state.page === 0, [p1, v.__state.page]);
  v.document.dispatchEvent(new v.KeyboardEvent("keydown", { key: "ArrowLeft" }));
  check("縦書き：左矢印で次", v.__state.page === 1);
  // スワイプ（2026-12-16）：指を右へ払うと次、左へ払うと前。短い動き・縦の動きはめくらない
  const swipe = (x0, y0, x1, y1) => { const r = $(v, "reader");
    r.dispatchEvent(new v.MouseEvent("pointerdown", { clientX: x0, clientY: y0, bubbles: true }));
    r.dispatchEvent(new v.MouseEvent("pointerup", { clientX: x1, clientY: y1, bubbles: true })); };
  swipe(100, 400, 260, 410); const s1 = v.__state.page;
  swipe(300, 400, 120, 395); const s2 = v.__state.page;
  check("スワイプ：右へで次・左へで前", s1 === 2 && s2 === 1, [s1, s2]);
  swipe(200, 400, 225, 400); swipe(200, 200, 260, 500);
  check("スワイプ：短い動き・縦の動きではめくらない", v.__state.page === 1, v.__state.page);
  swipe(100, 400, 260, 400); tap(v);
  check("スワイプ：直後のクリックで二重に進まない", v.__state.page === 2, v.__state.page);
  const css = require("fs").readFileSync(DIR + "/style.css", "utf8");
  check("スワイプ：本文は横の動きをブラウザに渡さない", /#reader \{[^}]*touch-action: pan-y pinch-zoom/.test(css) && /#reader \{[^}]*user-select: none/.test(css));
}
check("縦書きの指定", /\.page-text \{[^}]*writing-mode: vertical-rl/.test(require("fs").readFileSync(DIR + "/style.css", "utf8")));
// 12 読み仮名入りのデータ（青空文庫の原文のルビだけ。2026-12-15）
{
  const v = boot({ hitokuchi_cover_seen: "1" });
  const ws = v.ATOGAKI_WORKS, strip = (t) => t.replace(/｜([^《]*)《[^》]*》/g, "$1");
  check("読み仮名：343本そろう", ws.length === 343);
  check("読み仮名：付いている作品がある", ws.filter((x) => /｜[^《]+《[^》]+》/.test(x.body)).length > 100);
  check("読み仮名：外すと記号が残らない", ws.every((x) => !/[｜《》]/.test(strip(x.body))));
  check("読み仮名：字数は読み仮名を除いた数", ws.every((x) => Math.abs(x.chars - strip(x.body).replace(/\s/g, "").length) <= 0), ws.filter((x) => x.chars !== strip(x.body).replace(/\s/g, "").length).map((x) => x.id).slice(0, 3));
  const r = ws.find((x) => /｜/.test(x.body));
  v.__state.bag = [r.id]; v.document.querySelector("#home-random").click();
  let found = false, g = 0;
  while (!$(v, "reader").hidden && g++ < 200) { if ($(v, "page-text").querySelector("ruby rt")) { found = true; break; } tap(v); }
  check("読み仮名：本文に ruby で出る", found && !$(v, "page-text").textContent.includes("《"));
  const k = boot({ hitokuchi_cover_seen: "1" }), kw = k.ATOGAKI_WORKS.find((x) => /^[^。]*／＼/.test(x.body));
  k.__state.bag = [kw.id]; k.document.querySelector("#home-random").click();
  check("繰り返し記号は縦書き用で出す", $(k, "page-text").textContent.includes("〳〵") && !$(k, "page-text").textContent.includes("／＼"), $(k, "page-text").textContent.slice(0, 40));
}
// 13 読み切りだけにした（2026-12-15。続き物・前書き類など32本を外した）
{
  const gone = ["aozora-001554", "aozora-048265", "aozora-042357", "aozora-003707"]; // 懐古談09・私の生活・グッド・バイ作者の言葉・純粋な動機なら好い
  const v = boot({ hitokuchi_cover_seen: "1" });
  const ids = new Set(v.ATOGAKI_WORKS.map((x) => x.id));
  check("外した作品はデータにない", gone.every((id) => !ids.has(id)) && ids.size === 343);
  check("懐古談・作者の言葉が残っていない", !v.ATOGAKI_WORKS.some((x) => /幕末維新懐古談|作者の言葉|作者のことば|訳者のことば|改訳について|自作解説/.test(x.title)));
  check("迷いの作品は残す（手紙 二）", v.ATOGAKI_WORKS.some((x) => x.title === "手紙　二"));
  const keepId = v.ATOGAKI_WORKS[0].id, t = Date.now();
  const old = JSON.stringify({ currentId: gone[0], page: 2, bag: [gone[1], keepId], readCount: 5,
    history: [{ id: gone[2], t }, { id: keepId, t: t - 1 }],
    shelf: { [gone[3]]: { liked: true, finished: true }, [keepId]: { liked: true, finished: true } }, reads: [t - 1, t] });
  const u = boot({ hitokuchi_cover_seen: "1", hitokuchi_state_v2: old });
  check("外した作品を読みかけでもホームが開く", visible(u).join() === "home" && $(u, "home-random").textContent === "読む", [visible(u), $(u, "home-random").textContent]);
  check("外した作品は履歴・いいねの一覧に出ない", shelfCount(u, "history") === 1 && shelfCount(u, "liked") === 1);
  check("読んだ数はそのまま", u.__state.readCount === 5);
  $(u, "home-random").click();
  check("外した作品は次に出ない", visible(u).join() === "reader" && ids.has(u.__state.currentId), u.__state.currentId);
}
// 14 追加作品を取り込んだ（2026-12-16。Museの追加272本から89本、1作者20本まで・1200字まで）
{
  const v = boot({ hitokuchi_cover_seen: "1" }), ws = v.ATOGAKI_WORKS;
  const cnt = {}; ws.forEach((x) => { cnt[x.author] = (cnt[x.author] || 0) + 1; });
  check("追加：343本・idの重複なし", ws.length === 343 && new Set(ws.map((x) => x.id)).size === 343);
  check("追加：1作者20本まで", Object.values(cnt).every((n) => n <= 20), Object.entries(cnt).filter(([, n]) => n > 20));
  check("追加：字数は150〜1200字", ws.every((x) => x.chars >= 150 && x.chars <= 1200));
  check("追加：日記の断片（無題）・問いの見えない答えは入れない", !ws.some((x) => /^無題（[三四五十一]+）$/.test(x.title) || x.title === "心ひとつ"));
  check("追加：形がそろう", ws.every((x) => ["id","title","author","ai","chars","ndc","card","footer","body"].every((k) => k in x) && /底本/.test(x.footer)));
  const longest = ws.reduce((a, b) => (b.chars > a.chars ? b : a));
  v.__state.bag = [longest.id]; v.document.querySelector("#home-random").click();
  let g = 0; while (!$(v, "reader").hidden && g++ < 300) tap(v);
  check("追加：いちばん長い作品も最後まで読めて題名が出る", $(v, "reader").hidden && $(v, "reveal-title").textContent === longest.title, [longest.title, longest.chars, g]);
}
// 15 底本・出典の詳細は×で閉じる（2026-12-16）
{
  const v = boot({ hitokuchi_cover_seen: "1" });
  v.__state.bag = [v.ATOGAKI_WORKS[0].id]; v.document.querySelector("#home-random").click();
  let g = 0; while (!$(v, "reader").hidden && g++ < 300) tap(v);
  $(v, "reveal-footer").click();
  const t = $(v, "toast"), x = $(v, "toast-close");
  check("出典：詳細に底本と×ボタンが出る", !t.hidden && /底本/.test(t.textContent) && !!x && x.getAttribute("aria-label") === "閉じる", t.textContent.slice(0, 30));
  x.click();
  check("出典：×で閉じる・感想画面のまま", t.hidden && visible(v).join() === "reveal", visible(v));
  $(v, "reveal-footer").click(); $(v, "reveal-next").click();
  check("出典：次の作品へ進むと詳細は閉じる", t.hidden && visible(v).join() === "reader");
  v.__toast("シェア文をコピーしました");
  check("出典：短い知らせには×を付けない", !t.hidden && !$(v, "toast-close") && !t.classList.contains("toast-long"));
}
// 10 コメント機能は外した（2026-12-15）
check("コメントのボタン・一覧・書く画面なし", !$(w, "reveal-comment") && !$(w, "comment-list") && !$(w, "comment-sheet-backdrop") && !w.document.querySelector(".comments"));
check("いいねは残る", !!$(w, "reveal-like") && !!$(w, "reveal-like-count"));
check("感想を送らない", !sent.some((b) => b.kind === "comment"));
console.log(`ok ${ok} / fail ${fail}`);
if (fail) process.exitCode = 1;
