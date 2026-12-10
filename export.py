"""評価済み論文を静的JSONに書き出す（static/data/）"""
import json, os, shutil, datetime as dt
from zoneinfo import ZoneInfo
JST = ZoneInfo("Asia/Tokyo")
import collector

BASE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(BASE, "static", "data")
LIST = ["titleJa", "category", "drugClass", "theme", "studyDesign", "overall", "pharmacistUtility", "evidenceStrength", "novelty", "takeHomeMessage"]
DETAIL = ["sampleSize", "followUp", "background", "objective", "methods", "participants", "primaryOutcome",
          "results", "conclusion", "pharmacistImplication", "japanNote", "summary3lines", "model"]

import re
CNT = re.compile(r"[（(]\s*\d+\s*字\s*(程度|以内)?\s*[）)]\s*$")
def clean(ev):
    for k in ("takeHomeMessage", "pharmacistImplication", "japanNote"):
        if isinstance(ev.get(k), str):
            ev[k] = CNT.sub("", ev[k].strip())
    ev["summary3lines"] = [CNT.sub("", x.strip()) for x in ev.get("summary3lines") or []]
    for k, none in (("category", "その他"), ("drugClass", "その他"), ("theme", "その他")):
        v = ev.get(k) or []
        if len(v) > 1 and none in v:
            ev[k] = [x for x in v if x != none]

def main():
    con = collector.db()
    rows = con.execute("SELECT * FROM papers WHERE eval_status='done' ORDER BY edat DESC").fetchall()
    shutil.rmtree(os.path.join(OUT, "p"), ignore_errors=True)
    os.makedirs(os.path.join(OUT, "p"), exist_ok=True)
    items = []
    for r in rows:
        ev = json.loads(r["eval_json"])
        clean(ev)
        it = {"id": r["pmid"], "journal": r["journal"], "pubDate": r["pub_date"], "edat": r["edat"],
              "titleEn": r["title_en"], "oa": bool(r["pmcid"])}
        it.update({k: ev.get(k) for k in LIST})
        items.append(it)
        d = {"pmid": r["pmid"], "doi": r["doi"], "pmcid": r["pmcid"], "authors": r["authors"],
             "pubTypes": r["pub_types"], "abstract": r["abstract"]}
        d.update({k: ev.get(k) for k in DETAIL})
        with open(os.path.join(OUT, "p", r["pmid"] + ".json"), "w") as f:
            json.dump(d, f, ensure_ascii=False)
    pending = con.execute("SELECT count(*) c FROM papers WHERE eval_status!='done'").fetchone()["c"]
    meta = {"generated": dt.datetime.now(JST).strftime("%Y/%m/%d %H:%M"),
            "lastCollect": collector.get_meta(con, "last_collect", "") or dt.datetime.now(JST).date().isoformat(),
            "pending": pending, "total": len(items)}
    with open(os.path.join(OUT, "papers.json"), "w") as f:
        json.dump({"meta": meta, "papers": items}, f, ensure_ascii=False, separators=(",", ":"))
    print(meta)

if __name__ == "__main__":
    main()
