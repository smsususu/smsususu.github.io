#!/usr/bin/env python3
"""ひとくち文庫：いまの data.js の作品に、青空文庫の原文に付いている読み仮名（ルビ）だけを足す。

使い方（PCで。青空文庫に1本ずつ間をあけて取りに行きます）:
  python3 tools/add_ruby.py data.js --out data_ruby.js
  （手元にテキストzipがあるときは --texts-dir フォルダ を付けると、ネットにつながずに作れます）

やること
- 作品ごとに青空文庫のテキストzipを取り、ルビを「｜親字《よみ》」の形で残して本文を作り直す。
- こちらで推測して読み仮名を足すことはしない（原文にあるものだけ）。
- 読み仮名を外した本文が、いまの data.js の本文と一字も違わないときだけ差し替える。
  違うとき・取れないときは、いまの本文のまま残し、最後に一覧を出す。
- 題名・作者・字数・id などはそのまま。
"""
import argparse, json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import aozora_collect as ac

def load_data_js(path):
    s = open(path, encoding="utf-8").read()
    head, _, rest = s.partition("window.ATOGAKI_WORKS = ")
    return head, json.loads(rest.strip().rstrip(";"))

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("data_js")
    ap.add_argument("--out", required=True)
    ap.add_argument("--catalog", help="手元の作品一覧（zipかcsv）。なければ青空文庫から取る")
    ap.add_argument("--texts-dir")
    ap.add_argument("--cache", default="aozora_cache")
    ap.add_argument("--wait", type=float, default=1.5, help="1本取るごとに待つ秒数")
    args = ap.parse_args()
    head, works = load_data_js(args.data_js)
    rows = ac.read_catalog(args.catalog)
    urls = {}
    for r in rows:
        try:
            urls[int(r["作品ID"])] = r["テキストファイルURL"]
        except (KeyError, ValueError):
            pass
    done, same, problems = 0, 0, []
    for i, w in enumerate(works, 1):
        m = re.match(r"aozora-(\d+)$", w["id"])
        url = urls.get(int(m.group(1))) if m else None
        if not url or not ac.ALLOWED_HOST.match(url):
            problems.append((w["id"], w["title"], "テキストのURLがない")); continue
        try:
            t = ac.get_text({"text_url": url}, args)
        except Exception as e:
            problems.append((w["id"], w["title"], f"取れず: {e}")); continue
        if not t:
            problems.append((w["id"], w["title"], "テキストが読めない")); continue
        body, _ = ac.clean(t, keep_ruby=True)
        if ac.strip_ruby(body) != w["body"]:
            problems.append((w["id"], w["title"], "本文がいまの版と違う（そのまま残す）")); continue
        if body == w["body"]:
            same += 1
        w["body"] = body
        done += 1
        if i % 25 == 0:
            print(f"  {i}/{len(works)}", file=sys.stderr)
    with open(args.out, "w", encoding="utf-8") as f:
        f.write(head + "window.ATOGAKI_WORKS = " + json.dumps(works, ensure_ascii=False, indent=1) + ";\n")
    print(f"読み仮名を確かめた {done} 本（うち原文に読み仮名がない {same} 本）→ {args.out}", file=sys.stderr)
    for p in problems:
        print("  そのまま:", *p, file=sys.stderr)

if __name__ == "__main__":
    main()
