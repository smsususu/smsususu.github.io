"use strict";

// 『ひとくち文庫』読書UI（最小構成）検証テスト版 v6
// v5からの変更：参加番号で群を決める／コメントをログに残す／日の番号を記録／メニューからも結果をコピー
// v7（GitHub Pages版）：記録を1件ずつGoogleスプレッドシートへ自動で送る／メニューにお問い合わせ
// v8：1日5本の上限をなくし、作品庫の全部を端末ごとの無作為の順で続けて読む。読み切ったら順を変えて2周目
// 表紙（初回のみ）→ 本文タップ送り → 開示（いいねとコメントは任意）→ 次の作品 → …（終わりなし）

const LIBRARY = window.HITOKUCHI_LIBRARY || window.ATOGAKI_LIBRARY || [];
const BY_ID = {};
LIBRARY.forEach((w) => { BY_ID[w.id] = w; });
const FIRST_IDS = (window.HITOKUCHI_FIRST || []).filter((id) => BY_ID[id]);
const COVER_SEEN_KEY = "atogaki_cover_seen";
const STATE_KEY = "hitokuchi_state_v8"; // v7までの atogaki_state（日ごと）は読むだけで書き換えない
const OLD_STATE_KEY = "atogaki_state";
const FIRST_DATE_KEY = "atogaki_day1_date"; // この端末で初めて開いた日（v5から引き継ぐ）
const LOG_KEY = "atogaki_log";
const UID_KEY = "atogaki_uid";
const GROUP_KEY = "atogaki_group";
const PID_KEY = "atogaki_pid"; // 参加番号（例 A03）。頭の文字で群が決まる
const LOG_MAX = 500;
const APP_VERSION = "v9"; // v9：作品を18本足した（中身の動きはv8と同じ）
const ENDPOINT = String(window.HITOKUCHI_ENDPOINT || "").trim();
const SEQ_KEY = "atogaki_seq";

// ---- 記録の送信（失敗しても読書は止めない。成否は確かめられない送り方） ----
function postRemote(payload) {
  if (!/^https:\/\/script\.google\.com\//.test(ENDPOINT)) return false;
  let body;
  try { body = JSON.stringify(payload); } catch (e) { return false; }
  try {
    if (navigator.sendBeacon) {
      const blob = new Blob([body], { type: "text/plain;charset=utf-8" });
      if (navigator.sendBeacon(ENDPOINT, blob)) return true;
    }
  } catch (e) { /* fetch で送り直す */ }
  try {
    fetch(ENDPOINT, { method: "POST", mode: "no-cors", keepalive: true, headers: { "Content-Type": "text/plain;charset=utf-8" }, body }).catch(() => {});
    return true;
  } catch (e) { return false; }
}
function nextSeq() {
  try {
    const n = (parseInt(localStorage.getItem(SEQ_KEY), 10) || 0) + 1;
    localStorage.setItem(SEQ_KEY, String(n));
    return n;
  } catch (e) { return null; }
}
function sendEvent(event) {
  // 送るのは：端末ごとの無作為ID・参加番号・群・日目・出来事（作品ID・秒数・ページ・コメント本文など）。表示名は送らない
  postRemote({
    kind: "log", v: APP_VERSION, uid: getUid(), pid: getPid(), group: GROUP, day: DAY,
    seq: nextSeq(), event,
  });
}

const state = {
  order: [], // この端末で読む順（作品IDの並び）。読み切ったら並べ直して次の周へ
  pos: 0, // order の中の、いま読んでいる位置（0始まり）
  round: 1, // 何周目か
  count: 0, // これまでに読み始めた作品の数（何本目か）
  activeId: null, // いま読んでいる／開示している作品のID
  mode: "today", // "today"（続けて読む）か "reread"（棚から読み返し）
  page: 0, // 現在のページ（0始まり）
  pages: [], // 現在の作品のページ分割結果
  results: {}, // 作品IDごとの { finished, dropped, liked }（その周の結果。いいねは周をまたいで残す）
  shownId: null, // 「表示」を記録済みの作品（同じ作品を二重に記録しない）
  shownAt: 0, // その作品を表示した時刻（離脱・読了までの秒数の起点）
  counted: "", // 「何本目」を数え済みの位置（"周:位置"）。開き直しで二重に数えない
  resumePage: 0, // 読み返しに入る前の、続きの作品のページ
};
function currentWork() { return BY_ID[state.activeId] || LIBRARY[0]; }

const el = {};
[
  "progress", "menu-button",
  "cover", "cover-date", "cover-start",
  "home", "home-today", "home-liked",
  "library", "library-heading", "library-list", "library-back",
  "reader", "reader-head", "page-text", "page-indicator",
  "reveal", "reveal-count", "reveal-title", "reveal-author", "reveal-ai-label", "reveal-note", "reveal-source", "reveal-like", "reveal-next", "reveal-next-label", "reveal-back", "reveal-comment", "reveal-comment-label",
  "comment-backdrop", "comment-close", "comment-list", "comment-name", "comment-input", "comment-post",
  "complete", "complete-stats", "complete-copy", "copy-status", "copy-fallback", "complete-restart", "complete-home",
  "sheet-backdrop", "sheet-home", "sheet-cover", "sheet-copy", "sheet-copy-status", "sheet-copy-fallback", "sheet-quit", "sheet-restart", "sheet-close",
  "quit-backdrop", "quit-reveal", "quit-skip", "quit-cancel",
  "sheet-contact", "contact-backdrop", "contact-text", "contact-reply", "contact-send", "contact-status", "contact-close",
].forEach((id) => { el[id] = document.getElementById(id); });

// ---- ページ分割（文の区切り優先） ----

// 画面の高さと文字サイズから、1ページに入る本文の高さ（px）を求める
function textLimit() {
  const appH = document.getElementById("app").clientHeight;
  // 本文の上余白（画面の高さの10%）を、実際に見えている高さから決める（Safariの100vhずれ対策）
  document.documentElement.style.setProperty("--app-h", `${appH}px`);
  const fontPx = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--reader-size")) || 19;
  const readerStyle = getComputedStyle(el.reader);
  const padTop = parseFloat(readerStyle.paddingTop) || 48;
  const padBottom = parseFloat(readerStyle.paddingBottom) || 40;
  // 上: 画面の余白 + 高さの10%、下: 余白（iPhoneの下端の分を含む）+ ページ表示28 + 「—了—」の分（全ページで確保）+ ゆとり8
  return appH - padTop - appH * 0.1 - padBottom - 28 - fontPx * 4.1 - 8;
}

// 実際に本文と同じ書式で描いて高さを測るための、見えない要素
function getProbe() {
  let probe = document.getElementById("page-probe");
  if (!probe) {
    probe = document.createElement("div");
    probe.id = "page-probe";
    probe.className = "page-text";
    probe.setAttribute("aria-hidden", "true");
    document.getElementById("app").appendChild(probe);
  }
  return probe;
}

function splitIntoPages(body) {
  const sentences = body.match(/[^。！？]+[。！？]+[」』）)]*|[^。！？]+$/g) || [body];
  const probe = getProbe();
  const limit = textLimit();
  const fits = (text) => {
    probe.textContent = text.replace(/^\n+/, "").replace(/\n+$/, "");
    return probe.offsetHeight <= limit;
  };
  const pages = [];
  let current = "";
  for (const sentence of sentences) {
    if (current && !fits(current + sentence)) {
      pages.push(current);
      current = sentence;
    } else {
      current += sentence;
    }
  }
  if (current) pages.push(current);
  // 最終ページが極端に短い場合は、収まるなら前のページに寄せる（孤立ページ回避）
  if (pages.length > 1 && pages[pages.length - 1].length < 60
      && fits(pages[pages.length - 2] + pages[pages.length - 1])) {
    pages[pages.length - 2] += pages.pop();
  }
  // 段落の空行がページ頭・末尾に残らないようにする
  return pages.map((p) => p.replace(/^\n+/, "").replace(/\n+$/, ""));
}

// ---- 検証テスト用：群の切替とイベントログ（端末内のみ・サーバー送信なし） ----

// 群 a=後出し（開示まで伏せる）／ b=先出し（本文の上にタイトル・作者を出す）
// 決め方の優先順：URLの ?g=a / ?g=b → 表紙で入れた参加番号の頭文字（A/B）→ 端末に保存した群 → a
// （claude.aiのページはURLの ?g= が中まで届かない可能性があるため、参加番号でも決められるようにした）
function normalizePid(raw) {
  const v = String(raw || "").trim().toUpperCase().replace(/[Ａ-Ｚ０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  return /^[AB][0-9]{1,3}$/.test(v) ? v : null;
}
function getPid() {
  try { return normalizePid(localStorage.getItem(PID_KEY)); } catch (e) { return null; }
}
// 群の決め方（v7.1）：URLの ?g=a / ?g=b → この端末で前に決めた群 → 初めての端末は無作為に半々で決めて保存
let GROUP_SOURCE = "saved";
function resolveGroup() {
  let group = null;
  try {
    const param = new URLSearchParams(location.search).get("g");
    if (param === "a" || param === "b") {
      group = param;
      GROUP_SOURCE = "url";
      localStorage.setItem(GROUP_KEY, group);
    } else {
      const saved = localStorage.getItem(GROUP_KEY);
      if (saved === "a" || saved === "b") group = saved;
    }
  } catch (e) { /* 無視 */ }
  if (!group) {
    let r = Math.random();
    try { if (window.crypto && crypto.getRandomValues) r = crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296; } catch (e) { /* Math.random のまま */ }
    group = r < 0.5 ? "a" : "b";
    GROUP_SOURCE = "random";
    try { localStorage.setItem(GROUP_KEY, group); } catch (e) { /* 保存できなくてもその回は使う */ }
  }
  return group;
}
let GROUP = resolveGroup();
// DAY：この端末で初めて開いた日を1日目とした日数（上限なし）。v7までの「何日目の5本か」とは意味が違う
const DAY = (function () {
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const midnight = (t) => { const p = t.split("-"); return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2])); };
  try {
    const today = ymd(new Date());
    let start = localStorage.getItem(FIRST_DATE_KEY);
    if (!start || !/^\d{4}-\d{2}-\d{2}$/.test(start)) { start = today; localStorage.setItem(FIRST_DATE_KEY, start); }
    return Math.max(0, Math.round((midnight(today) - midnight(start)) / 86400000)) + 1;
  } catch (e) { return 1; }
})();

// 表紙で参加番号を受け取り、群を決め直す。空欄なら今の群のまま
function applyPid(raw) {
  const text = String(raw || "").trim();
  if (!text) return true;
  const pid = normalizePid(text);
  if (!pid) return false;
  GROUP = pid[0].toLowerCase();
  try {
    localStorage.setItem(PID_KEY, pid);
    localStorage.setItem(GROUP_KEY, GROUP);
  } catch (e) { /* 無視 */ }
  logEvent("pid", { pid, group: GROUP });
  return true;
}

function getUid() {
  try {
    let uid = localStorage.getItem(UID_KEY);
    if (!uid) {
      uid = (window.crypto && crypto.randomUUID)
        ? crypto.randomUUID().slice(0, 8)
        : Math.random().toString(36).slice(2, 10);
      localStorage.setItem(UID_KEY, uid);
    }
    return uid;
  } catch (e) { return "unknown"; }
}

function localDate(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function loadLog() {
  try { return JSON.parse(localStorage.getItem(LOG_KEY) || "[]"); } catch (e) { return []; }
}

function logEvent(type, data) {
  try {
    const events = loadLog();
    const event = Object.assign({ t: Date.now(), type }, data || {});
    events.push(event);
    localStorage.setItem(LOG_KEY, JSON.stringify(events.slice(-LOG_MAX)));
    sendEvent(event);
  } catch (e) { /* 記録できない環境では何もしない */ }
}

function secsSinceShown() {
  return state.shownAt ? Math.round((Date.now() - state.shownAt) / 1000) : null;
}

// 参加者が送り返すJSON。作品ごとの結果は、表示した作品それぞれの最初のログから作る
function buildExport() {
  const events = loadLog();
  const seenIds = [...new Set(events.filter((e) => e.type === "show" && BY_ID[e.work]).map((e) => e.work))];
  const works = seenIds.map((id) => {
    const work = BY_ID[id];
    const result = state.results[id] || {};
    const shown = events.find((e) => e.type === "show" && e.work === work.id);
    const end = events.find((e) => (e.type === "finish" || e.type === "drop") && e.work === work.id);
    return {
      id: work.id,
      chars: work.chars || work.body.replace(/\s/g, "").length,
      shown: !!shown,
      finished: !!end && end.type === "finish",
      dropped: !!end && end.type === "drop",
      dropKind: end && end.type === "drop" ? end.kind : null,
      secs: end ? end.secs : null,
      liked: !!result.liked,
      comments: events.filter((e) => e.type === "comment" && e.work === work.id).length,
    };
  });
  const days = [...new Set(events.filter((e) => e.type === "open").map((e) => e.date))];
  return { v: 3, app: "hitokuchi", appVersion: APP_VERSION, pid: getPid(), group: GROUP, uid: getUid(), day: DAY, round: state.round, count: state.count, exportedAt: new Date().toISOString(), days, works, events };
}

// 送り返す文字：1行目は人が読める要約、2行目以降が集計用のJSON
function buildResultText() {
  const data = buildExport();
  const finished = data.works.filter((w) => w.finished).length;
  const dropped = data.works.filter((w) => w.dropped).length;
  const liked = data.works.filter((w) => w.liked).length;
  const head = `ひとくち文庫の結果｜${data.group === "b" ? "B群" : "A群"}｜${data.day}日目｜読み終えた ${finished}/${data.works.length}・やめた ${dropped}・いいね ${liked}・開いた日数 ${data.days.length}`;
  return `${head}\n${JSON.stringify(data)}`;
}

async function copyResult(statusEl, boxEl) {
  const text = buildResultText();
  const status = statusEl || el["copy-status"];
  const box = boxEl || el["copy-fallback"];
  logEvent("copy");
  try {
    await navigator.clipboard.writeText(text);
    status.textContent = "コピーしました。そのまま送ってください。";
    return;
  } catch (e) { /* 手動コピーの方法に切り替える */ }
  box.hidden = false;
  box.value = text;
  box.focus();
  box.select();
  try {
    if (document.execCommand("copy")) {
      status.textContent = "コピーしました。そのまま送ってください。";
      return;
    }
  } catch (e) { /* 無視 */ }
  status.textContent = "自動でコピーできませんでした。下の文字を全部選んでコピーしてください。";
}

// ---- 状態の保存・復元 ----

function saveState() {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify({
      order: state.order, pos: state.pos, round: state.round, count: state.count, counted: state.counted,
      // 読み返し中は、続きの作品の読みかけのページ（resumePage）を保存する
      page: state.mode === "today" ? state.page : state.resumePage, results: state.results,
    }));
  } catch (e) { /* localStorageが使えない環境では保存しない */ }
}

// ---- 読む順（端末ごとに無作為。群とは関係なく決めるので、A群とB群で読む作品の偏りは出ない） ----
function randomUnit() {
  try {
    if (window.crypto && crypto.getRandomValues) return crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;
  } catch (e) { /* Math.random を使う */ }
  return Math.random();
}
function shuffle(ids) {
  const a = ids.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(randomUnit() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
// 重い題材が2本続かないように、後ろの軽い作品と入れ替える（直前の作品 prevId も見る）
function spreadHeavy(ids, prevId) {
  const a = ids.slice();
  const heavy = (id) => !!(BY_ID[id] && BY_ID[id].heavy);
  for (let i = 0; i < a.length; i++) {
    const before = i === 0 ? prevId : a[i - 1];
    if (heavy(a[i]) && before && heavy(before)) {
      for (let j = i + 1; j < a.length; j++) {
        if (!heavy(a[j])) { [a[i], a[j]] = [a[j], a[i]]; break; }
      }
    }
  }
  return a;
}
// 1周目は「はじめの5本」を先頭に、残りを無作為に。2周目からは全部を無作為に
function buildOrder(round, prevId) {
  const all = LIBRARY.map((w) => w.id);
  if (round === 1) {
    const rest = all.filter((id) => !FIRST_IDS.includes(id));
    return FIRST_IDS.concat(spreadHeavy(shuffle(rest), FIRST_IDS[FIRST_IDS.length - 1]));
  }
  let order = spreadHeavy(shuffle(all), prevId);
  if (order.length > 1 && order[0] === prevId) order.push(order.shift()); // 周の変わり目で同じ作品が続かないように
  return order;
}
// 作品庫が増えた・減ったときに、保存してある順を合わせる（新しい作品はまだ読んでいない分のうしろに無作為で足す）
function reconcileOrder() {
  const known = new Set(state.order);
  state.order = state.order.filter((id) => BY_ID[id]);
  const added = LIBRARY.map((w) => w.id).filter((id) => !known.has(id));
  if (added.length) state.order = state.order.concat(shuffle(added));
  if (state.pos > state.order.length) state.pos = state.order.length;
}

// v7まで（日替わり5本）の記録から、いいねと読み終えた作品を引き継ぐ
function migrateLegacy() {
  const days = window.HITOKUCHI_LEGACY_DAYS;
  const done = new Set();
  if (!Array.isArray(days)) return done;
  try {
    const shown = localStorage.getItem("atogaki_day_shown");
    const take = (raw, dayNo) => {
      if (!raw || !days[dayNo - 1]) return;
      const saved = JSON.parse(raw);
      if (!saved || !Array.isArray(saved.results)) return;
      saved.results.forEach((r, i) => {
        const id = days[dayNo - 1][i];
        if (!r || !id || !BY_ID[id]) return;
        if (r.liked) state.results[id] = { finished: false, dropped: false, liked: true };
        if (r.finished || r.dropped) done.add(id);
      });
    };
    for (let d = 1; d <= days.length; d++) take(localStorage.getItem(`${OLD_STATE_KEY}_day${d}`), d);
    take(localStorage.getItem(OLD_STATE_KEY), Number(shown) || 1);
  } catch (e) { /* 読めない記録は引き継がない */ }
  return done;
}

function loadState() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(STATE_KEY) || "null"); } catch (e) { saved = null; }
  if (saved && Array.isArray(saved.order)) {
    state.order = saved.order;
    state.pos = typeof saved.pos === "number" ? saved.pos : 0;
    state.round = typeof saved.round === "number" ? saved.round : 1;
    state.count = typeof saved.count === "number" ? saved.count : 0;
    state.counted = typeof saved.counted === "string" ? saved.counted : "";
    state.page = typeof saved.page === "number" ? saved.page : 0;
    if (saved.results && typeof saved.results === "object" && !Array.isArray(saved.results)) state.results = saved.results;
    reconcileOrder();
  } else {
    // はじめて（またはv7から更新して初めて）開いたとき
    const done = migrateLegacy();
    const order = buildOrder(1, null);
    // 前の版で読み終えた・やめた作品は、1周目のうしろに回す
    state.order = order.filter((id) => !done.has(id)).concat(order.filter((id) => done.has(id)));
    state.pos = 0;
    state.round = 1;
    state.count = 0;
    state.page = 0;
    if (done.size) logEvent("migrate", { done: done.size, liked: Object.keys(state.results).length });
  }
  if (state.pos >= state.order.length) advanceRound();
  state.activeId = state.order[state.pos];
}

// 全部読み切ったら、順を並べ直して次の周へ（いいねは残す）
function advanceRound() {
  const prevId = state.order[state.order.length - 1] || null;
  state.round += 1;
  state.order = buildOrder(state.round, prevId);
  state.pos = 0;
  state.page = 0;
  Object.keys(state.results).forEach((id) => {
    const r = state.results[id];
    state.results[id] = { finished: false, dropped: false, liked: !!(r && r.liked) };
  });
  logEvent("round", { round: state.round });
}

function coverSeen() {
  try { return localStorage.getItem(COVER_SEEN_KEY) === "1"; } catch (e) { return false; }
}

function markCoverSeen() {
  try { localStorage.setItem(COVER_SEEN_KEY, "1"); } catch (e) { /* 無視 */ }
}

// ---- 画面切り替え ----

const SCREENS = ["cover", "home", "library", "reader", "reveal", "complete"];

function showScreen(name) {
  if (name !== "reveal") closeComments();
  for (const screen of SCREENS) {
    el[screen].hidden = screen !== name;
  }
  renderProgress(name);
}

// v8：本数の上限がなくなったので、上の進み具合の帯は出さない（読書中のページ数は下に出る）
function renderProgress() {
  el.progress.innerHTML = "";
}

// ---- 表紙 ----

function showCover() {
  const now = new Date();
  const weekdays = ["日", "月", "火", "水", "木", "金", "土"];
  el["cover-date"].textContent =
    `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日（${weekdays[now.getDay()]}）・${LIBRARY.length}本の掌編から`;
  showScreen("cover");
}

// ---- 本文 ----

// いまの位置（state.pos）の作品を開く。page は読みかけのページ
function startWork(page) {
  if (state.pos >= state.order.length) advanceRound();
  state.mode = "today";
  state.activeId = state.order[state.pos];
  const work = currentWork();
  state.pages = splitIntoPages(work.body);
  state.page = Math.max(0, Math.min(page || 0, state.pages.length - 1));
  if (state.shownId !== work.id) {
    state.shownId = work.id;
    state.shownAt = Date.now();
    const resumed = state.page > 0;
    const key = `${state.round}:${state.pos}`;
    if (state.counted !== key) { state.count += 1; state.counted = key; }
    // n＝この端末で何本目か、round＝何周目か。resumed=true は読みかけを開き直した（秒数が途中からになる）記録
    logEvent("show", { work: work.id, n: state.count, round: state.round, chars: work.chars || work.body.length, resumed });
  }
  saveState();
  renderPage();
  showScreen("reader");
}

function renderPage() {
  const isLast = state.page === state.pages.length - 1;
  // 先出し群（b）だけ、本文の上にタイトル・作者を出す
  const work = currentWork();
  el["reader-head"].hidden = GROUP !== "b";
  el["reader-head"].textContent = GROUP === "b" ? `${work.title}　${work.author}` : "";
  el["page-text"].textContent = state.pages[state.page];
  if (isLast) {
    const endMark = document.createElement("span");
    endMark.className = "end-mark";
    endMark.textContent = "—了—";
    el["page-text"].appendChild(endMark);
  }
  el["page-indicator"].textContent =
    state.pages.length > 1 ? `${state.page + 1} / ${state.pages.length}` : "";
  renderProgress("reader");
}

function nextPage() {
  if (state.page < state.pages.length - 1) {
    state.page++;
    saveState();
    renderPage();
  } else if (state.mode === "reread") {
    showReveal();
  } else {
    finishWork();
  }
}

function prevPage() {
  if (state.page > 0) {
    state.page--;
    saveState();
    renderPage();
  }
}

// ---- 読了 ----

function ensureResult() {
  if (!state.results[state.activeId]) {
    state.results[state.activeId] = { finished: false, dropped: false, liked: false };
  }
  return state.results[state.activeId];
}

function finishWork() {
  const result = ensureResult();
  result.finished = true;
  result.dropped = false;
  logEvent("finish", { work: state.activeId, n: state.count, round: state.round, secs: secsSinceShown() });
  saveState();
  showReveal();
}

// ---- 開示 ----

function showReveal() {
  const work = currentWork();
  el["reveal-count"].textContent = state.mode === "reread"
    ? "読み返し"
    : `${state.count}本目${state.round > 1 ? `（${state.round}周目）` : ""}`;
  el["reveal-title"].textContent = work.title;
  el["reveal-author"].textContent = work.author;
  el["reveal-ai-label"].hidden = !work.ai;
  el["reveal-note"].textContent = work.note || "";
  el["reveal-note"].hidden = !work.note;
  el["reveal-source"].textContent = work.source ? `出典：${work.source}` : "";
  el["reveal-source"].hidden = !work.source;
  const result = ensureResult();
  el["reveal-like"].classList.toggle("selected", result.liked);
  el["reveal-like"].setAttribute("aria-pressed", String(result.liked));
  el["reveal-next-label"].textContent = state.mode === "reread" ? "ホームへ" : "次の作品へ";
  el["reveal-next"].setAttribute("aria-label", state.mode === "reread" ? "ホームに戻る" : "次の作品へ");
  renderComments(work.id);
  showScreen("reveal");
}

function goNextWork() {
  if (state.mode === "reread") {
    showHome();
    return;
  }
  state.pos += 1;
  state.page = 0;
  if (state.pos >= state.order.length) {
    logEvent("complete", { round: state.round, n: state.count });
    advanceRound();
  }
  saveState();
  startWork(0);
}

// ---- 完了 ----

function showComplete() {
  el["copy-status"].textContent = "";
  el["copy-fallback"].hidden = true;
  const counts = { "読み終えた": 0, "いいね": 0, "やめた": 0 };
  for (const entry of Object.values(state.results)) {
    if (!entry) continue;
    if (entry.finished) counts["読み終えた"]++;
    if (entry.liked) counts["いいね"]++;
    if (entry.dropped) counts["やめた"]++;
  }
  el["complete-stats"].innerHTML = "";
  for (const [label, count] of Object.entries(counts)) {
    if (count === 0) continue;
    const line = document.createElement("div");
    line.textContent = `${label}　${count}本`;
    el["complete-stats"].appendChild(line);
  }
  showScreen("complete");
}

function restart() {
  // いいねの棚は残し、読む順と読んだ記録だけをやり直す（1周目の最初の5本から）
  Object.keys(state.results).forEach((id) => {
    const r = state.results[id];
    state.results[id] = { finished: false, dropped: false, liked: !!(r && r.liked) };
  });
  state.order = buildOrder(1, null);
  state.pos = 0;
  state.round = 1;
  state.page = 0;
  state.shownId = null;
  logEvent("restart");
  startWork(0);
}

// ---- ホームと棚 ----

function shelfWorks(kind) {
  return LIBRARY
    .map((work) => ({ work, id: work.id, result: state.results[work.id] }))
    .filter(({ result }) => result && result[kind]);
}

function showHome() {
  el["home-liked"].textContent = `いいねした話　${shelfWorks("liked").length}本`;
  el["home-today"].textContent = state.count > 0 ? "続きを読む" : "読む";
  showScreen("home");
}

function showLibrary(kind) {
  el["library-heading"].textContent = kind === "liked" ? "いいねした話" : "保存した話";
  el["library-list"].innerHTML = "";
  const items = shelfWorks(kind);
  if (items.length === 0) {
    const empty = document.createElement("p");
    empty.className = "library-empty";
    empty.textContent = "まだありません";
    el["library-list"].appendChild(empty);
  }
  for (const { work, id } of items) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "library-item";
    const title = document.createElement("span");
    title.className = "library-item-title";
    title.textContent = work.title;
    const author = document.createElement("span");
    author.className = "library-item-author";
    author.textContent = work.author + (work.ai ? "　AI" : "");
    item.append(title, author);
    item.addEventListener("click", () => startReread(id));
    el["library-list"].appendChild(item);
  }
  showScreen("library");
}

function startReread(id) {
  if (state.mode === "today") state.resumePage = state.page;
  state.mode = "reread";
  state.activeId = id;
  state.pages = splitIntoPages(currentWork().body);
  state.page = 0;
  renderPage();
  showScreen("reader");
}

// ---- イベント ----

el["cover-start"].addEventListener("click", () => {
  markCoverSeen();
  startWork(state.mode === "today" ? state.page : state.resumePage);
});

el.reader.addEventListener("click", (event) => {
  const rect = el.reader.getBoundingClientRect();
  const x = event.clientX - rect.left;
  if (x < rect.width * 0.18) prevPage();
  else nextPage();
});

document.addEventListener("keydown", (event) => {
  if (el.reader.hidden) return;
  if (event.key === "ArrowRight" || event.key === " ") nextPage();
  if (event.key === "ArrowLeft") prevPage();
});

el["reveal-like"].addEventListener("click", () => {
  const result = ensureResult();
  result.liked = !result.liked;
  logEvent(result.liked ? "like" : "unlike", { work: state.activeId });
  saveState();
  showReveal();
});

el["reveal-back"].addEventListener("click", () => {
  renderPage();
  showScreen("reader");
});

el["reveal-next"].addEventListener("click", goNextWork);
el["complete-restart"].addEventListener("click", restart);
el["complete-home"].addEventListener("click", showHome);
el["complete-copy"].addEventListener("click", () => copyResult());
el["home-today"].addEventListener("click", () => {
  // 読み返しから戻った直後でも、続きの作品の読みかけのページから開く
  startWork(state.mode === "today" ? state.page : state.resumePage);
});
el["home-liked"].addEventListener("click", () => showLibrary("liked"));
el["library-back"].addEventListener("click", showHome);

// メニュー（3本線）と設定項目
// 「この作品をやめる」は、続けて読んでいる作品を本文で読んでいる最中だけ出す
function canQuit() {
  return !el.reader.hidden && state.mode === "today";
}
function openMenu() {
  el["sheet-quit"].hidden = !canQuit();
  el["sheet-copy-status"].textContent = "";
  el["sheet-copy-fallback"].hidden = true;
  el["sheet-backdrop"].hidden = false;
  el["menu-button"].setAttribute("aria-expanded", "true");
}
function closeMenu() {
  el["sheet-backdrop"].hidden = true;
  el["menu-button"].setAttribute("aria-expanded", "false");
}
el["menu-button"].addEventListener("click", () => {
  if (el["sheet-backdrop"].hidden) openMenu(); else closeMenu();
});
el["sheet-close"].addEventListener("click", closeMenu);
el["sheet-backdrop"].addEventListener("click", (event) => {
  if (event.target === el["sheet-backdrop"]) closeMenu();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !el["sheet-backdrop"].hidden) closeMenu();
});

// 文字サイズとダークモード（localStorageに保存）
const rootEl = document.documentElement;
// 文字サイズや画面サイズが変わったら、いま読んでいる作品を割り直す（位置は文字数で保つ）
function repaginate() {
  if (!state.pages.length) return;
  const offset = state.pages.slice(0, state.page).join("").length;
  const pages = splitIntoPages(currentWork().body);
  let acc = 0;
  let page = pages.length - 1;
  for (let i = 0; i < pages.length; i++) {
    if (offset < acc + pages[i].length) { page = i; break; }
    acc += pages[i].length;
  }
  state.pages = pages;
  state.page = page;
  if (!el.reader.hidden) renderPage();
}
let resizeTimer = 0;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(repaginate, 150);
});
function applyFontSize(value) {
  rootEl.dataset.fontsize = value;
  const radio = document.querySelector(`input[name="fontsize"][value="${value}"]`);
  if (radio) radio.checked = true;
  repaginate();
}
document.querySelectorAll('input[name="fontsize"]').forEach((radio) => {
  radio.addEventListener("change", () => {
    applyFontSize(radio.value);
    try { localStorage.setItem("atogaki_fontsize", radio.value); } catch (e) { /* 無視 */ }
  });
});
function applyTheme(theme) {
  rootEl.dataset.theme = theme;
  document.getElementById("dark-toggle").setAttribute("aria-checked", String(theme === "dark"));
}
document.getElementById("dark-toggle").addEventListener("click", () => {
  const next = rootEl.dataset.theme === "dark" ? "light" : "dark";
  applyTheme(next);
  try { localStorage.setItem("atogaki_theme", next); } catch (e) { /* 無視 */ }
});
try {
  applyFontSize(localStorage.getItem("atogaki_fontsize") || "medium");
  applyTheme(localStorage.getItem("atogaki_theme") || "light");
} catch (e) { applyFontSize("medium"); applyTheme("light"); }
el["sheet-home"].addEventListener("click", () => {
  if (state.mode === "today") state.resumePage = state.page;
  closeMenu();
  showHome();
});
el["sheet-cover"].addEventListener("click", () => {
  closeMenu();
  showCover();
});
el["sheet-copy"].addEventListener("click", () => {
  el["sheet-copy-fallback"].hidden = true;
  copyResult(el["sheet-copy-status"], el["sheet-copy-fallback"]);
});
// お問い合わせ（メニューから。送り先は記録と同じスプレッドシートの別シート）
function openContact() {
  el["contact-status"].textContent = ENDPOINT ? "" : "準備中のため、いまは送れません。";
  el["contact-send"].disabled = !ENDPOINT;
  el["contact-backdrop"].hidden = false;
  el["contact-text"].focus();
}
function closeContact() { el["contact-backdrop"].hidden = true; }
el["sheet-contact"].addEventListener("click", () => { closeMenu(); openContact(); });
el["contact-close"].addEventListener("click", closeContact);
el["contact-backdrop"].addEventListener("click", (event) => {
  if (event.target === el["contact-backdrop"]) closeContact();
});
el["contact-send"].addEventListener("click", () => {
  const text = el["contact-text"].value.trim();
  if (!text) { el["contact-status"].textContent = "内容を書いてください。"; return; }
  const ok = postRemote({
    kind: "contact", v: APP_VERSION, uid: getUid(), pid: getPid(), group: GROUP, day: DAY,
    text: text.slice(0, 1000), reply: el["contact-reply"].value.trim().slice(0, 100), t: Date.now(),
  });
  if (ok) {
    el["contact-text"].value = "";
    el["contact-reply"].value = "";
    el["contact-status"].textContent = "送りました。ありがとうございます。";
  } else {
    el["contact-status"].textContent = "送れませんでした。通信のよい所でもう一度お試しください。";
  }
});

el["sheet-restart"].addEventListener("click", () => {
  closeMenu();
  restart();
});
el["sheet-quit"].addEventListener("click", () => {
  closeMenu();
  if (canQuit()) el["quit-backdrop"].hidden = false;
});

// やめる確認
el["quit-cancel"].addEventListener("click", () => { el["quit-backdrop"].hidden = true; });
el["quit-backdrop"].addEventListener("click", (event) => {
  if (event.target === el["quit-backdrop"]) el["quit-backdrop"].hidden = true;
});
el["quit-reveal"].addEventListener("click", () => {
  el["quit-backdrop"].hidden = true;
  const result = ensureResult();
  result.dropped = true;
  logEvent("drop", { work: state.activeId, n: state.count, round: state.round, kind: "reveal", secs: secsSinceShown(), page: state.page + 1, pages: state.pages.length });
  saveState();
  showReveal();
});
el["quit-skip"].addEventListener("click", () => {
  el["quit-backdrop"].hidden = true;
  const result = ensureResult();
  result.dropped = true;
  logEvent("drop", { work: state.activeId, n: state.count, round: state.round, kind: "skip", secs: secsSinceShown(), page: state.page + 1, pages: state.pages.length });
  saveState();
  goNextWork();
});

// ---- 初期表示 ----

loadState();
logEvent("open", { date: localDate(Date.now()), group: GROUP, gsrc: GROUP_SOURCE, day: DAY, works: LIBRARY.length, n: state.count, round: state.round });
if (!coverSeen()) {
  showCover();
} else {
  startWork(state.page);
}

// コメント（開示画面のみ。試作段階は端末内保存）
function loadComments() {
  try { return JSON.parse(localStorage.getItem("atogaki_comments") || "{}"); } catch (e) { return {}; }
}
function renderComments(workId) {
  const list = loadComments()[workId] || [];
  el["reveal-comment-label"].textContent = list.length ? `コメント ${list.length}` : "コメント";
  el["comment-list"].innerHTML = "";
  if (list.length === 0) {
    const empty = document.createElement("p");
    empty.className = "comment-empty";
    empty.textContent = "まだ感想はありません。";
    el["comment-list"].appendChild(empty);
    return;
  }
  list.forEach((comment, index) => {
    const item = document.createElement("div");
    item.className = "comment-item";
    const head = document.createElement("p");
    head.className = "comment-head";
    head.textContent = comment.name;
    const body = document.createElement("p");
    body.className = "comment-body";
    body.textContent = comment.text;
    const del = document.createElement("button");
    del.type = "button";
    del.className = "comment-delete";
    del.textContent = "削除";
    del.addEventListener("click", () => {
      const all = loadComments();
      all[workId].splice(index, 1);
      try { localStorage.setItem("atogaki_comments", JSON.stringify(all)); } catch (e) { /* 無視 */ }
      renderComments(workId);
    });
    item.append(head, body, del);
    el["comment-list"].appendChild(item);
  });
}
// コメントは、開示画面で「コメント」を押した人だけに開く
function openComments() {
  el["comment-backdrop"].hidden = false;
  el["reveal-comment"].setAttribute("aria-expanded", "true");
}
function closeComments() {
  if (!el["comment-backdrop"] || el["comment-backdrop"].hidden) return;
  el["comment-backdrop"].hidden = true;
  el["reveal-comment"].setAttribute("aria-expanded", "false");
}
el["reveal-comment"].addEventListener("click", openComments);
el["comment-close"].addEventListener("click", closeComments);
el["comment-backdrop"].addEventListener("click", (event) => {
  if (event.target === el["comment-backdrop"]) closeComments();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") { closeComments(); if (el["contact-backdrop"]) closeContact(); }
});
el["comment-post"].addEventListener("click", () => {
  const text = el["comment-input"].value.trim();
  if (!text) return;
  const name = el["comment-name"].value.trim() || "読者";
  const workId = state.activeId;
  const all = loadComments();
  if (!all[workId]) all[workId] = [];
  all[workId].push({ name, text, at: Date.now() });
  try {
    localStorage.setItem("atogaki_comments", JSON.stringify(all));
    localStorage.setItem("atogaki_comment_name", name);
  } catch (e) { /* 無視 */ }
  logEvent("comment", { work: workId, len: text.length, text: text.slice(0, 200) });
  el["comment-input"].value = "";
  renderComments(workId);
});
try { el["comment-name"].value = localStorage.getItem("atogaki_comment_name") || ""; } catch (e) { /* 無視 */ }
