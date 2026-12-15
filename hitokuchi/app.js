"use strict";
// 『ひとくち文庫』ランダム無限＋検証ログ
// 表紙（初回のみ）→ ランダムな掌編（タップ送り）→ 開示 → 次のランダム作品（上限なし）
const WORKS = window.ATOGAKI_WORKS || [];
const BY_ID = new Map(WORKS.map((w) => [w.id, w]));
const COVER_SEEN_KEY = "hitokuchi_cover_seen";
const STATE_KEY = "hitokuchi_state_v2";
const LOG_KEY = "atogaki_log";
const UID_KEY = "atogaki_uid";
const GROUP_KEY = "atogaki_group";
const LOG_MAX = 500;

const state = {
  mode: "random", // "random" | "reread"
  currentId: null,
  page: 0,
  pages: [],
  bag: [],        // まだ出していない作品id（シャッフル袋）
  shelf: {},      // id -> {liked, saved, finished, dropped}
  readCount: 0,   // 読了＋離脱の累計
  shownId: null,
  shownAt: 0,
};
const el = {};
["progress","menu-button","cover","cover-date","cover-start","home","home-random","home-stats","home-liked","home-saved",
 "library","library-heading","library-list","library-prev","library-page-info","library-next","library-back","reader","reader-head","page-text","page-indicator",
 "reveal","reveal-count","reveal-title","reveal-author","reveal-ai-label","reveal-footer","reveal-comment","reveal-comment-count","reveal-like","reveal-like-times","reveal-like-count","reveal-save","reveal-save-count","reveal-share","reveal-next","reveal-back","toast",
 "comment-list","comment-all","comment-sheet-list","comment-sheet-backdrop","comment-sheet","comment-sheet-head","comment-sheet-avatar","comment-name","comment-input","comment-count","comment-cancel","comment-close","comment-post","copy-status","copy-fallback",
 "sheet-backdrop","sheet-home","sheet-cover","sheet-quit","sheet-copy","sheet-close",
 "quit-backdrop","quit-reveal","quit-skip","quit-cancel"].forEach((id)=>{el[id]=document.getElementById(id);});

// ---- ページ分割（既存ロジック再利用） ----
function textLimit(){
  const appH=document.getElementById("app").clientHeight;
  const fontPx=parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--reader-size"))||19;
  return appH-48-appH*0.1-40-28-fontPx*4.1;
}
function getProbe(){
  let probe=document.getElementById("page-probe");
  if(!probe){probe=document.createElement("div");probe.id="page-probe";probe.className="page-text";probe.setAttribute("aria-hidden","true");document.getElementById("app").appendChild(probe);}
  return probe;
}
function splitIntoPages(body){
  const sentences=body.match(/[^。！？]+[。！？]+[」』）)]*|[^。！？]+$/g)||[body];
  const probe=getProbe(), limit=textLimit();
  const fits=(t)=>{probe.textContent=t.replace(/^\n+/,"").replace(/\n+$/,"");return probe.offsetHeight<=limit;};
  const pages=[];let current="";
  for(const s of sentences){
    if(current&&!fits(current+s)){pages.push(current);current=s;}else current+=s;
  }
  if(current)pages.push(current);
  if(pages.length>1&&pages[pages.length-1].length<60&&fits(pages[pages.length-2]+pages[pages.length-1])){
    pages[pages.length-2]+=pages.pop();
  }
  return pages.map((p)=>p.replace(/^\n+/,"").replace(/\n+$/,""));
}

// ---- 検証: 群分けとログ ----
function resolveGroup(){
  let group=null;
  try{
    const param=new URLSearchParams(location.search).get("g");
    if(param==="a"||param==="b"){group=param;localStorage.setItem(GROUP_KEY,group);}
    else{const saved=localStorage.getItem(GROUP_KEY);if(saved==="a"||saved==="b")group=saved;}
  }catch(e){}
  return group||"a";
}
const GROUP="a"; // 全員後出し（2026-12-14決定。検証の群分けは廃止）
// 受け取り口（Apps Scriptウェブアプリ）。コメント共有と読書ログ自動送信に使う。
// 空文字にすると端末内保存のみに戻る。
const COMMENT_ENDPOINT="https://script.google.com/macros/s/AKfycbxCQtwRFoDiUKUogteM1LF_RGU6UJhthAm9LQ23I9x3kKY_6KD3cJPL5-IiJS9ScMI/exec";
function getUid(){
  try{
    let uid=localStorage.getItem(UID_KEY);
    if(!uid){uid=(window.crypto&&crypto.randomUUID)?crypto.randomUUID().slice(0,8):Math.random().toString(36).slice(2,10);localStorage.setItem(UID_KEY,uid);}
    return uid;
  }catch(e){return "unknown";}
}
function localDate(ts){const d=new Date(ts);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;}
function loadLog(){try{return JSON.parse(localStorage.getItem(LOG_KEY)||"[]");}catch(e){return[];}}
const LOG_SEND_TYPES=new Set(["open","show","finish","drop","like","save","comment","share"]);
function logEvent(type,data){
  const event=Object.assign({t:Date.now(),type},data||{});
  try{const ev=loadLog();ev.push(event);localStorage.setItem(LOG_KEY,JSON.stringify(ev.slice(-LOG_MAX)));}catch(e){}
  // 読書ログの自動送信（何もしなくても集計できるように）。高頻度イベントは送らない。
  // 失敗しても読書は止めない（no-corsで成否は見ない）。
  if(COMMENT_ENDPOINT&&LOG_SEND_TYPES.has(type)){
    try{
      fetch(COMMENT_ENDPOINT,{method:"POST",mode:"no-cors",keepalive:true,headers:{"Content-Type":"text/plain"},
        body:JSON.stringify({kind:"log",v:2,uid:getUid(),group:GROUP,event})}).catch(()=>{});
    }catch(e){}
  }
}
function secsSinceShown(){return state.shownAt?Math.round((Date.now()-state.shownAt)/1000):null;}
function buildExport(){
  const events=loadLog();
  const encountered=[...new Set(events.filter((e)=>e.work).map((e)=>e.work))];
  const works=encountered.map((id)=>{
    const w=BY_ID.get(id), s=state.shelf[id]||{};
    const end=events.find((e)=>(e.type==="finish"||e.type==="drop")&&e.work===id);
    return {id,chars:w?w.body.length:null,ai:w?!!w.ai:null,
      finished:!!end&&end.type==="finish",dropped:!!end&&end.type==="drop",
      dropKind:end&&end.type==="drop"?end.kind:null,secs:end?end.secs:null,
      liked:!!s.liked,saved:!!s.saved};
  });
  const days=[...new Set(events.filter((e)=>e.type==="open").map((e)=>e.date))];
  return {v:2,group:GROUP,uid:getUid(),exportedAt:new Date().toISOString(),days,readCount:state.readCount,works,events};
}
async function copyResult(){
  const text=JSON.stringify(buildExport()), status=el["copy-status"];
  try{await navigator.clipboard.writeText(text);status.textContent="コピーしました。そのまま送ってください。";return;}catch(e){}
  const box=el["copy-fallback"];box.hidden=false;box.value=text;box.focus();box.select();
  try{if(document.execCommand("copy")){status.textContent="コピーしました。そのまま送ってください。";return;}}catch(e){}
  status.textContent="自動でコピーできませんでした。下の文字を全部選んでコピーしてください。";
}

// ---- 状態保存 ----
function saveState(){
  try{localStorage.setItem(STATE_KEY,JSON.stringify({currentId:state.currentId,page:state.page,bag:state.bag,shelf:state.shelf,readCount:state.readCount}));}catch(e){}
}
function loadState(){
  try{
    const saved=JSON.parse(localStorage.getItem(STATE_KEY)||"null");if(!saved)return;
    if(saved.currentId&&BY_ID.has(saved.currentId))state.currentId=saved.currentId;
    if(typeof saved.page==="number")state.page=saved.page;
    if(Array.isArray(saved.bag))state.bag=saved.bag.filter((id)=>BY_ID.has(id));
    if(saved.shelf&&typeof saved.shelf==="object")state.shelf=saved.shelf;
    if(typeof saved.readCount==="number")state.readCount=saved.readCount;
  }catch(e){}
}
function coverSeen(){try{return localStorage.getItem(COVER_SEEN_KEY)==="1";}catch(e){return false;}}
function markCoverSeen(){try{localStorage.setItem(COVER_SEEN_KEY,"1");}catch(e){}}

// ---- ランダム抽選（シャッフル袋） ----
function refillBag(excludeId){
  const ids=WORKS.map((w)=>w.id).filter((id)=>id!==excludeId);
  for(let i=ids.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[ids[i],ids[j]]=[ids[j],ids[i]];}
  state.bag=ids;
}
function drawNext(){
  if(!state.bag.length)refillBag(state.currentId);
  return state.bag.pop();
}

// ---- 画面 ----
const SCREENS=["cover","home","library","reader","reveal"];
function showScreen(name){
  for(const s of SCREENS)el[s].hidden=s!==name;
  renderProgress(name);
}
function renderProgress(screenName){
  el.progress.innerHTML="";
  if(screenName!=="reader"&&screenName!=="reveal")return;
  const total=Math.max(state.pages.length,1);
  for(let i=0;i<total;i++){
    const seg=document.createElement("div");seg.className="segment";
    if(screenName==="reveal"||i<state.page)seg.classList.add("done");
    else if(i===state.page)seg.classList.add("current");
    el.progress.appendChild(seg);
  }
}
function showCover(){
  const now=new Date(),wd=["日","月","火","水","木","金","土"];
  el["cover-date"].textContent=`${now.getFullYear()}年${now.getMonth()+1}月${now.getDate()}日（${wd[now.getDay()]}）`;
  showScreen("cover");
}
function currentWork(){return BY_ID.get(state.currentId);}
function startWork(id,page,mode){
  state.mode=mode||"random";state.currentId=id;
  state.pages=splitIntoPages(BY_ID.get(id).body);
  state.page=Math.min(page||0,state.pages.length-1);
  if(state.mode==="random"&&state.shownId!==id){
    state.shownId=id;state.shownAt=Date.now();
    logEvent("show",{work:id,chars:BY_ID.get(id).body.length,resumed:state.page>0});
  }
  saveState();renderPage();showScreen("reader");
}
function hasInProgress(){
  return !!(state.currentId&&BY_ID.has(state.currentId)&&!ensureShelf(state.currentId).finished&&!ensureShelf(state.currentId).dropped);
}
function startRandom(){
  if(hasInProgress()){
    startWork(state.currentId,state.page);return; // 読みかけ再開
  }
  startWork(drawNext(),0);
}
function renderPage(){
  const work=currentWork(),isLast=state.page===state.pages.length-1;
  el["reader-head"].hidden=GROUP!=="b";
  el["reader-head"].textContent=GROUP==="b"?`${work.title}　${work.author}${work.ai?"　AI":""}`:"";
  el["page-text"].textContent=state.pages[state.page];
  if(isLast){const m=document.createElement("span");m.className="end-mark";m.textContent="—了—";el["page-text"].appendChild(m);}
  el["page-indicator"].textContent=state.pages.length>1?`${state.page+1} / ${state.pages.length}`:"";
  renderProgress("reader");
}
function nextPage(){
  if(state.page<state.pages.length-1){state.page++;saveState();renderPage();}
  else if(state.mode==="reread")showReveal();
  else finishWork();
}
function prevPage(){if(state.page>0){state.page--;saveState();renderPage();}}
function ensureShelf(id){
  if(!state.shelf[id])state.shelf[id]={liked:false,likes:0,saved:false,finished:false,dropped:false};
  const s=state.shelf[id];
  // 旧トグル方式からの移行: liked済みなら1回分として数える
  if(typeof s.likes!=="number")s.likes=s.liked?1:0;
  s.liked=s.likes>0;
  return s;
}
function finishWork(){
  const s=ensureShelf(state.currentId);
  if(!s.finished&&!s.dropped)state.readCount++;
  s.finished=true;s.dropped=false;
  logEvent("finish",{work:state.currentId,secs:secsSinceShown()});
  saveState();showReveal();
}
function dropWork(kind){
  const s=ensureShelf(state.currentId);
  if(!s.finished&&!s.dropped)state.readCount++;
  s.dropped=true;
  logEvent("drop",{work:state.currentId,kind,secs:secsSinceShown(),page:state.page+1,pages:state.pages.length});
  saveState();
}
function showReveal(){
  const work=currentWork(),s=ensureShelf(state.currentId);
  el["reveal-count"].textContent=state.mode==="reread"?"読み返し":`これまで ${state.readCount} 本`;
  el["reveal-title"].textContent=work.title;
  el["reveal-author"].textContent=work.author;
  el["reveal-ai-label"].hidden=!work.ai;
  const footer=(work.footer||"").replace(/\s+/g," ").trim();
  el["reveal-footer"].textContent=footer;
  el["reveal-footer"].dataset.full=work.footer||"";
  el["reveal-footer"].hidden=!footer;
  el["reveal-next"].textContent=state.mode==="reread"?"ホームに戻る":"次の作品へ";
  resetRevealCounts(work.id);
  renderRevealActions();
  fetchCounts(work.id);
  renderComments(work.id);
  showScreen("reveal");
}
// ---- ジャンプ＋風アクション（いいね連打・お気に入り・集計表示） ----
const LIKE_MAX=10;
// 集計API（受け取り口v3）から取った総数と、取得時点の自分の分。
// 表示 = 総数 + （自分の現在の分 - 取得時点の自分の分）で、自分の操作を即時反映し二重計上を避ける。
let countsBase=null; // {workId, likes, saves, ownLikes, ownSaved}
function resetRevealCounts(workId){
  const s=ensureShelf(workId);
  countsBase={workId,likes:null,saves:null,ownLikes:s.likes,ownSaved:s.saved};
  el["reveal-comment-count"].textContent="—";
}
function formatCount(n){return n===null||n===undefined?"—":n.toLocaleString("ja-JP");}
function renderRevealActions(){
  const s=ensureShelf(state.currentId);
  el["reveal-like-times"].textContent=`${s.likes}/${LIKE_MAX}回`;
  el["reveal-like"].classList.toggle("selected",s.likes>0);
  el["reveal-like"].classList.toggle("maxed",s.likes>=LIKE_MAX);
  el["reveal-like"].setAttribute("aria-disabled",String(s.likes>=LIKE_MAX));
  el["reveal-save"].classList.toggle("selected",s.saved);
  el["reveal-save"].setAttribute("aria-pressed",String(s.saved));
  if(countsBase&&countsBase.workId===state.currentId&&countsBase.likes!==null){
    el["reveal-like-count"].textContent=formatCount(Math.max(0,countsBase.likes+(s.likes-countsBase.ownLikes)));
    el["reveal-save-count"].textContent=formatCount(Math.max(0,countsBase.saves+((s.saved?1:0)-(countsBase.ownSaved?1:0))));
  }else{
    // 集計が取れるまでは、いいねは自分の分だけ・お気に入りは「—」
    el["reveal-like-count"].textContent=formatCount(s.likes);
    el["reveal-save-count"].textContent="—";
  }
}
async function fetchCounts(workId){
  if(!COMMENT_ENDPOINT)return;
  try{
    const res=await fetch(COMMENT_ENDPOINT+"?counts="+encodeURIComponent(workId));
    if(!res.ok)throw new Error(res.status);
    const data=await res.json();
    if(typeof data.likes!=="number"||typeof data.saves!=="number")throw new Error("bad format");
    if(state.currentId!==workId||!countsBase||countsBase.workId!==workId)return;
    countsBase.likes=data.likes;countsBase.saves=data.saves;
    renderRevealActions();
  }catch(e){/* 失敗時は自分の分だけ表示のまま */}
}
// いいね送信は連打のたび送らず、まとめて1回（logEvent like, n=回数）。
// 最後の押下から3秒・次へ進む・本文に戻る・ページ離脱で flush する。
let pendingLikes=null; // {workId, n, timer}
function flushPendingLikes(){
  if(!pendingLikes)return;
  clearTimeout(pendingLikes.timer);
  const {workId,n}=pendingLikes;pendingLikes=null;
  if(n>0)logEvent("like",{work:workId,n});
}
function queueLikeSend(workId){
  if(pendingLikes&&pendingLikes.workId!==workId)flushPendingLikes();
  if(!pendingLikes)pendingLikes={workId,n:0,timer:0};
  pendingLikes.n++;
  clearTimeout(pendingLikes.timer);
  pendingLikes.timer=setTimeout(flushPendingLikes,3000);
}
window.addEventListener("pagehide",flushPendingLikes);
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="hidden")flushPendingLikes();});
function goNext(){
  flushPendingLikes();
  if(state.mode==="reread"){showHome();return;}
  state.shownId=null;
  startWork(drawNext(),0);
}
// ---- ホームと棚 ----
function shelfWorks(kind){return WORKS.filter((w)=>state.shelf[w.id]&&state.shelf[w.id][kind]);}
function showHome(){
  el["home-liked"].textContent=`いいねした話　${shelfWorks("liked").length}本`;
  el["home-saved"].textContent=`保存した話　${shelfWorks("saved").length}本`;
  el["home-stats"].textContent=state.readCount?`これまで ${state.readCount} 本読みました`:"";
  // 読みかけがあれば、その続きから開くことをボタンで示す
  el["home-random"].textContent=hasInProgress()?"続きを読む":"ランダムに読む";
  showScreen("home");
}
const LIBRARY_PAGE_SIZE=6;
let libraryKind="liked", libraryPage=0;
function showLibrary(kind){
  libraryKind=kind;libraryPage=0;
  renderLibrary();
  showScreen("library");
}
function renderLibrary(){
  const kind=libraryKind;
  el["library-heading"].textContent=kind==="liked"?"いいねした話":"保存した話";
  el["library-list"].innerHTML="";
  const items=shelfWorks(kind);
  const pages=Math.max(1,Math.ceil(items.length/LIBRARY_PAGE_SIZE));
  libraryPage=Math.min(Math.max(libraryPage,0),pages-1);
  if(!items.length){
    const p=document.createElement("p");p.className="library-empty";p.textContent="まだありません";
    el["library-list"].appendChild(p);
  }
  for(const work of items.slice(libraryPage*LIBRARY_PAGE_SIZE,(libraryPage+1)*LIBRARY_PAGE_SIZE)){
    const item=document.createElement("button");item.type="button";item.className="library-item";
    const t=document.createElement("span");t.className="library-item-title";t.textContent=work.title;
    const a=document.createElement("span");a.className="library-item-author";a.textContent=work.author+(work.ai?"　AI":"");
    item.append(t,a);
    item.addEventListener("click",()=>startWork(work.id,0,"reread"));
    el["library-list"].appendChild(item);
  }
  el["library-page-info"].textContent=items.length?`${libraryPage+1} / ${pages}`:"";
  el["library-prev"].disabled=libraryPage<=0;
  el["library-next"].disabled=libraryPage>=pages-1;
}
el["library-prev"].addEventListener("click",()=>{libraryPage--;renderLibrary();});
el["library-next"].addEventListener("click",()=>{libraryPage++;renderLibrary();});
// ---- イベント ----
el["cover-start"].addEventListener("click",()=>{markCoverSeen();startRandom();});
el.reader.addEventListener("click",(e)=>{
  const rect=el.reader.getBoundingClientRect();
  if(e.clientX-rect.left<rect.width*0.18)prevPage();else nextPage();
});
document.addEventListener("keydown",(e)=>{
  if(el.reader.hidden)return;
  if(e.key==="ArrowRight"||e.key===" ")nextPage();
  if(e.key==="ArrowLeft")prevPage();
});
el["reveal-like"].addEventListener("click",()=>{
  const s=ensureShelf(state.currentId);
  if(s.likes>=LIKE_MAX)return; // 1作品10回で打ち止め
  s.likes++;s.liked=true;
  queueLikeSend(state.currentId);
  saveState();renderRevealActions();
  const btn=el["reveal-like"];
  btn.classList.remove("pop");void btn.offsetWidth;btn.classList.add("pop");
});
el["reveal-save"].addEventListener("click",()=>{
  const s=ensureShelf(state.currentId);s.saved=!s.saved;
  logEvent(s.saved?"save":"unsave",{work:state.currentId});saveState();renderRevealActions();
});
// シェア（開示画面）。「名前で選ばない出会い」を売りにするため、作品名・作者は伏せた文面にする。
// 代替案: 読んだ作品への言及として作者名だけ入れる（例:「知らないまま読んだら、○○だった。ひとくち文庫」）。
//         作品名まで明かすと次の読者の出会いを奪うため、入れるなら作者名までが上限。
const SHARE_URL="https://smsususu.github.io/hitokuchi/";
const SHARE_TEXT="タイトルも作者も知らないまま読んで、最後に明かされた。ひとくち文庫";
let toastTimer=0;
function showToast(message,long){
  el.toast.textContent=message;el.toast.hidden=false;
  el.toast.classList.toggle("toast-long",!!long);
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>{el.toast.hidden=true;},long?6000:2400);
}
el["reveal-footer"].addEventListener("click",()=>{
  const full=el["reveal-footer"].dataset.full;
  if(full)showToast(full,true);
});
async function copyShareText(){
  try{await navigator.clipboard.writeText(SHARE_TEXT+"\n"+SHARE_URL);showToast("シェア文をコピーしました");}
  catch(e){showToast("コピーできませんでした");}
}
el["reveal-share"].addEventListener("click",async()=>{
  logEvent("share",{work:state.currentId});
  if(navigator.share){
    try{await navigator.share({title:"ひとくち文庫",text:SHARE_TEXT,url:SHARE_URL});return;}
    catch(e){if(e&&e.name==="AbortError")return;/* 失敗時はフォールバックへ */}
  }
  const intent="https://twitter.com/intent/tweet?text="+encodeURIComponent(SHARE_TEXT+"\n"+SHARE_URL);
  const opened=window.open(intent,"_blank","noopener");
  if(!opened)copyShareText(); // ポップアップが開けない環境ではコピーに倒す
});
el["reveal-back"].addEventListener("click",()=>{flushPendingLikes();renderPage();showScreen("reader");});
el["reveal-next"].addEventListener("click",goNext);
el["home-random"].addEventListener("click",startRandom);
el["home-liked"].addEventListener("click",()=>showLibrary("liked"));
el["home-saved"].addEventListener("click",()=>showLibrary("saved"));
el["library-back"].addEventListener("click",showHome);
// メニュー
function canQuit(){return !el.reader.hidden&&state.mode==="random";}
function openMenu(){el["sheet-quit"].hidden=!canQuit();el["sheet-backdrop"].hidden=false;el["menu-button"].setAttribute("aria-expanded","true");}
function closeMenu(){el["sheet-backdrop"].hidden=true;el["menu-button"].setAttribute("aria-expanded","false");}
el["menu-button"].addEventListener("click",()=>{el["sheet-backdrop"].hidden?openMenu():closeMenu();});
el["sheet-close"].addEventListener("click",closeMenu);
el["sheet-backdrop"].addEventListener("click",(e)=>{if(e.target===el["sheet-backdrop"])closeMenu();});
document.addEventListener("keydown",(e)=>{if(e.key==="Escape"&&!el["sheet-backdrop"].hidden)closeMenu();});
el["sheet-home"].addEventListener("click",()=>{flushPendingLikes();closeMenu();showHome();});
el["sheet-cover"].addEventListener("click",()=>{flushPendingLikes();closeMenu();showCover();});
el["sheet-copy"].addEventListener("click",copyResult);
el["sheet-quit"].addEventListener("click",()=>{closeMenu();if(canQuit())el["quit-backdrop"].hidden=false;});
el["quit-cancel"].addEventListener("click",()=>{el["quit-backdrop"].hidden=true;});
el["quit-backdrop"].addEventListener("click",(e)=>{if(e.target===el["quit-backdrop"])el["quit-backdrop"].hidden=true;});
el["quit-reveal"].addEventListener("click",()=>{el["quit-backdrop"].hidden=true;dropWork("reveal");showReveal();});
el["quit-skip"].addEventListener("click",()=>{el["quit-backdrop"].hidden=true;dropWork("skip");state.shownId=null;startWork(drawNext(),0);});
// 設定
const rootEl=document.documentElement;
function repaginate(){
  if(!state.pages.length||!state.currentId)return;
  const offset=state.pages.slice(0,state.page).join("").length;
  const pages=splitIntoPages(currentWork().body);
  let acc=0,page=pages.length-1;
  for(let i=0;i<pages.length;i++){if(offset<acc+pages[i].length){page=i;break;}acc+=pages[i].length;}
  state.pages=pages;state.page=page;
  if(!el.reader.hidden)renderPage();
}
let resizeTimer=0;
window.addEventListener("resize",()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(repaginate,150);});
function applyFontSize(v){
  rootEl.dataset.fontsize=v;
  const r=document.querySelector(`input[name="fontsize"][value="${v}"]`);if(r)r.checked=true;
  repaginate();
}
document.querySelectorAll('input[name="fontsize"]').forEach((r)=>{
  r.addEventListener("change",()=>{applyFontSize(r.value);try{localStorage.setItem("atogaki_fontsize",r.value);}catch(e){}});
});
function applyTheme(t){rootEl.dataset.theme=t;document.getElementById("dark-toggle").setAttribute("aria-checked",String(t==="dark"));}
document.getElementById("dark-toggle").addEventListener("click",()=>{
  const next=rootEl.dataset.theme==="dark"?"light":"dark";applyTheme(next);
  try{localStorage.setItem("atogaki_theme",next);}catch(e){}
});
try{applyFontSize(localStorage.getItem("atogaki_fontsize")||"medium");applyTheme(localStorage.getItem("atogaki_theme")||"light");}
catch(e){applyFontSize("medium");applyTheme("light");}
// コメント（開示画面のみ）。受け取り口（receiver_v2.gs.txt）と合わせた実仕様:
//   取得: GET {COMMENT_ENDPOINT}?work={workId} -> JSON配列 [{name, text, at}]（atはミリ秒epoch）
//   送信: POST {COMMENT_ENDPOINT}  body=JSON {kind:"comment", work, name, text, uid}
//         （mode:"no-cors"、Content-Typeはtext/plainでプリフライト回避）
//   未設定・取得失敗時は従来の端末内保存（localStorage）にフォールバックする。
//   共有モードでは他人のコメントを消せないため削除ボタンは出さない（自分の投稿もサーバー側では消えない）。
function loadComments(){try{return JSON.parse(localStorage.getItem("atogaki_comments")||"{}");}catch(e){return{};}}
function saveLocalComment(workId,name,text){
  const all=loadComments();if(!all[workId])all[workId]=[];
  all[workId].push({name,text,at:Date.now()});
  try{localStorage.setItem("atogaki_comments",JSON.stringify(all));}catch(e){}
}
let currentComments={workId:null,list:[],shared:false};
function buildCommentItem(workId,c,index,shared,compact){
  const item=document.createElement("div");item.className="comment-item";
  const avatar=document.createElement("span");avatar.className="comment-avatar";avatar.setAttribute("aria-hidden","true");
  avatar.textContent=(c.name||"読").trim().charAt(0)||"読";
  const main=document.createElement("div");main.className="comment-main";
  const head=document.createElement("p");head.className="comment-head";head.textContent=c.name||"読者";
  const body=document.createElement("p");body.className="comment-body";body.textContent=c.text||"";
  main.append(head,body);
  item.append(avatar,main);
  if(!shared&&!compact){
    const del=document.createElement("button");
    del.type="button";del.className="comment-delete";del.textContent="削除";
    del.addEventListener("click",()=>{
      const all=loadComments();all[workId].splice(index,1);
      try{localStorage.setItem("atogaki_comments",JSON.stringify(all));}catch(e){}
      renderComments(workId);
    });
    main.appendChild(del);
  }
  return item;
}
function renderCommentList(workId,list,shared){
  currentComments={workId,list,shared};
  if(state.currentId===workId)el["reveal-comment-count"].textContent=formatCount(list.length);
  // 開示画面は最新2件のプレビューだけ（1画面に収める）
  const preview=el["comment-list"];preview.innerHTML="";
  if(!list.length){
    const p=document.createElement("p");p.className="comment-empty";p.textContent="まだ感想はありません。";
    preview.appendChild(p);
  }else{
    list.slice(-2).reverse().forEach((c,i)=>{
      preview.appendChild(buildCommentItem(workId,c,list.length-1-i,shared,true));
    });
  }
  const allBtn=el["comment-all"];
  allBtn.hidden=list.length<=2;
  allBtn.textContent=`感想をすべて見る（${list.length}件）`;
  // シート内は全件（シート内だけスクロール可）
  const sheetList=el["comment-sheet-list"];sheetList.innerHTML="";
  if(!list.length){
    const p=document.createElement("p");p.className="comment-empty";p.textContent="まだ感想はありません。最初の感想を書いてみてください。";
    sheetList.appendChild(p);
  }else{
    list.forEach((c,index)=>sheetList.appendChild(buildCommentItem(workId,c,index,shared,false)));
  }
}
async function renderComments(workId){
  if(COMMENT_ENDPOINT){
    try{
      const res=await fetch(COMMENT_ENDPOINT+"?work="+encodeURIComponent(workId));
      if(!res.ok)throw new Error(res.status);
      const list=await res.json();
      if(!Array.isArray(list))throw new Error("bad format");
      if(state.currentId===workId)renderCommentList(workId,list,true);
      return;
    }catch(e){/* フォールバックへ */}
  }
  renderCommentList(workId,loadComments()[workId]||[],false);
}
// コメント投稿はYouTube方式: 開示画面のコメント円ボタンをタップすると
// 下からシートが開き、そこで入力して投稿する。送信仕様は従来どおり。
let commentDraftWorkId=null; // 下書きがどの作品のものか（作品が変わったら破棄）
let commentPosting=false;
function updateCommentAvatar(){
  const initial=el["comment-name"].value.trim().charAt(0)||"読";
  el["comment-sheet-avatar"].textContent=initial;
}
function updateCommentCount(){
  const len=el["comment-input"].value.length;
  el["comment-count"].textContent=`${len} / 200`;
  el["comment-post"].disabled=commentPosting||!el["comment-input"].value.trim();
}
// キーボード表示時もシートが隠れないよう、見えている範囲（visualViewport）に合わせる
function fitCommentSheet(){
  const vv=window.visualViewport, backdrop=el["comment-sheet-backdrop"];
  if(!vv||backdrop.hidden)return;
  backdrop.style.height=vv.height+"px";
  backdrop.style.top=vv.offsetTop+"px";
}
let commentSheetOpener=null;
function openCommentSheet(focusInput){
  commentSheetOpener=document.activeElement;
  if(commentDraftWorkId!==state.currentId){
    el["comment-input"].value="";commentDraftWorkId=state.currentId;
  }
  updateCommentAvatar();updateCommentCount();
  el["comment-sheet"].style.transform="";
  el["comment-sheet-backdrop"].hidden=false;
  fitCommentSheet();
  const list=el["comment-sheet-list"];
  list.scrollTop=list.scrollHeight; // 最新の感想が見える位置から
  if(focusInput!==false)el["comment-input"].focus();
}
function closeCommentSheet(){
  el["comment-sheet-backdrop"].hidden=true;
  el["comment-sheet-backdrop"].style.height="";
  el["comment-sheet-backdrop"].style.top="";
  (commentSheetOpener||el["reveal-comment"]).focus();
}
el["reveal-comment"].addEventListener("click",()=>openCommentSheet(true));
el["comment-all"].addEventListener("click",()=>openCommentSheet(false));
el["comment-close"].addEventListener("click",closeCommentSheet);
el["comment-cancel"].addEventListener("click",closeCommentSheet);
el["comment-sheet-backdrop"].addEventListener("click",(e)=>{
  if(e.target===el["comment-sheet-backdrop"])closeCommentSheet();
});
document.addEventListener("keydown",(e)=>{
  if(e.key==="Escape"&&!el["comment-sheet-backdrop"].hidden)closeCommentSheet();
});
if(window.visualViewport){
  window.visualViewport.addEventListener("resize",fitCommentSheet);
  window.visualViewport.addEventListener("scroll",fitCommentSheet);
}
// シート上部を下へドラッグして閉じる（下スワイプ相当）
let commentDragY=null;
el["comment-sheet-head"].addEventListener("pointerdown",(e)=>{
  if(e.target===el["comment-close"])return;
  commentDragY=e.clientY;
});
window.addEventListener("pointermove",(e)=>{
  if(commentDragY===null)return;
  const dy=Math.max(0,e.clientY-commentDragY);
  el["comment-sheet"].style.transform=dy?`translateY(${dy}px)`:"";
});
window.addEventListener("pointerup",(e)=>{
  if(commentDragY===null)return;
  const dy=e.clientY-commentDragY;commentDragY=null;
  el["comment-sheet"].style.transform="";
  if(dy>70)closeCommentSheet();
});
el["comment-name"].addEventListener("input",updateCommentAvatar);
el["comment-input"].addEventListener("input",updateCommentCount);
el["comment-post"].addEventListener("click",async()=>{
  const text=el["comment-input"].value.trim();if(!text||commentPosting)return;
  const name=el["comment-name"].value.trim()||"読者";
  const workId=state.currentId;
  commentPosting=true;updateCommentCount();
  try{localStorage.setItem("atogaki_comment_name",name);}catch(e){}
  let shared=false;
  if(COMMENT_ENDPOINT){
    try{
      await fetch(COMMENT_ENDPOINT,{method:"POST",mode:"no-cors",headers:{"Content-Type":"text/plain"},body:JSON.stringify({kind:"comment",work:workId,name,text,uid:getUid()})});
      shared=true;
    }catch(e){/* フォールバックへ */}
  }
  logEvent("comment",{work:workId});
  el["comment-input"].value="";commentDraftWorkId=null;
  commentPosting=false;updateCommentAvatar();updateCommentCount();
  showToast("投稿しました");
  if(shared){
    // no-corsでは成否が分からないため、少し待って再取得する（シートは開いたまま一覧を更新）
    setTimeout(async()=>{
      await renderComments(workId);
      const list=el["comment-sheet-list"];list.scrollTop=list.scrollHeight;
    },800);
  }else{
    saveLocalComment(workId,name,text);
    renderComments(workId);
    const list=el["comment-sheet-list"];list.scrollTop=list.scrollHeight;
  }
});
try{el["comment-name"].value=localStorage.getItem("atogaki_comment_name")||"";}catch(e){}
updateCommentAvatar();updateCommentCount();
// 初期表示
loadState();
logEvent("open",{date:localDate(Date.now()),group:GROUP});
// 2回目以降はホーム画面から（開いた瞬間に読み始めない。2026-12-15）
if(!coverSeen())showCover();else showHome();
