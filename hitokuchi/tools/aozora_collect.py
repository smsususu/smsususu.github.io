#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
ひとくち文庫用：青空文庫から「著作権の切れた短い作品」を集める（標準ライブラリだけで動く）

やること
 1. 青空文庫の公式の作品一覧（list_person_all_extended_utf8.zip）を読む
 2. 次の作品だけに絞る
    - 作品も、関わる人物全員も「著作権フラグ：なし」
    - 関わる人物は「著者」だけ（翻訳者・編者・校訂者などが入る作品は外す）
    - 著者の没年が1967年以前（念のための二重確認）
    - 文字遣いが「新字新仮名」（--kana old で新字旧仮名も入れる）
    - 分類が小説・物語（913）と随筆（914）。児童書（K913など）も含む
    - テキスト（zip）が公開されている
 3. 本文を1本ずつ取り、ルビや注記を外してから、空白・改行を除いた字数を数える
 4. 字数が --min〜--max（初期値 150〜2,000字）のものだけを、1行1作品のJSON（candidates.jsonl）に書き出す

使い方（ネットにつながるパソコンで）
  python3 aozora_collect.py --out candidates.jsonl
  python3 aozora_collect.py --out candidates.jsonl --authors 夢野久作,新美南吉,小川未明 --limit 300
  python3 aozora_collect.py --catalog list_person_all_extended_utf8.zip --out candidates.jsonl --limit 800
オフラインでの確認用
  python3 aozora_collect.py --catalog list.csv --texts-dir texts/ --out c.jsonl

青空文庫に負担をかけないよう、1件ごとに --wait 秒（初期値 1.5秒）待つ。取ったzipは --cache に残し、2回目は取りに行かない。
"""
import argparse, csv, io, json, os, re, sys, time, urllib.request, zipfile

CATALOG_URL = "https://www.aozora.gr.jp/index_pages/list_person_all_extended_utf8.zip"
ALLOWED_HOST = re.compile(r"^https://www\.aozora\.gr\.jp/cards/\d+/files/[\w.-]+\.zip$")
UA = "hitokuchi-bunko-collector/1.0 (short public-domain works for a reading test)"
MAX_ZIP = 5_000_000

def fetch(url, timeout=60):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        data = r.read(MAX_ZIP + 1)
    if len(data) > MAX_ZIP:
        raise ValueError("too large")
    return data

def read_catalog(path):
    if path is None:
        raw = fetch(CATALOG_URL)
    else:
        raw = open(path, "rb").read()
    if raw[:2] == b"PK":
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            name = [n for n in z.namelist() if n.endswith(".csv")][0]
            raw = z.read(name)
    text = raw.decode("utf-8-sig")
    return list(csv.DictReader(io.StringIO(text)))

NEED = ["作品ID", "作品名", "副題", "分類番号", "文字遣い種別", "作品著作権フラグ", "図書カードURL",
        "人物ID", "姓", "名", "役割フラグ", "没年月日", "人物著作権フラグ",
        "底本名1", "底本出版社名1", "底本初版発行年1", "入力者", "校正者", "テキストファイルURL", "初出"]

def select(rows, kana, authors):
    missing = [c for c in NEED if c not in rows[0]]
    if missing:
        sys.exit("作品一覧の列名が想定と違います: " + ",".join(missing) + "\n実際の列: " + ",".join(rows[0].keys()))
    works = {}
    for r in rows:
        works.setdefault(r["作品ID"], []).append(r)
    keep_moji = {"新字新仮名"} | ({"新字旧仮名"} if kana == "old" else set())
    out, reasons = [], {}
    def no(why):
        reasons[why] = reasons.get(why, 0) + 1
    for wid, rs in works.items():
        r0 = rs[0]
        if any(r["作品著作権フラグ"] != "なし" or r["人物著作権フラグ"] != "なし" for r in rs): no("著作権あり"); continue
        if any(r["役割フラグ"] != "著者" for r in rs): no("翻訳者・編者などが関わる"); continue
        if len({r["人物ID"] for r in rs}) != 1: no("著者が複数"); continue
        m = re.match(r"(\d{4})", r0["没年月日"] or "")
        if not m or int(m.group(1)) > 1967: no("没年が不明か1968年以降"); continue
        if r0["文字遣い種別"] not in keep_moji: no("文字遣い"); continue
        if not re.search(r"91[34]", r0["分類番号"] or ""): no("小説・随筆以外"); continue
        url = (r0["テキストファイルURL"] or "").strip()
        if not ALLOWED_HOST.match(url): no("テキストなし"); continue
        author = (r0["姓"] + r0["名"]).strip()
        if authors and author not in authors: no("著者の指定外"); continue
        out.append({
            "aozora_id": wid, "title": r0["作品名"] + (("　" + r0["副題"]) if r0["副題"] else ""),
            "author": author, "died": int(m.group(1)), "ndc": r0["分類番号"], "moji": r0["文字遣い種別"],
            "card": r0["図書カードURL"], "text_url": url, "first_pub": r0["初出"],
            "teihon": r0["底本名1"], "publisher": r0["底本出版社名1"], "teihon_year": r0["底本初版発行年1"],
            "input": r0["入力者"], "proof": r0["校正者"],
        })
    return out, reasons, len(works)

def jis_to_char(men, ku, ten):
    try:
        b = bytes([ku + 0xA0, ten + 0xA0])
        if men == 2:
            b = b"\x8f" + b
        return b.decode("euc_jis_2004")
    except Exception:
        return None

def gaiji(m):
    note = m.group(1)
    u = re.search(r"U\+([0-9A-Fa-f]{4,5})", note)
    if u:
        return chr(int(u.group(1), 16))
    j = re.search(r"([12])-(\d{1,2})-(\d{1,2})", note)
    if j:
        c = jis_to_char(int(j.group(1)), int(j.group(2)), int(j.group(3)))
        if c:
            return c
    return "\u0000"  # 置き換えられなかった外字の目印（この作品は外す）

# ルビ（読み仮名）：青空文庫の原文に付いているものだけを残す。こちらで推測して足すことはしない。
# 「｜親字《よみ》」はそのまま、「漢字《よみ》」は直前の漢字の並びを親字にして「｜漢字《よみ》」にそろえる。
KANJI = r"[々〆〇ヶ\u3400-\u9FFF\uF900-\uFAFF\U00020000-\U0002FFFF]"
def ruby_marks(body):
    out, i = [], 0
    for m in re.finditer(r"(｜([^｜《\n]+)|(" + KANJI + r"+))《([^》\n]*)》", body):
        out.append(body[i:m.start()].replace("｜", ""))
        base, yomi = (m.group(2) or m.group(3)), m.group(4)
        out.append(f"｜{base}《{yomi}》" if yomi else base)
        i = m.end()
    out.append(body[i:].replace("｜", ""))
    body = "".join(out)
    # 親字の見つからない《》は外す（そろえた｜…《…》はそのまま）
    return re.sub(r"(｜[^《]*《[^》]*》)|《[^》]*》", lambda m: m.group(1) or "", body)

def strip_ruby(body):
    return re.sub(r"｜([^《]*)《[^》]*》", r"\1", body)

def clean(text, keep_ruby=False):
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    # 本文の前の「記号について」の囲みを外す
    parts = re.split(r"\n-{20,}\n", text)
    if len(parts) >= 3 and "記号" in parts[1]:
        head, body = parts[0], "\n".join(parts[2:])
    else:
        head, body = "", text
    # 底本以下（奥付）を外す
    body, _, tail = body.partition("\n底本：")
    body = re.sub(r"※［＃(.*?)］", gaiji, body)       # 外字
    body = re.sub(r"［＃[^］]*］", "", body)          # そのほかの注記（字下げ・改ページ・傍点など）
    if keep_ruby:
        body = ruby_marks(body)                        # ルビは「｜親字《よみ》」の形にそろえて残す
    else:
        body = re.sub(r"《[^》]*》", "", body)        # ルビ
        body = body.replace("｜", "")
    body = re.sub(r"〔([^〕]*)〕", r"\1", body)        # アクセント分解の括り
    lines = [l.rstrip() for l in body.split("\n")]
    # 頭の題名・著者名の行（最初の空行まで）を落とす
    while lines and not lines[0].strip():
        lines.pop(0)
    if not head and "" in lines[:5]:
        lines = lines[lines.index(""):]
    paras, cur = [], ""
    for l in lines:
        if not l.strip():
            if cur: paras.append(cur); cur = ""
            continue
        if l.startswith("　") or not cur:
            if cur: paras.append(cur)
            cur = l.lstrip("　 ")
        else:
            cur += "\n" + l.strip()
    if cur: paras.append(cur)
    out = "\n\n".join(p for p in paras if p.strip())
    return out.strip(), ("底本：" + tail.strip()) if tail else ""

def get_text(w, args):
    name = w["text_url"].rsplit("/", 1)[1]
    if args.texts_dir:
        path = os.path.join(args.texts_dir, name)
        if not os.path.exists(path):
            return None
        raw = open(path, "rb").read()
    else:
        os.makedirs(args.cache, exist_ok=True)
        path = os.path.join(args.cache, name)
        if os.path.exists(path):
            raw = open(path, "rb").read()
        else:
            raw = fetch(w["text_url"])
            open(path, "wb").write(raw)
            time.sleep(args.wait)
    if raw[:2] == b"PK":
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            txts = [n for n in z.namelist() if n.lower().endswith(".txt")]
            if not txts:
                return None
            info = z.getinfo(txts[0])
            if info.file_size > MAX_ZIP:
                return None
            raw = z.read(txts[0])
    for enc in ("cp932", "shift_jis_2004", "utf-8"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            pass
    return None

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--catalog", help="手元の作品一覧（zipかcsv）。なければ青空文庫から取る")
    ap.add_argument("--texts-dir", help="手元のテキストzipの置き場（オフライン確認用）")
    ap.add_argument("--cache", default="aozora_cache")
    ap.add_argument("--min", type=int, default=150)
    ap.add_argument("--max", type=int, default=2000)
    ap.add_argument("--kana", choices=["new", "old"], default="new")
    ap.add_argument("--authors", default="", help="著者名をカンマ区切り（姓名をつなげて。例 夢野久作）")
    ap.add_argument("--limit", type=int, default=0, help="本文を取る作品数の上限（0は上限なし）")
    ap.add_argument("--wait", type=float, default=1.5)
    ap.add_argument("--keep-ruby", action="store_true", help="原文のルビ（読み仮名）を｜親字《よみ》の形で残す")
    ap.add_argument("--seed", type=int, default=1, help="--limit のときの選び方（同じ数なら毎回同じ作品）")
    args = ap.parse_args()
    authors = {a.strip() for a in args.authors.split(",") if a.strip()}
    rows = read_catalog(args.catalog)
    cands, reasons, total = select(rows, args.kana, authors)
    print(f"作品 {total} 本のうち、条件に合うもの {len(cands)} 本", file=sys.stderr)
    for k, v in sorted(reasons.items(), key=lambda x: -x[1]):
        print(f"  外した：{k} {v}", file=sys.stderr)
    if args.limit:
        # 作品一覧は作家順に並んでいるので、上限を付けたときは作家が偏らないよう無作為に（毎回同じ順で）選ぶ
        import random
        random.Random(args.seed).shuffle(cands)
        cands = cands[: args.limit]
    kept = skipped = 0
    with open(args.out, "w", encoding="utf-8") as f:
        for i, w in enumerate(cands, 1):
            try:
                t = get_text(w, args)
            except Exception as e:
                print(f"  取れず {w['aozora_id']} {w['title']}: {e}", file=sys.stderr); skipped += 1; continue
            if not t:
                skipped += 1; continue
            body, footer = clean(t, args.keep_ruby)
            if "\u0000" in body:
                skipped += 1; continue
            n = len(re.sub(r"\s", "", strip_ruby(body)))  # 字数は読み仮名を除いて数える
            if not (args.min <= n <= args.max):
                continue
            w.update({"chars": n, "body": body, "footer": footer})
            f.write(json.dumps(w, ensure_ascii=False) + "\n")
            kept += 1
            if i % 50 == 0:
                print(f"  {i}/{len(cands)} 本目まで確認、{kept} 本が字数の範囲内", file=sys.stderr)
    print(f"書き出し {kept} 本 → {args.out}（取れなかった・外字で外した {skipped} 本）", file=sys.stderr)

if __name__ == "__main__":
    main()
