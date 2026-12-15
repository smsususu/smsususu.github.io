"use strict";
// 『ひとくち文庫』ランダム無限＋検証ログ
// 表紙（初回のみ）→ ランダムな掌編（タップ送り）→ 開示 → 次のランダム作品（上限なし）
const WORKS = window.ATOGAKI_WORKS || [];
const BY_ID = new Map(WORKS.map((w) => [w.id, w]));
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
  reads: [],      // 読んだ（読了・やめた）時刻の記録。読書の足あと用
  history: [],    // 読書履歴 [{id,t}]（新しい順）。読み終えた作品と「作者を見て次へ」でやめた作品
  shownId: null,
  shownAt: 0,
};
const el = {};
["progress","menu-button","home","home-date","home-random","stats","stats-total","stats-week","stats-streak","stats-back",
 "library","library-heading","library-list","library-prev","library-page-info","library-next","library-back","reader","reader-head","page-text","page-indicator",
 "reveal","reveal-count","reveal-title","reveal-author","reveal-ai-label","reveal-footer","reveal-like","reveal-like-count","reveal-share","reveal-next","toast",
 "sheet-backdrop","sheet-search","search-input","sheet-home","sheet-liked","sheet-history","sheet-stats","sheet-quit","sheet-close",
 "quit-backdrop","quit-reveal","quit-skip","quit-cancel"].forEach((id)=>{el[id]=document.getElementById(id);});

// ---- ページ分割（既存ロジック再利用） ----
// 本文は縦書き（2026-12-15）。1ページの高さを決めて --page-h に入れ、横幅に収まる分だけを1ページにする
function textLimit(){
  const app=document.getElementById("app");
  const appH=app.clientHeight, appW=app.clientWidth;
  const pageH=Math.max(200,Math.floor(appH-48-40-36-appH*0.05));
  document.documentElement.style.setProperty("--page-h",pageH+"px");
  return appW-56-8;
}
function getProbe(){
  let probe=document.getElementById("page-probe");
  if(!probe){probe=document.createElement("div");probe.id="page-probe";probe.className="page-text";probe.setAttribute("aria-hidden","true");document.getElementById("app").appendChild(probe);}
  return probe;
}
// 読み仮名：本文の「｜親字《よみ》」を <ruby> にして置く（文字はすべて textContent で入れ、HTMLとしては読まない）
const RUBY_RE=/｜([^《]*)《([^》]*)》/g;
function plainText(s){return String(s).replace(RUBY_RE,"$1");}
// 青空文庫の繰り返し記号「／＼」「／″＼」は、縦書き用の「〳〵」「〴〵」で出す（表示だけ。本文のデータは変えない）
function kunoji(t){return t.replace(/／″＼/g,"〴〵").replace(/／＼/g,"〳〵");}
function fillText(node,str){
  str=kunoji(String(str));
  node.textContent="";
  let i=0;
  for(const m of String(str).matchAll(RUBY_RE)){
    if(m.index>i)node.appendChild(document.createTextNode(str.slice(i,m.index)));
    const r=document.createElement("ruby");r.appendChild(document.createTextNode(m[1]));
    const rt=document.createElement("rt");rt.textContent=m[2];r.appendChild(rt);
    node.appendChild(r);i=m.index+m[0].length;
  }
  if(i<str.length)node.appendChild(document.createTextNode(str.slice(i)));
}
function splitIntoPages(body){
  const probe=getProbe(), limit=textLimit();
  const trim=(t)=>t.replace(/^\n+/,"").replace(/\n+$/,"");
  const fits=(t)=>{fillText(probe,trim(t));return probe.offsetWidth<=limit;};
  const hasLayout=limit>0&&probe.offsetHeight>0; // 試験環境など、測れないときは1文ずつ
  let units=body.match(/[^。！？]+[。！？]+[」』）)]*|[^。！？]+$/g)||[body];
  // 1文が1ページに入りきらないときは、入るところで割る（読み仮名の付いた語は割らない）
  if(hasLayout){
    const out=[];
    for(const u of units){
      if(fits(u)){out.push(u);continue;}
      let atoms=u.match(/｜[^《]*《[^》]*》|[\s\S]/g);
      while(atoms.length){
        let lo=1,hi=atoms.length;
        while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(fits(atoms.slice(0,mid).join("")))lo=mid;else hi=mid-1;}
        out.push(atoms.slice(0,lo).join(""));atoms=atoms.slice(lo);
      }
    }
    units=out;
  }
  const pages=[];let current=[];
  for(const u of units){
    if(current.length&&!fits(current.join("")+u)){pages.push(current);current=[u];}else current.push(u);
  }
  if(current.length)pages.push(current);
  if(hasLayout){
    // 最後のページには「—了—」が入るので、その分の余白を見る
    const END="\n\n—了—";
    const last=pages[pages.length-1];
    if(last.length>1&&!fits(last.join("")+END))pages.push([last.pop()]);
    if(pages.length>1){
      const tail=pages[pages.length-1].join(""),prev=pages[pages.length-2].join("");
      if(tail.length<60&&fits(prev+tail+END))pages[pages.length-2].push(...pages.pop());
    }
  }else if(pages.length>1&&pages[pages.length-1].join("").length<60&&fits(pages[pages.length-2].join("")+pages[pages.length-1].join(""))){
    pages[pages.length-2].push(...pages.pop());
  }
  return pages.map((p)=>trim(p.join("")));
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
// 受け取り口（Apps Scriptウェブアプリ）。読書ログの自動送信といいねの集計に使う（感想は2026-12-15に廃止）。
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
const LOG_SEND_TYPES=new Set(["open","show","finish","drop","like","unlike","relike","share"]);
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
// ---- 状態保存 ----
function saveState(){
  try{localStorage.setItem(STATE_KEY,JSON.stringify({currentId:state.currentId,page:state.page,bag:state.bag,shelf:state.shelf,readCount:state.readCount,history:state.history,reads:state.reads}));}catch(e){}
}
function loadState(){
  try{
    const saved=JSON.parse(localStorage.getItem(STATE_KEY)||"null");if(!saved)return;
    if(saved.currentId&&BY_ID.has(saved.currentId))state.currentId=saved.currentId;
    if(typeof saved.page==="number")state.page=saved.page;
    if(Array.isArray(saved.bag))state.bag=saved.bag.filter((id)=>BY_ID.has(id));
    if(saved.shelf&&typeof saved.shelf==="object")state.shelf=saved.shelf;
    for(const id of Object.keys(state.shelf))ensureShelf(id); // 前の版の形を今の形にそろえる
    if(typeof saved.readCount==="number")state.readCount=saved.readCount;
    if(Array.isArray(saved.reads))state.reads=saved.reads.filter((t)=>typeof t==="number"&&t>0);
    if(Array.isArray(saved.history))state.history=saved.history.filter((h)=>h&&BY_ID.has(h.id));
    else{
      // 読書履歴を持っていない前の版から：読み終えた作品を履歴に入れる（読んだ順は分からないので作品順）
      state.history=Object.keys(state.shelf).filter((id)=>BY_ID.has(id)&&state.shelf[id].finished).map((id)=>({id,t:0}));
    }
    // 足あとの記録を持っていない前の版から：履歴の時刻を使う
    if(!Array.isArray(saved.reads))state.reads=state.history.map((h)=>h.t).filter((t)=>t>0).sort((a,b)=>a-b);
  }catch(e){}
}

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
const SCREENS=["home","stats","library","reader","reveal"];
function showScreen(name){
  if(el.toast&&el.toast.classList.contains("toast-long"))hideToast(); // 画面が変わったら底本・出典の詳細は閉じる
  for(const s of SCREENS)el[s].hidden=s!==name;
  renderProgress(name);
}
function renderProgress(screenName){
  el.progress.innerHTML="";
  if(screenName!=="reader")return; // 感想画面では進み具合の線を出さない（2026-12-15）
  const total=Math.max(state.pages.length,1);
  for(let i=0;i<total;i++){
    const seg=document.createElement("div");seg.className="segment";
    if(screenName==="reveal"||i<state.page)seg.classList.add("done");
    else if(i===state.page)seg.classList.add("current");
    el.progress.appendChild(seg);
  }
}
function currentWork(){return BY_ID.get(state.currentId);}
function startWork(id,page,mode){
  state.mode=mode||"random";state.currentId=id;
  state.pages=splitIntoPages(BY_ID.get(id).body);
  state.page=Math.min(page||0,state.pages.length-1);
  if(state.mode==="random"&&state.shownId!==id){
    state.shownId=id;state.shownAt=Date.now();
    logEvent("show",{work:id,chars:plainText(BY_ID.get(id).body).length,resumed:state.page>0});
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
  fillText(el["page-text"],state.pages[state.page]);
  if(isLast){const m=document.createElement("span");m.className="end-mark";m.textContent="—了—";el["page-text"].appendChild(m);}
  el["page-indicator"].textContent=state.pages.length>1?`${state.page+1} / ${state.pages.length}`:"";
  renderProgress("reader");
}
function nextPage(){
  if(state.page<state.pages.length-1){state.page++;saveState();renderPage();}
  else if(state.mode==="reread")showReveal();
  else if(state.mode==="search")finishChosen();
  else finishWork();
}
function prevPage(){if(state.page>0){state.page--;saveState();renderPage();}}
function ensureShelf(id){
  if(!state.shelf[id])state.shelf[id]={liked:false,likes:0,saved:false,finished:false,dropped:false};
  const s=state.shelf[id];
  // いいねは1作品1回（押す／外す）。前の版の連打（likes 2〜10）は1回にまとめる（2026-12-15）
  if(typeof s.likes!=="number")s.likes=s.liked?1:0;
  if(s.likes>1)s.likes=1;
  s.liked=s.likes>0;
  // 受け取り口へ「like」を送ったか。前の版でいいね済みなら送信済みとみなす
  if(typeof s.likeSent!=="boolean")s.likeSent=s.likes>0;
  return s;
}
// 読書履歴に入れる（同じ作品はいちばん上に移す）
function addRead(){state.reads.push(Date.now());if(state.reads.length>2000)state.reads=state.reads.slice(-2000);}
// 読書の足あと：これまで・今週（月曜から）・続けて読んだ日（今日か昨日まで続いていれば数える）
function readingStats(now){
  now=now||Date.now();
  const d=new Date(now);d.setHours(0,0,0,0);
  const monday=new Date(d);monday.setDate(d.getDate()-((d.getDay()+6)%7));
  const week=state.reads.filter((t)=>t>=monday.getTime()).length;
  const days=new Set(state.reads.map(localDate));
  const day=new Date(d);
  if(!days.has(localDate(day.getTime())))day.setDate(day.getDate()-1);
  let streak=0;
  while(days.has(localDate(day.getTime()))){streak++;day.setDate(day.getDate()-1);}
  return {total:state.readCount,week,streak};
}
function showStats(){
  const st=readingStats();
  el["stats-total"].textContent=st.total.toLocaleString("ja-JP");
  el["stats-week"].textContent=String(st.week);
  el["stats-streak"].textContent=String(st.streak);
  showScreen("stats");
}
function addHistory(id){
  state.history=state.history.filter((h)=>h.id!==id);
  state.history.unshift({id,t:Date.now()});
}
function finishWork(){
  const s=ensureShelf(state.currentId);
  addHistory(state.currentId);
  if(!s.finished&&!s.dropped){state.readCount++;addRead();}
  s.finished=true;s.dropped=false;
  logEvent("finish",{work:state.currentId,secs:secsSinceShown()});
  saveState();showReveal();
}
// 検索から選んで読んだ話：履歴と本数には入れるが、題名を伏せた読み方ではないので記録（スプレッドシート）には送らない
function finishChosen(){
  const s=ensureShelf(state.currentId);
  addHistory(state.currentId);
  if(!s.finished&&!s.dropped){state.readCount++;addRead();}
  s.finished=true;s.dropped=false;
  saveState();showReveal();
}
function dropWork(kind){
  const s=ensureShelf(state.currentId);
  if(!s.finished&&!s.dropped){state.readCount++;addRead();}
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
  // 底本の行は途中で切れて読めないので、小さなリンクに畳む。押すと全文を出す（2026-12-15）
  const footer=(work.footer||"").replace(/\s+/g," ").trim();
  el["reveal-footer"].textContent="底本・出典";
  el["reveal-footer"].dataset.full=work.footer||"";
  el["reveal-footer"].hidden=!footer;
  el["reveal-next"].textContent=(state.mode==="reread"||state.mode==="search")?"ホームに戻る":"次の作品へ";
  resetRevealCounts(work.id);
  renderRevealActions();
  fetchCounts(work.id);
  showScreen("reveal");
}
// ---- いいね（1回押す／もう一度押すと外れる）・集計表示 ----
// 集計API（受け取り口v3）から取った総数と、取得時点の自分の分。
// 表示 = 総数 + （自分の現在の分 - 取得時点の自分の分）で、自分の操作を即時反映し二重計上を避ける。
let countsBase=null; // {workId, likes, ownLikes}
function resetRevealCounts(workId){
  const s=ensureShelf(workId);
  countsBase={workId,likes:null,ownLikes:s.likes};
}
function formatCount(n){return n===null||n===undefined?"—":n.toLocaleString("ja-JP");}
function renderRevealActions(){
  const s=ensureShelf(state.currentId);
  el["reveal-like"].classList.toggle("selected",s.likes>0);
  el["reveal-like"].setAttribute("aria-pressed",String(s.likes>0));
  if(countsBase&&countsBase.workId===state.currentId&&countsBase.likes!==null){
    el["reveal-like-count"].textContent=formatCount(Math.max(0,countsBase.likes+(s.likes-countsBase.ownLikes)));
  }else{
    // 集計が取れるまでは、いいねは自分の分だけ
    el["reveal-like-count"].textContent=formatCount(s.likes);
  }
}
async function fetchCounts(workId){
  if(!COMMENT_ENDPOINT)return;
  try{
    const res=await fetch(COMMENT_ENDPOINT+"?counts="+encodeURIComponent(workId));
    if(!res.ok)throw new Error(res.status);
    const data=await res.json();
    if(typeof data.likes!=="number")throw new Error("bad format");
    if(state.currentId!==workId||!countsBase||countsBase.workId!==workId)return;
    countsBase.likes=data.likes;
    renderRevealActions();
  }catch(e){/* 失敗時は自分の分だけ表示のまま */}
}
// いいねの送信：1作品につき1端末1回だけ「like」(n=1)を送る。外したときは「unlike」を記録として送る。
// 受け取り口の集計は like の n を足す前提なので、外しても総数は減らない（付け直しても増えない）。
function goNext(){
  if(state.mode==="reread"||state.mode==="search"){showHome();return;}
  state.shownId=null;
  startWork(drawNext(),0);
}
// ---- ホームと棚 ----
// いいねした話：いいねした作品（前の版で「保存」した作品もここに含める）
function likedWorks(){return WORKS.filter((w)=>{const s=state.shelf[w.id];return s&&(s.likes>0||s.liked||s.saved);});}
function historyWorks(){return state.history.map((h)=>BY_ID.get(h.id)).filter(Boolean);}
// 検索：作品名と作者名を同じ欄で。全角半角・カタカナひらがな・空白の違いは気にしない
let searchQuery="";
function normalizeForSearch(t){
  return String(t||"").normalize("NFKC").toLowerCase().replace(/[\s　・]/g,"")
    .replace(/[\u30a1-\u30f6]/g,(c)=>String.fromCharCode(c.charCodeAt(0)-0x60));
}
function searchWorks(q){
  const words=String(q||"").split(/[\s　]+/).map(normalizeForSearch).filter(Boolean);
  if(!words.length)return [];
  return WORKS.filter((w)=>{const hay=normalizeForSearch(w.title)+" "+normalizeForSearch(w.author);return words.every((x)=>hay.includes(x));});
}
function listWorks(kind){return kind==="search"?searchWorks(searchQuery):kind==="history"?historyWorks():likedWorks();}
function makeWorkItem(work){
  const item=document.createElement("button");item.type="button";item.className="library-item";
  const t=document.createElement("span");t.className="library-item-title";t.textContent=work.title;
  const a=document.createElement("span");a.className="library-item-author";a.textContent=work.author+(work.ai?"　AI":"");
  item.append(t,a);
  item.addEventListener("click",()=>{
    const sh=ensureShelf(work.id);
    // 検索で見つけた話は、まだ読んでいなければ「検索から」として読む（読み終えると履歴に入る）
    const mode=(libraryKind==="search"&&!sh.finished&&!sh.dropped)?"search":"reread";
    if(mode==="search")state.bag=state.bag.filter((id)=>id!==work.id);
    startWork(work.id,0,mode);
  });
  return item;
}
function showHome(){
  const now=new Date(),wd=["日","月","火","水","木","金","土"];
  el["home-date"].textContent=`${now.getFullYear()}年${now.getMonth()+1}月${now.getDate()}日（${wd[now.getDay()]}）`;
  // 読みかけがあれば、その続きから開くことをボタンで示す
  el["home-random"].textContent=hasInProgress()?"続きを読む":"読む";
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
  el["library-heading"].textContent=kind==="search"?`「${searchQuery}」の検索結果`:kind==="history"?"読書履歴":"いいねした話";
  el["library-list"].innerHTML="";
  const items=listWorks(kind);
  const pages=Math.max(1,Math.ceil(items.length/LIBRARY_PAGE_SIZE));
  libraryPage=Math.min(Math.max(libraryPage,0),pages-1);
  if(!items.length){
    const p=document.createElement("p");p.className="library-empty";p.textContent=kind==="search"?"見つかりませんでした":"まだありません";
    el["library-list"].appendChild(p);
  }
  for(const work of items.slice(libraryPage*LIBRARY_PAGE_SIZE,(libraryPage+1)*LIBRARY_PAGE_SIZE)){
    el["library-list"].appendChild(makeWorkItem(work));
  }
  el["library-page-info"].textContent=items.length?`${libraryPage+1} / ${pages}`:"";
  el["library-prev"].disabled=libraryPage<=0;
  el["library-next"].disabled=libraryPage>=pages-1;
}
el["library-prev"].addEventListener("click",()=>{libraryPage--;renderLibrary();});
el["library-next"].addEventListener("click",()=>{libraryPage++;renderLibrary();});
// ---- イベント ----
// スワイプでもめくる（2026-12-16）。縦書きの本と同じ向き：指を右へ払うと次のページ、左へ払うと前のページ
// 横に40px以上、縦の動きの1.5倍以上、0.8秒以内のときだけスワイプとみなす。スワイプのあとに来るクリックは無視する
let swipeStart=null,swipeAt=0;
el.reader.addEventListener("pointerdown",(e)=>{if(e.isPrimary!==false)swipeStart={x:e.clientX,y:e.clientY,t:Date.now()};});
el.reader.addEventListener("pointercancel",()=>{swipeStart=null;});
el.reader.addEventListener("pointerup",(e)=>{
  const s=swipeStart;swipeStart=null;if(!s)return;
  const dx=e.clientX-s.x,dy=e.clientY-s.y;
  if(Math.abs(dx)<40||Math.abs(dx)<Math.abs(dy)*1.5||Date.now()-s.t>800)return;
  swipeAt=Date.now();
  if(dx>0)nextPage();else prevPage();
});
el.reader.addEventListener("click",(e)=>{
  if(Date.now()-swipeAt<500)return; // スワイプの直後に来るクリックでもう1ページ進まないように
  const rect=el.reader.getBoundingClientRect();
  // 縦書きなので、右端（18%）で前のページ、それ以外（左側）で次のページ
  if(e.clientX-rect.left>rect.width*0.82)prevPage();else nextPage();
});
document.addEventListener("keydown",(e)=>{
  if(el.reader.hidden)return;
  if(e.key==="ArrowLeft"||e.key===" ")nextPage();
  if(e.key==="ArrowRight")prevPage();
});
el["reveal-like"].addEventListener("click",()=>{
  const s=ensureShelf(state.currentId);
  const on=!(s.likes>0);
  s.likes=on?1:0;s.liked=on;
  if(on&&!s.likeSent){s.likeSent=true;logEvent("like",{work:state.currentId,n:1});}
  else logEvent(on?"relike":"unlike",{work:state.currentId});
  saveState();renderRevealActions();
  const btn=el["reveal-like"];
  btn.classList.remove("pop");
  if(on){void btn.offsetWidth;btn.classList.add("pop");}
});
// シェア（開示画面）。「名前で選ばない出会い」を売りにするため、作品名・作者は伏せた文面にする。
// 代替案: 読んだ作品への言及として作者名だけ入れる（例:「知らないまま読んだら、○○だった。ひとくち文庫」）。
//         作品名まで明かすと次の読者の出会いを奪うため、入れるなら作者名までが上限。
const SHARE_URL="https://smsususu.github.io/hitokuchi/";
const SHARE_TEXT="タイトルも作者も知らないまま読んで、最後に明かされた。ひとくち文庫";
let toastTimer=0;
// 短い知らせは2.4秒で消える。底本・出典の詳細（long）は×ボタンで閉じるまで出しておく（2026-12-16）
function hideToast(){clearTimeout(toastTimer);el.toast.hidden=true;}
function showToast(message,long){
  el.toast.textContent="";
  const text=document.createElement("span");text.className="toast-text";text.textContent=message;el.toast.appendChild(text);
  el.toast.classList.toggle("toast-long",!!long);
  clearTimeout(toastTimer);
  if(long){
    const close=document.createElement("button");close.type="button";close.className="toast-close";close.id="toast-close";
    close.setAttribute("aria-label","閉じる");close.textContent="×";
    close.addEventListener("click",(e)=>{e.stopPropagation();hideToast();});
    el.toast.appendChild(close);
  }else toastTimer=setTimeout(hideToast,2400);
  el.toast.hidden=false;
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
// 感想画面の右側（本文で前に戻るのと同じ右18%）をタップすると本文の最後のページに戻る。ボタンの上は除く（2026-12-15）
el.reveal.addEventListener("click",(e)=>{
  if(e.target.closest("button,a,input,textarea"))return;
  const rect=el.reveal.getBoundingClientRect();
  if(e.clientX-rect.left>rect.width*0.82){renderPage();showScreen("reader");}
});
el["reveal-next"].addEventListener("click",goNext);
el["home-random"].addEventListener("click",startRandom);
el["stats-back"].addEventListener("click",showHome);
el["library-back"].addEventListener("click",showHome);
// メニュー
function canQuit(){return !el.reader.hidden&&state.mode==="random";}
function openMenu(){el["sheet-quit"].hidden=!canQuit();el["sheet-backdrop"].hidden=false;el["menu-button"].setAttribute("aria-expanded","true");}
function closeMenu(){el["sheet-backdrop"].hidden=true;el["menu-button"].setAttribute("aria-expanded","false");}
el["menu-button"].addEventListener("click",()=>{el["sheet-backdrop"].hidden?openMenu():closeMenu();});
el["sheet-close"].addEventListener("click",closeMenu);
el["sheet-backdrop"].addEventListener("click",(e)=>{if(e.target===el["sheet-backdrop"])closeMenu();});
document.addEventListener("keydown",(e)=>{if(e.key==="Escape"&&!el["sheet-backdrop"].hidden)closeMenu();});
el["sheet-home"].addEventListener("click",()=>{closeMenu();showHome();});
el["sheet-search"].addEventListener("submit",(e)=>{
  e.preventDefault();
  const q=el["search-input"].value.trim();if(!q)return;
  searchQuery=q;el["search-input"].blur();closeMenu();showLibrary("search");
});
el["sheet-liked"].addEventListener("click",()=>{closeMenu();showLibrary("liked");});
el["sheet-history"].addEventListener("click",()=>{closeMenu();showLibrary("history");});
el["sheet-stats"].addEventListener("click",()=>{closeMenu();showStats();});
el["sheet-quit"].addEventListener("click",()=>{closeMenu();if(canQuit())el["quit-backdrop"].hidden=false;});
el["quit-cancel"].addEventListener("click",()=>{el["quit-backdrop"].hidden=true;});
el["quit-backdrop"].addEventListener("click",(e)=>{if(e.target===el["quit-backdrop"])el["quit-backdrop"].hidden=true;});
el["quit-reveal"].addEventListener("click",()=>{el["quit-backdrop"].hidden=true;dropWork("reveal");addHistory(state.currentId);saveState();showReveal();});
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
// コメント（感想）機能は本人の判断で外した（2026-12-15）。
// スプレッドシートに届いている過去の感想はそのまま残る。受け取り口（COMMENT_ENDPOINT）は読書の記録といいねの集計に引き続き使う。
// 初期表示
loadState();
logEvent("open",{date:localDate(Date.now()),group:GROUP});
// 2回目以降はホーム画面から（開いた瞬間に読み始めない。2026-12-15）
showHome();
