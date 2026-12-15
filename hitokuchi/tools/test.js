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
  w.eval(scripts[0]); if (tweak) tweak(w.ATOGAKI_WORKS); w.eval(scripts[1] + ";window.__state=state;");
  return w;
}
const dump = (w) => { const o = {}; for (let i = 0; i < w.localStorage.length; i++) { const k = w.localStorage.key(i); o[k] = w.localStorage.getItem(k); } return o; };
const $ = (w, id) => w.document.getElementById(id);
const visible = (w) => ["home","stats","library","reader","reveal"].filter((s) => !$(w, s).hidden);
let ok = 0, fail = 0;
const check = (n, c, i) => { if (c) ok++; else { fail++; console.log("FAIL", n, i === undefined ? "" : JSON.stringify(i)); } };
// メニューから棚を開いて件数を数える（ホームに戻る）
const shelfCount = (w, kind) => { $(w, "menu-button").click(); $(w, kind === "liked" ? "sheet-liked" : "sheet-history").click(); const n = w.document.querySelectorAll("#library-list .library-item").length; $(w, "library-back").click(); return n; };
const tap = (w) => $(w, "reader").dispatchEvent(new w.MouseEvent("click", { clientX: 300, bubbles: true }));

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
clickAt(300);
check("右タップでは戻らない", visible(w).join() === "reveal");
clickAt(30);
check("左タップで本文へ", visible(w).join() === "reader" && $(w, "progress").children.length > 0);
// コメント一覧は非同期で描くので少し待ってから確かめる
setTimeout(() => {
  check("感想0件の文言", $(wReveal, "comment-list").textContent.includes("最初の感想を書いてみませんか"), $(wReveal, "comment-list").textContent);
  // 9 感想は全画面の一覧→「感想を書く」→書く画面→投稿で一覧へ（2026-12-15）
  const c = wReveal, cw = c.__state.currentId;
  $(c, "reveal-comment").click();
  check("コメント→一覧画面", !$(c, "comment-sheet-backdrop").hidden && !$(c, "comment-view-list").hidden && $(c, "comment-compose").hidden);
  $(c, "comment-write").click();
  check("感想を書く→書く画面", $(c, "comment-view-list").hidden && !$(c, "comment-compose").hidden);
  check("空では投稿できない", $(c, "comment-post").disabled && $(c, "comment-count").textContent === "投稿できる文字数 0 / 140", $(c, "comment-count").textContent);
  $(c, "comment-input").value = "よかった";
  $(c, "comment-input").dispatchEvent(new c.Event("input"));
  check("入力で投稿できる", !$(c, "comment-post").disabled && $(c, "comment-count").textContent.includes("4 / 140"));
  $(c, "comment-cancel").click();
  check("×で一覧に戻り下書きは残る", !$(c, "comment-view-list").hidden && $(c, "comment-input").value === "よかった");
  $(c, "comment-write").click();
  $(c, "comment-post").click();
  setTimeout(() => {
    check("投稿後は一覧に戻る", !$(c, "comment-view-list").hidden && $(c, "comment-compose").hidden && $(c, "comment-input").value === "");
    check("感想を受け取り口へ送る", sent.some((b) => b.kind === "comment" && b.text === "よかった" && b.work === cw), sent.map((b) => b.kind));
    $(c, "comment-close").click();
    check("×で閉じる", $(c, "comment-sheet-backdrop").hidden);
    console.log(`ok ${ok} / fail ${fail}`);
    if (fail) process.exitCode = 1;
  }, 150);
  return;
  console.log(`ok ${ok} / fail ${fail}`);
  if (fail) process.exitCode = 1;
}, 100);
