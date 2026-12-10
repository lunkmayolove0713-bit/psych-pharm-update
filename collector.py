"""PubMedから精神科薬物療法の論文を集め、Geminiで日本語の評価・要約を付けてSQLiteに保存する。

使い方:
  python collector.py --days 7 --no-eval   # 収集のみ（定期実行と同じ）
  python collector.py --eval-only --limit 90  # 未評価を最大90件評価
Gemini APIキーは環境変数 GEMINI_API_KEY（GitHub Actionsのシークレット）から読む。コードにキーを書かない。
"""
import argparse
import datetime as dt
import json
import os
import re
import sqlite3
import time
import xml.etree.ElementTree as ET

import httpx

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "data.db")
EUTILS = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils"

# 精神薬理の主要雑誌 + 他誌に載った精神科薬物療法研究
CORE_JOURNALS = [
    "J Clin Psychopharmacol", "J Psychopharmacol", "CNS Drugs", "Int J Neuropsychopharmacol",
    "Eur Neuropsychopharmacol", "Psychopharmacology (Berl)", "Ther Adv Psychopharmacol",
    "Ment Health Clin", "Pharmacopsychiatry",
]
_JOURNALS = "(" + " OR ".join(f'"{j}"[ta]' for j in CORE_JOURNALS) + ")"
_DRUG_MESH = ('("Psychotropic Drugs"[mh] OR "Antipsychotic Agents"[mh] OR "Antidepressive Agents"[mh] OR "Lithium"[mh]'
              ' OR "Clozapine"[mh] OR "Anti-Anxiety Agents"[mh] OR "Hypnotics and Sedatives"[mh] OR "Antimanic Agents"[mh]'
              ' OR "Central Nervous System Stimulants"[mh])')
_CLINICAL = ('("Clinical Trial"[pt] OR "Meta-Analysis"[pt] OR "Systematic Review"[pt] OR "Observational Study"[pt]'
             ' OR "Cohort Studies"[mh] OR "drug therapy"[sh] OR "adverse effects"[sh])')
_DRUG_THERAPY = '"Mental Disorders/drug therapy"[mh]'
# MeSH付与前の新着も拾うため、タイトルの薬剤語 × 精神疾患語も加える
_TITLE_DRUG = ('((antipsychotic*[ti] OR antidepressant*[ti] OR clozapine[ti] OR lithium[ti] OR "mood stabilizer*"[ti]'
               ' OR benzodiazepine*[ti] OR "long-acting injectable*"[ti] OR psychotropic*[ti] OR psychopharmacolog*[ti]'
               ' OR esketamine[ti] OR ketamine[ti] OR methylphenidate[ti] OR lurasidone[ti] OR aripiprazole[ti]'
               ' OR olanzapine[ti] OR risperidone[ti] OR "therapeutic drug monitoring"[tiab] OR deprescrib*[ti]'
               ' OR polypharmacy[ti]) AND (schizophreni*[tiab] OR psychosis[tiab] OR psychotic[tiab] OR depress*[tiab]'
               ' OR bipolar[tiab] OR psychiatr*[tiab] OR ADHD[tiab] OR dementia[tiab] OR anxiety[tiab] OR insomnia[tiab]'
               ' OR "substance use"[tiab] OR "alcohol use disorder"[tiab] OR "opioid use disorder"[tiab]))')
_PHARMACIST = ('(("psychiatric pharmacist*"[tiab] OR "mental health pharmacist*"[tiab]) OR ((pharmacist*[tiab] OR'
               ' "Pharmacists"[mh]) AND (psychiatr*[tiab] OR "mental health"[tiab] OR "Mental Disorders"[mh])))')
PUBMED_QUERY = (
    f"({_JOURNALS} OR ({_DRUG_MESH} AND {_CLINICAL}) OR {_DRUG_THERAPY} OR {_TITLE_DRUG} OR {_PHARMACIST})"
    " AND hasabstract AND english[la]"
    ' NOT (letter[pt] OR editorial[pt] OR comment[pt] OR erratum[pt] OR "retracted publication"[pt])'
    " NOT (animals[mh] NOT humans[mh])"
    ' NOT (congress[pt] OR "abstract supplement"[ti] OR "Anesthesia"[mh] OR anesthesia[ti] OR anaesthesia[ti]'
    ' OR "procedural sedation"[tiab] OR "general anesthesia"[tiab])'
    " NOT (rat[ti] OR rats[ti] OR mice[ti] OR mouse[ti] OR murine[ti] OR rodent*[ti] OR zebrafish[ti])"
)
# 2026-12 調整: 直近30日で約600件・直近7日で約150件（1日あたり約20件）

CATEGORIES = ["統合失調症", "双極症", "抑うつ症", "不安症・強迫症", "トラウマ・ストレス関連症",
              "物質関連症・嗜癖", "神経発達症", "認知症・せん妄", "睡眠障害", "摂食症",
              "自殺・自傷", "精神疾患全般", "その他"]
DRUG_CLASSES = ["抗精神病薬", "抗うつ薬", "気分安定薬", "抗不安薬・睡眠薬", "ADHD治療薬", "抗認知症薬",
                "依存症治療薬", "その他"]
THEMES = ["副作用モニタリング", "相互作用・薬物動態", "TDM（クロザピン・リチウムなど）", "LAI",
          "多剤併用・減薬", "アドヒアランス・服薬支援", "薬剤師介入", "特殊集団（高齢者・妊娠・小児）", "その他"]
DESIGNS = ["RCT", "メタ解析", "システマティックレビュー", "コホート研究", "症例対照研究", "横断研究",
           "薬物動態・薬理試験", "非盲検・単群試験", "事後解析・二次解析", "症例報告・症例集積",
           "質的研究", "レビュー", "その他"]

SCHEMA = """
CREATE TABLE IF NOT EXISTS papers (
  pmid TEXT PRIMARY KEY,
  doi TEXT, pmcid TEXT, journal TEXT, pub_date TEXT, edat TEXT, fetch_date TEXT,
  title_en TEXT, authors TEXT, pub_types TEXT, abstract TEXT,
  eval_json TEXT, eval_status TEXT DEFAULT 'pending', eval_error TEXT
);
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS visitors (vid TEXT PRIMARY KEY, data TEXT, updated_at TEXT);
"""


def db():
    con = sqlite3.connect(DB_PATH, check_same_thread=False, timeout=30)
    con.row_factory = sqlite3.Row
    con.executescript(SCHEMA)
    return con


def set_meta(con, k, v):
    con.execute("INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", (k, str(v)))
    con.commit()


def get_meta(con, k, default=None):
    r = con.execute("SELECT v FROM meta WHERE k=?", (k,)).fetchone()
    return r["v"] if r else default


# ---------------------------------------------------------------- PubMed
def pubmed_search(days, retmax=1000):
    r = httpx.post(f"{EUTILS}/esearch.fcgi", data={
        "db": "pubmed", "term": PUBMED_QUERY, "retmode": "json", "datetype": "edat",
        "reldate": str(days), "retmax": str(retmax), "sort": "pub_date"}, timeout=60)
    r.raise_for_status()
    return r.json()["esearchresult"]["idlist"]


def _text(node):
    return "".join(node.itertext()).strip() if node is not None else ""


MONTHS = {m: i for i, m in enumerate(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], 1)}


def pubmed_fetch(pmids):
    out = []
    for i in range(0, len(pmids), 100):
        chunk = pmids[i:i + 100]
        r = httpx.post(f"{EUTILS}/efetch.fcgi", data={"db": "pubmed", "id": ",".join(chunk), "retmode": "xml"}, timeout=120)
        r.raise_for_status()
        root = ET.fromstring(r.content)
        for art in root.findall("PubmedArticle"):
            mc = art.find("MedlineCitation")
            a = mc.find("Article")
            pmid = _text(mc.find("PMID"))
            parts = []
            for t in a.findall("Abstract/AbstractText"):
                lab = t.get("Label")
                parts.append((lab + ": " if lab else "") + _text(t))
            authors = []
            for au in a.findall("AuthorList/Author"):
                ln, ini = _text(au.find("LastName")), _text(au.find("Initials"))
                if ln:
                    authors.append(f"{ln} {ini}".strip())
            ids = {x.get("IdType"): _text(x) for x in art.findall("PubmedData/ArticleIdList/ArticleId")}
            # 掲載年月
            pd = a.find("Journal/JournalIssue/PubDate")
            y = _text(pd.find("Year")) if pd is not None else ""
            m = _text(pd.find("Month")) if pd is not None else ""
            if not y and pd is not None:
                md = re.search(r"(\d{4})", _text(pd.find("MedlineDate")))
                y = md.group(1) if md else ""
            mnum = MONTHS.get(m[:3], int(m) if m.isdigit() else 0)
            ed = art.find("PubmedData/History/PubMedPubDate[@PubStatus='entrez']")
            if ed is None:
                ed = art.find("PubmedData/History/PubMedPubDate[@PubStatus='pubmed']")
            edat = ""
            if ed is not None:
                edat = f"{_text(ed.find('Year'))}/{int(_text(ed.find('Month')) or 1):02d}/{int(_text(ed.find('Day')) or 1):02d}"
            if not y and edat:
                y = edat[:4]
            out.append({
                "pmid": pmid, "doi": ids.get("doi", ""), "pmcid": ids.get("pmc", ""),
                "journal": _text(mc.find("MedlineJournalInfo/MedlineTA")) or _text(a.find("Journal/ISOAbbreviation")),
                "pub_date": f"{y}/{mnum:02d}" if mnum else y, "edat": edat,
                "title_en": _text(a.find("ArticleTitle")),
                "authors": ", ".join(authors[:6]) + (" ほか" if len(authors) > 6 else ""),
                "pub_types": "; ".join(_text(p) for p in a.findall("PublicationTypeList/PublicationType")),
                "abstract": "\n".join(parts),
            })
        time.sleep(0.4)
    return out


# ---------------------------------------------------------------- Gemini
GEMINI_MODELS = os.environ.get("GEMINI_MODELS", "gemini-3-flash-preview,gemini-3.5-flash,gemini-3.1-flash-lite").split(",")


def gemini_endpoint():
    """ウェブサイト用の資格情報プロキシ（環境変数）があればそれを使い、無ければ直接（bash用プロキシが注入）"""
    url_var = os.environ.get("GEMINI_URL_ENV", "")
    tok_var = os.environ.get("GEMINI_TOKEN_ENV", "")
    base = os.environ.get(url_var, "") if url_var else ""
    headers = {"content-type": "application/json"}
    if os.environ.get("GEMINI_API_KEY"):  # GitHub Actions など
        headers["x-goog-api-key"] = os.environ["GEMINI_API_KEY"]
    if base:
        headers["x-api-key"] = os.environ.get(tok_var, "")
        return base.rstrip("/"), headers
    return "https://generativelanguage.googleapis.com", headers


PROMPT = """あなたは精神科薬物療法に詳しい臨床薬剤師です。日本の精神科病院で働く病院薬剤師が、忙しい合間に論文の要点と薬学的管理への意味をつかめるよう、以下の論文を抄録に基づいて評価・要約してください。

規則:
- 抄録と書誌情報だけを根拠にする。抄録に無い数値・結果は書かない。不明な項目は「抄録に記載なし」と書く。
- 薬剤名は日本の一般名（カタカナ）で書き、必要なら英語名を添える。略語は初出で日本語を添える。
- 評価は1〜5の整数。下の基準どおりに付け、迷ったら「3に逃げず」どちらの基準により近いかで決める。
  - evidenceStrength（エビデンスの強さ）
    5=複数RCTのメタ解析／大規模多施設RCT　4=RCT、質の高いシステマティックレビュー、全国規模データベースの大規模コホート
    3=中規模コホート、症例対照研究、非盲検試験、RCTの事後解析　2=単施設の後ろ向き研究・横断調査、小規模の薬物動態研究、ナラティブレビュー
    1=症例報告、論考、動物・in vitro中心の研究
  - pharmacistUtility（臨床・薬学的管理への有用性）
    5=処方提案・副作用モニタリング・TDM・相互作用確認など、薬剤師の判断をすぐ変えうる　4=明確な用量・切替・モニタリングの根拠を示し応用しやすい
    3=薬学的管理のヒントになるが応用には工夫が必要　2=背景知識として参考程度　1=日常の薬剤業務との距離が大きい
  - novelty（革新性）
    5=新規作用機序薬・これまでにない知見　4=既存薬の新しい適応・集団・使い方　3=既知の知見の確認・拡張　2=類似研究が多い　1=既知の内容の繰り返し
  - overall（総合評価）: 3項目を踏まえ、「日本の精神科病院薬剤師が読む価値」を判定する。分布の目安を守ること。
    5=必読（全体の5%程度）　4=読む価値が高い（20%程度）　3=関心がある人向け（35%程度）　2=参考程度（30%程度）　1=優先度が低い（10%程度）
    エビデンスの強さが2以下の論文は、有用性と革新性の両方が5でない限り overall を4以上にしない。
    有用性が2以下の論文は overall を3以下にする。
- category は疾患分類から最大2つ、drugClass は薬剤クラスから最大2つ、theme は薬剤師テーマから最大2つを選ぶ（該当が無ければ「その他」）。
- studyDesign は研究デザイン一覧から1つ。
- takeHomeMessage は60〜90字の1文で、結論と薬剤師業務への意味を述べる。
- summary3lines は3要素の配列（各40字前後）。
- pharmacistImplication は、処方提案・副作用モニタリング・服薬指導・TDMなど、日本の精神科病院薬剤師の実践への示唆を具体的に（150字以内）。
- japanNote は日本で使うときの注意（国内の承認・適応・用量上限の違い、未承認薬、剤形・保険適用の違いなど）を100字以内で。該当が無ければ「特記事項なし」。

疾患分類: {categories}
薬剤クラス: {drug_classes}
薬剤師テーマ: {themes}
研究デザイン: {designs}

論文:
雑誌: {journal}
Publication Type: {pub_types}
タイトル: {title}
抄録:
{abstract}
"""

RESPONSE_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "titleJa": {"type": "STRING"},
        "category": {"type": "ARRAY", "items": {"type": "STRING"}},
        "drugClass": {"type": "ARRAY", "items": {"type": "STRING"}},
        "theme": {"type": "ARRAY", "items": {"type": "STRING"}},
        "studyDesign": {"type": "STRING"},
        "sampleSize": {"type": "STRING"},
        "followUp": {"type": "STRING"},
        "background": {"type": "STRING"},
        "objective": {"type": "STRING"},
        "methods": {"type": "STRING"},
        "participants": {"type": "STRING"},
        "primaryOutcome": {"type": "STRING"},
        "results": {"type": "STRING"},
        "conclusion": {"type": "STRING"},
        "pharmacistImplication": {"type": "STRING"},
        "japanNote": {"type": "STRING"},
        "takeHomeMessage": {"type": "STRING"},
        "summary3lines": {"type": "ARRAY", "items": {"type": "STRING"}},
        "overall": {"type": "INTEGER"},
        "pharmacistUtility": {"type": "INTEGER"},
        "evidenceStrength": {"type": "INTEGER"},
        "novelty": {"type": "INTEGER"},
    },
    "required": ["titleJa", "category", "drugClass", "theme", "studyDesign", "background", "objective", "methods",
                 "participants", "primaryOutcome", "results", "conclusion", "pharmacistImplication",
                 "japanNote", "takeHomeMessage", "summary3lines", "overall", "pharmacistUtility",
                 "evidenceStrength", "novelty"],
}


class RateLimited(Exception):
    pass


class AuthError(Exception):
    """APIキーが無効・権限なし（全件で失敗するため、評価を止めてジョブを失敗させる）"""


def _call(model, body):
    base, headers = gemini_endpoint()
    return httpx.post(f"{base}/v1beta/models/{model}:generateContent", headers=headers, json=body, timeout=150)


def evaluate(paper, model=None):
    prompt = PROMPT.format(categories="、".join(CATEGORIES), drug_classes="、".join(DRUG_CLASSES), themes="、".join(THEMES), designs="、".join(DESIGNS),
                           journal=paper["journal"], pub_types=paper["pub_types"], title=paper["title_en"],
                           abstract=paper["abstract"][:9000])
    body = {
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0.2, "responseMimeType": "application/json", "responseSchema": RESPONSE_SCHEMA,
                             "thinkingConfig": {"thinkingLevel": "low"}},
    }
    models = [model] if model else GEMINI_MODELS
    r, limited, last_err = None, 0, ""
    for m in models:
        try:
            r = _call(m, body)
        except httpx.TimeoutException:
            last_err = f"{m}: timeout"
            r = None
            continue
        if r.status_code == 200:
            model = m
            break
        if r.status_code in (400, 401, 403) and any(x in r.text for x in ("API_KEY_INVALID", "API key not valid", "PERMISSION_DENIED", "API_KEY_SERVICE_BLOCKED")):
            raise AuthError(f"{m}: {r.status_code} {r.text[:300]}")
        if r.status_code == 429:
            limited += 1
        last_err = f"{m}: {r.status_code} {r.text[:150]}"
        r = None
    if r is None:
        if limited:
            raise RateLimited(last_err)
        raise RuntimeError(last_err)
    data = r.json()
    txt = "".join(p.get("text", "") for p in data["candidates"][0]["content"]["parts"] if not p.get("thought"))
    ev = json.loads(txt)
    clamp = lambda v: max(1, min(5, int(v or 1)))
    for k in ("overall", "pharmacistUtility", "evidenceStrength", "novelty"):
        ev[k] = clamp(ev.get(k))
    ev["category"] = [c for c in ev.get("category", []) if c in CATEGORIES][:2] or ["その他"]
    ev["drugClass"] = [c for c in ev.get("drugClass", []) if c in DRUG_CLASSES][:2] or ["その他"]
    ev["theme"] = [c for c in ev.get("theme", []) if c in THEMES][:2] or ["その他"]
    if ev.get("studyDesign") not in DESIGNS:
        ev["studyDesign"] = "その他"
    ev["model"] = model
    return ev


# ---------------------------------------------------------------- 実行
def collect(days=7, max_new=400, log=print, do_eval=True):
    con = db()
    ids = pubmed_search(days)
    have = {r["pmid"] for r in con.execute("SELECT pmid FROM papers")}
    new = [i for i in ids if i not in have][:max_new]
    log(f"PubMed {len(ids)}件ヒット、新規 {len(new)}件")
    today = dt.datetime.now(dt.timezone(dt.timedelta(hours=9))).strftime("%Y/%m/%d")
    for p in pubmed_fetch(new):
        con.execute("""INSERT OR IGNORE INTO papers(pmid,doi,pmcid,journal,pub_date,edat,fetch_date,title_en,authors,pub_types,abstract)
                       VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                    (p["pmid"], p["doi"], p["pmcid"], p["journal"], p["pub_date"], p["edat"], today,
                     p["title_en"], p["authors"], p["pub_types"], p["abstract"]))
    con.commit()
    n = evaluate_pending(con, log=log) if do_eval else 0
    set_meta(con, "last_collect", dt.datetime.now(dt.timezone(dt.timedelta(hours=9))).isoformat(timespec="seconds"))
    return {"hits": len(ids), "new": len(new), "evaluated": n}


def _eval_one(p, log):
    for attempt in range(4):
        try:
            return "ok", evaluate(p)
        except AuthError:
            raise
        except RateLimited:
            wait = 30 * (attempt + 1)
            log(f"  回数制限 {p['pmid']} → {wait}秒待機")
            time.sleep(wait)
        except Exception as e:  # noqa: BLE001
            return "error", str(e)[:300]
    return "limited", "rate limited"


def evaluate_pending(con=None, limit=1000, log=print, workers=3):
    from concurrent.futures import ThreadPoolExecutor
    con = con or db()
    rows = [dict(r) for r in con.execute("SELECT * FROM papers WHERE eval_status!='done' ORDER BY edat DESC LIMIT ?", (limit,))]
    done = 0
    stop = False
    with ThreadPoolExecutor(workers) as ex:
        for i in range(0, len(rows), workers):
            if stop:
                break
            batch = rows[i:i + workers]
            try:
                results = list(ex.map(lambda p: _eval_one(p, log), batch))
            except AuthError as e:
                con.commit()
                log(f"::error::GeminiのAPIキーが無効か、権限がありません: {str(e)[:200]}")
                raise SystemExit(2)
            for p, (st, val) in zip(batch, results):
                if st == "ok":
                    con.execute("UPDATE papers SET eval_json=?, eval_status='done', eval_error=NULL WHERE pmid=?",
                                (json.dumps(val, ensure_ascii=False), p["pmid"]))
                    done += 1
                    log(f"  評価 {p['pmid']} ★{val['overall']} {val.get('model')}")
                elif st == "error":
                    con.execute("UPDATE papers SET eval_status='error', eval_error=? WHERE pmid=?", (val, p["pmid"]))
                    log(f"  失敗 {p['pmid']}: {val[:150]}")
                else:
                    stop = True
                    log("  回数制限が続くため中断（次回に続きから評価）")
            con.commit()
    log(f"評価 {done}件")
    return done


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=7)
    ap.add_argument("--max", type=int, default=1000)
    ap.add_argument("--eval-only", action="store_true")
    ap.add_argument("--no-eval", action="store_true")
    ap.add_argument("--limit", type=int, default=90)
    a = ap.parse_args()
    if a.eval_only:
        if not os.environ.get("GEMINI_API_KEY") and not os.environ.get("GEMINI_URL_ENV"):
            print("::error::GEMINI_API_KEY が未設定です")
            raise SystemExit(2)
        evaluate_pending(limit=a.limit)
    else:
        print(collect(a.days, a.max, do_eval=not a.no_eval))
