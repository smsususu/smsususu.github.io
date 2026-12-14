// ひとくち文庫：読書の記録とお問い合わせを、このスプレッドシートに1行ずつ追記する
const LOG_SHEET = '記録';
const CONTACT_SHEET = 'お問い合わせ';
const LOG_HEAD = ['受信日時', '端末ID', '参加番号', '群', '日目', '種類', '作品', '秒数', 'ページ', '全ページ', 'やめ方', 'コメント', '開いた日', '端末の時刻', '通し番号', '版', 'その他'];
const CONTACT_HEAD = ['受信日時', '端末ID', '参加番号', '群', '日目', '内容', '連絡先（任意）', '版'];

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const d = JSON.parse(e.postData.contents);
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (d.kind === 'contact') {
      sheet_(ss, CONTACT_SHEET, CONTACT_HEAD).appendRow([
        new Date(), d.uid, d.pid, d.group, d.day, cut_(d.text, 1000), cut_(d.reply, 100), d.v,
      ].map(safe_));
    } else if (d.kind === 'log' && d.event) {
      const ev = d.event;
      const known = ['t', 'type', 'work', 'secs', 'page', 'pages', 'kind', 'text', 'date', 'day', 'group', 'pid', 'len', 'chars', 'resumed'];
      const rest = {};
      Object.keys(ev).forEach(function (k) { if (known.indexOf(k) < 0 || k === 'chars' || k === 'resumed') rest[k] = ev[k]; });
      sheet_(ss, LOG_SHEET, LOG_HEAD).appendRow([
        new Date(), d.uid, d.pid, d.group, d.day, ev.type, ev.work, ev.secs, ev.page, ev.pages, ev.kind,
        cut_(ev.text, 200), ev.date, ev.t ? new Date(ev.t) : '', d.seq, d.v,
        Object.keys(rest).length ? JSON.stringify(rest) : '',
      ].map(safe_));
    }
  } catch (err) {
    // 壊れた送信は捨てる（ページ側の読書は止まらない）
  } finally {
    lock.releaseLock();
  }
  return ContentService.createTextOutput('ok');
}

// URLをブラウザで開いたときの確認用
function doGet() {
  return ContentService.createTextOutput('ひとくち文庫の受け取り口は動いています');
}

function sheet_(ss, name, head) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(head);
    sh.setFrozenRows(1);
  }
  return sh;
}

function cut_(v, n) {
  return v == null ? '' : String(v).slice(0, n);
}

// 数式として読まれないようにする（= + - @ で始まる文字に ' を付ける）
function safe_(v) {
  if (v == null) return '';
  if (typeof v === 'string' && /^[=+\-@]/.test(v)) return "'" + v;
  return v;
}
