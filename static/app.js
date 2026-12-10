// 精神科薬物療法 最新論文レビュー
(function () {
"use strict";

// ------------------------------------------------------------ データ取得（静的JSON）
// 毎日GitHub Actionsで更新されるデータを優先し、取得できなければ同梱データを使う
const REMOTE = "https://raw.githubusercontent.com/lunkmayolove0713-bit/psych-pharm-update/main/static/";
let useRemote = true;
async function fetchJSON(url) {
  const r = await fetch(url, { cache: "no-cache" });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
}
async function getJSON(path) {
  if (useRemote) {
    try { return await fetchJSON(REMOTE + path.replace(/^\.\//, "")); }
    catch (e) { useRemote = false; }
  }
  return fetchJSON(path);
}

// ------------------------------------------------------------ 定数
const CATEGORIES = ["すべて","統合失調症","双極症","抑うつ症","不安症・強迫症","トラウマ・ストレス関連症","物質関連症・嗜癖","神経発達症","認知症・せん妄","睡眠障害","摂食症","自殺・自傷","精神疾患全般","その他"];
const DRUG_CLASSES = ["すべて","抗精神病薬","抗うつ薬","気分安定薬","抗不安薬・睡眠薬","ADHD治療薬","抗認知症薬","依存症治療薬","その他"];
const THEMES = ["すべて","副作用モニタリング","相互作用・薬物動態","TDM（クロザピン・リチウムなど）","LAI","多剤併用・減薬","アドヒアランス・服薬支援","薬剤師介入","特殊集団（高齢者・妊娠・小児）","その他"];
const DESIGNS = ["すべて","RCT","メタ解析","システマティックレビュー","コホート研究","症例対照研究","横断研究","薬物動態・薬理試験","非盲検・単群試験","事後解析・二次解析","症例報告・症例集積","質的研究","レビュー","その他"];
const SORTS = ["AI総合評価順","薬学的管理への有用性順","エビデンスの強さ順","革新性順","新着順"];

const LEVELS = [
  {min:0,max:4,label:"薬学生",color:"#7a8496"},
  {min:5,max:9,label:"実務実習生",color:"#7a8496"},
  {min:10,max:19,label:"新人薬剤師",color:"#3f7fb5"},
  {min:20,max:29,label:"2年目薬剤師",color:"#3f7fb5"},
  {min:30,max:44,label:"病棟担当薬剤師",color:"#2b4c8c"},
  {min:45,max:59,label:"中堅薬剤師",color:"#2b4c8c"},
  {min:60,max:79,label:"病棟薬剤業務リーダー",color:"#4f7a2a"},
  {min:80,max:99,label:"主任薬剤師",color:"#4f7a2a"},
  {min:100,max:129,label:"精神科薬物療法認定薬剤師",color:"#a86b00"},
  {min:130,max:159,label:"薬剤部長",color:"#a86b00"},
  {min:160,max:199,label:"精神科専門薬剤師",color:"#c2410c"},
  {min:200,max:249,label:"指導薬剤師",color:"#c2410c"},
  {min:250,max:299,label:"臨床薬学教授",color:"#7a3e8f"},
  {min:300,max:349,label:"学会理事",color:"#7a3e8f"},
  {min:350,max:1e9,label:"世界的権威",color:"#18305e"},
];
const lvOf = n => LEVELS.find(l => n >= l.min && n <= l.max) || LEVELS[0];
const nextLv = n => { const i = LEVELS.indexOf(lvOf(n)); return LEVELS[i + 1] || null; };
const stars = n => { n = Math.max(0, Math.min(5, Number(n) || 0)); return "★".repeat(n) + "☆".repeat(5 - n); };
const scoreColor = n => ({5:"#c2410c",4:"#d97706",3:"#a16207",2:"#3f6fb5",1:"#7a8496"}[n] || "#7a8496");

// ------------------------------------------------------------ 保存（表示中のみ保持）
const memStore = {};
const local = {
  get(k, fb) { return k in memStore ? memStore[k] : fb; },
  set(k, v) { memStore[k] = v; },
};

let state = {
  view: "list", selected: null, detail: null, detailErr: null,
  papers: [], loading: true, error: null,
  mode: "recent", month: "", months: [], recentRange: null, lastCollect: "", pending: 0, total: 0,
  category: "すべて", drugClass: "すべて", theme: "すべて", journal: "すべて", design: "すべて", sort: "AI総合評価順", q: "",
  readIds: local.get("readIds", []), favoriteIds: local.get("favoriteIds", []),
  all: [], archivePick: "",
};
let scrollY = 0;

function set(p) {
  Object.assign(state, p);
  ["readIds","favoriteIds"].forEach(k => { if (k in p) local.set(k, state[k]); });
  render();
}

// ------------------------------------------------------------ DOM
function h(tag, attrs) {
  const e = document.createElement(tag);
  const kids = Array.prototype.slice.call(arguments, 2);
  if (attrs) for (const k in attrs) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(e.style, v);
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  (function add(list) { list.forEach(c => { if (c == null || c === false) return; if (Array.isArray(c)) add(c); else e.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c); }); })(kids);
  return e;
}
function toast(msg) {
  let t = document.getElementById("toast");
  if (!t) { t = h("div", { id: "toast", class: "toast", role: "status" }); document.body.appendChild(t); }
  t.textContent = msg; t.classList.add("show");
  clearTimeout(t._tm); t._tm = setTimeout(() => t.classList.remove("show"), 1800);
}

// ------------------------------------------------------------ データ
const ymd = d => d.getFullYear() + "/" + String(d.getMonth() + 1).padStart(2, "0") + "/" + String(d.getDate()).padStart(2, "0");
function shift(ymdStr, days) { const p = ymdStr.split("/").map(Number); return ymd(new Date(p[0], p[1] - 1, p[2] + days)); }
async function init() {
  try {
    const j = await getJSON("./data/papers.json");
    const months = Array.from(new Set(j.papers.map(p => (p.edat || "").slice(0, 7)).filter(Boolean))).sort().reverse().map(m => m.replace("/", "-"));
    const latest = j.papers.reduce((m, p) => p.edat > m ? p.edat : m, "");
    state.all = j.papers;
    state.months = months;
    state.recentRange = latest ? { from: shift(latest, -13), to: latest } : null;
    state.lastCollect = j.meta.lastCollect; state.pending = j.meta.pending; state.total = j.meta.total;
    state.loading = false;
    applyMode();
  } catch (e) {
    set({ loading: false, error: "論文データを読み込めませんでした（" + e.message + "）。少し待って再読み込みしてください。" });
  }
}
function applyMode() {
  const s = state;
  let L = s.all;
  if (s.mode === "month") L = L.filter(p => (p.edat || "").slice(0, 7) === s.month.replace("-", "/"));
  else if (s.mode === "top5") { const since = ymd(new Date(Date.now() - 365 * 864e5)); L = L.filter(p => p.overall === 5 && p.edat >= since); }
  else if (s.recentRange) L = L.filter(p => p.edat >= s.recentRange.from);
  set({ papers: L });
}
function load() { if (state.all.length || !state.error) applyMode(); else init(); }

function filtered() {
  let L = state.papers.slice();
  const s = state;
  if (s.category !== "すべて") L = L.filter(p => (p.category || []).includes(s.category));
  if (s.drugClass !== "すべて") L = L.filter(p => (p.drugClass || []).includes(s.drugClass));
  if (s.theme !== "すべて") L = L.filter(p => (p.theme || []).includes(s.theme));
  if (s.journal !== "すべて") L = L.filter(p => p.journal === s.journal);
  if (s.design !== "すべて") L = L.filter(p => p.studyDesign === s.design);
  if (s.q.trim()) {
    const words = s.q.trim().toLowerCase().split(/\s+/);
    L = L.filter(p => { const t = (p.titleJa + " " + p.titleEn + " " + p.takeHomeMessage + " " + p.journal).toLowerCase(); return words.every(w => t.includes(w)); });
  }
  const sub = p => p.pharmacistUtility + p.evidenceStrength + p.novelty;
  const newer = (a, b) => String(b.edat).localeCompare(String(a.edat));
  const tie = (a, b) => (b.overall - a.overall) || (sub(b) - sub(a)) || newer(a, b);
  const by = { "AI総合評価順": tie, "新着順": newer,
    "薬学的管理への有用性順": (a, b) => (b.pharmacistUtility - a.pharmacistUtility) || tie(a, b),
    "エビデンスの強さ順": (a, b) => (b.evidenceStrength - a.evidenceStrength) || tie(a, b),
    "革新性順": (a, b) => (b.novelty - a.novelty) || tie(a, b) }[s.sort];
  return L.sort(by);
}
function isNew(p) {
  const r = state.recentRange;
  if (state.mode !== "recent" || !r) return false;
  const d = new Date(r.to.replace(/\//g, "-")); d.setDate(d.getDate() - 6);
  const lim = d.toISOString().slice(0, 10).replace(/-/g, "/");
  return p.edat >= lim;
}

// ------------------------------------------------------------ 画面遷移（履歴APIはプレビュー環境で使えない場合がある）
function pushHist(st) { try { history.pushState(st, ""); } catch (e) {} }
window.addEventListener("popstate", e => {
  const st = e.state;
  if (st && st.view === "detail") openDetail(st.id, true);
  else if (st && st.view === "favorites") openFavorites(true);
  else backToList(true);
});
async function openDetail(id, fromHist) {
  if (state.view === "list") scrollY = window.scrollY;
  if (!fromHist) pushHist({ view: "detail", id });
  const readIds = state.readIds.includes(id) ? state.readIds : state.readIds.concat(id);
  const before = lvOf(state.readIds.length);
  set({ view: "detail", selected: id, detail: null, detailErr: null, readIds });
  window.scrollTo(0, 0);
  const after = lvOf(readIds.length);
  if (after !== before) toast("レベルアップ：" + after.label);
  try { const d = await getJSON("./data/p/" + id + ".json"); if (state.selected === id) set({ detail: Object.assign({}, state.all.find(p => p.id === id) || {}, d) }); }
  catch (e) { if (state.selected === id) set({ detailErr: "詳細を読み込めませんでした。通信環境を確認して再度お試しください。" }); }
}
function openFavorites(fromHist) {
  if (state.view === "list") scrollY = window.scrollY;
  if (!fromHist) pushHist({ view: "favorites" });
  set({ view: "favorites" });
  window.scrollTo(0, 0);
}
function backToList(fromHist) {
  if (!fromHist && state.view !== "list") { try { history.back(); return; } catch (e) {} }
  set({ view: "list", selected: null, detail: null });
  requestAnimationFrame(() => window.scrollTo(0, scrollY));
}
function toggleFav(id) {
  const on = state.favoriteIds.includes(id);
  set({ favoriteIds: on ? state.favoriteIds.filter(x => x !== id) : state.favoriteIds.concat(id) });
  toast(on ? "保存を解除しました" : "保存しました");
}

// ------------------------------------------------------------ 部品
function header() {
  return h("header", { class: "hdr" }, h("div", { class: "wrap" },
    h("div", {},
      h("div", { class: "eyebrow" }, "PSYCHIATRIC PHARMACOTHERAPY LITERATURE MONITOR"),
      h("h1", { class: "ttl" }, h("a", { href: "#", style: { color: "inherit", textDecoration: "none" }, onclick: e => { e.preventDefault(); if (state.view !== "list") backToList(); } }, h("span", { class: "nw" }, "精神科薬物療法"), " ", h("span", { class: "nw" }, "最新論文レビュー"))),
      h("div", { class: "sub" }, "精神科病院薬剤師のための PubMed自動収集 × Gemini AI解析")),
    h("div", { class: "hbtns" },
      h("button", { class: "hbtn", "aria-label": "保存した論文", onclick: () => openFavorites() }, h("span", {}, "☆ 保存"), h("span", { class: "n" }, state.favoriteIds.length)))
  ));
}
function selectBox(label, value, options, onchange) {
  return h("label", {}, h("div", { class: "lbl" }, label),
    h("select", { onchange: e => onchange(e.target.value) }, options.map(o => h("option", { value: o, selected: o === value }, o))));
}
function controls() {
  const journals = ["すべて"].concat(Array.from(new Set(state.papers.map(p => p.journal))).sort((a, b) =>
    state.papers.filter(p => p.journal === b).length - state.papers.filter(p => p.journal === a).length));
  const s = state;
  return h("section", { class: "panel", "aria-label": "絞り込み" }, h("div", { class: "wrap" },
    h("div", { class: "row" },
      h("button", { class: "btn" + (s.mode === "recent" ? " on" : ""), onclick: () => { set({ mode: "recent", month: "" }); load(); } }, "最新2週間"),
      h("div", { class: "archive" },
        h("select", { "aria-label": "アーカイブの年月", onchange: e => set({ archivePick: e.target.value }) },
          h("option", { value: "" }, "過去の論文：年月を選択"),
          s.months.map(m => h("option", { value: m, selected: m === (s.archivePick || s.month) }, m.replace("-", "年") + "月"))),
        h("button", { class: "btn" + (s.mode === "month" ? " on" : ""), onclick: () => { const m = s.archivePick || s.month; if (!m) { toast("年月を選んでください"); return; } set({ mode: "month", month: m }); load(); } }, "表示")),
      h("button", { class: "btn gold" + (s.mode === "top5" ? " on" : ""), onclick: () => { set({ mode: "top5", month: "" }); load(); } }, "★ 直近12か月の☆5")),
    h("button", { class: "btn ftoggle", "aria-expanded": String(!!s.filtersOpen), onclick: () => set({ filtersOpen: !s.filtersOpen }) },
      "絞り込み・並び替え" + (activeCount() ? "（" + activeCount() + "件適用中）" : "") + (s.filtersOpen ? " ▴" : " ▾")),
    h("div", { class: "fbody" + (s.filtersOpen ? " open" : "") },
    h("label", {}, h("div", { class: "lbl" }, "キーワード"),
      h("input", { type: "search", placeholder: "例：クロザピン、LAI、高齢者、相互作用", value: s.q, oninput: e => { state.q = e.target.value; renderListOnly(); } })),
    h("div", { class: "grid" },
      selectBox("疾患分類", s.category, CATEGORIES, v => set({ category: v })),
      selectBox("薬剤クラス", s.drugClass, DRUG_CLASSES, v => set({ drugClass: v })),
      selectBox("薬剤師テーマ", s.theme, THEMES, v => set({ theme: v })),
      selectBox("研究デザイン", s.design, DESIGNS, v => set({ design: v })),
    ),
    h("div", { class: "grid g2" },
      selectBox("雑誌別", s.journal, journals.includes(s.journal) ? journals : journals.concat(s.journal), v => set({ journal: v })),
      selectBox("並び替え", s.sort, SORTS, v => set({ sort: v }))))
  ));
}
function activeCount() {
  const s = state;
  return [s.category, s.drugClass, s.theme, s.journal, s.design].filter(v => v !== "すべて").length + (s.q.trim() ? 1 : 0);
}
function card(p, rank) {
  const fav = state.favoriteIds.includes(p.id), read = state.readIds.includes(p.id);
  const RB = ["#c4553a", "#d9822b", "#b9921c"];
  return h("button", { class: "card" + (p.overall === 5 ? " top" : "") + (read ? " read" : ""), onclick: () => openDetail(p.id) },
    rank > 0 && rank <= 3 ? h("span", { class: "rank", style: { background: RB[rank - 1] } }, ["1st", "2nd", "3rd"][rank - 1]) : null,
    h("div", { class: "chips", style: { marginTop: rank > 0 && rank <= 3 ? "6px" : 0 } },
      isNew(p) && h("span", { class: "chip new" }, "NEW"),
      h("span", { class: "chip score", style: { background: scoreColor(p.overall) } }, "AI総合評価 " + stars(p.overall)),
      (p.category || []).map(c => h("span", { class: "chip cat" }, c)),
      (p.drugClass || []).filter(c => c !== "その他").map(c => h("span", { class: "chip drug" }, c)),
      (p.theme || []).filter(c => c !== "その他").map(c => h("span", { class: "chip theme" }, c))),
    h("div", { class: "chips" },
      h("span", { class: "chip mute" }, p.journal),
      p.studyDesign && h("span", { class: "chip mute" }, p.studyDesign),
      p.oa && h("span", { class: "chip oa" }, "open")),
    h("div", { class: "c-ttl" }, p.titleJa || p.titleEn),
    p.titleJa && h("div", { class: "c-en" }, p.titleEn),
    p.takeHomeMessage && h("div", { class: "thm" }, p.takeHomeMessage),
    h("div", { class: "c-foot" },
      h("span", { class: "left" }, (fav ? "☆保存済み　" : "") + (read ? "既読　" : "") + (p.edat || "")),
      h("span", {}, "タップして詳細を読む →")));
}
function levelBar() {
  const n = state.readIds.length, lv = lvOf(n), nx = nextLv(n);
  const pct = nx ? Math.round((n - lv.min) / (nx.min - lv.min) * 100) : 100;
  return h("div", { class: "level", "aria-label": "読んだ論文の数" }, h("div", { class: "wrap" },
    h("span", { class: "lv-badge", style: { background: lv.color } }, lv.label),
    h("div", { class: "lv-prog" },
      h("div", { class: "t" }, "既読 " + n + " 本" + (nx ? "　次の「" + nx.label + "」まであと " + (nx.min - n) + " 本" : "　最高レベルです")),
      h("div", { class: "b" }, h("i", { style: { width: pct + "%", background: lv.color } })))));
}
function footer() {
  return h("footer", { class: "foot" }, h("div", { class: "wrap" },
    "AIによる評価・要約は抄録に基づく参考情報です。処方提案や服薬指導に使う前に、原文・添付文書・所属施設の方針を確認してください。",
    h("br"), "精神科最新論文レビュー（psych-update）を参考に作成"));
}

// ------------------------------------------------------------ 画面
let listHost = null;
function listBody() {
  const box = h("div", {});
  const s = state;
  if (s.loading) { box.appendChild(h("div", { class: "list", "aria-busy": "true" }, [0, 1, 2].map(() => h("div", { class: "skel" })))); return box; }
  if (s.error) { box.appendChild(h("div", { class: "state" }, s.error, h("div", { style: { marginTop: "12px" } }, h("button", { class: "btn", onclick: () => { set({ error: null, loading: true }); init(); } }, "再読み込み")))); return box; }
  const L = filtered();
  const label = s.mode === "month" ? s.month.replace("-", "年") + "月" :
                s.mode === "top5" ? "直近12か月の☆5" :
                s.recentRange ? "直近2週間（" + s.recentRange.from.slice(5) + "〜" + s.recentRange.to.slice(5) + "）" : "直近2週間";
  box.appendChild(h("div", { class: "meta" },
    h("span", {}, label + "・", h("b", {}, L.length), "件"),
    h("span", {}, s.lastCollect ? "最終収集 " + s.lastCollect.slice(0, 10).replace(/-/g, "/") : "", s.pending ? "（評価待ち " + s.pending + "件）" : "")));
  if (!s.all.length) {
    box.appendChild(h("div", { class: "state prep" }, h("b", {}, "評価データを準備中です（毎日18:00に更新）"),
      s.pending ? h("div", { class: "prep-sub" }, "PubMedから収集済みの論文 " + s.pending + " 件が、AI評価を待っています。") : null));
    return box;
  }
  if (!L.length) {
    box.appendChild(h("div", { class: "state" }, s.papers.length ? "条件に合う論文がありません。絞り込みを「すべて」に戻してみてください。" :
      s.mode === "top5" ? "直近12か月で☆5の論文はまだありません。" : "この期間の評価済み論文はまだありません。"));
    return box;
  }
  const ranked = s.sort === "AI総合評価順" && s.mode !== "top5" && s.category === "すべて" && s.drugClass === "すべて" && s.theme === "すべて" && s.journal === "すべて" && s.design === "すべて" && !s.q.trim();
  box.appendChild(h("div", { class: "list" }, L.map((p, i) => card(p, ranked ? i + 1 : 0))));
  return box;
}
function renderListOnly() { if (listHost) { listHost.innerHTML = ""; listHost.appendChild(listBody()); } }

function renderList() {
  listHost = h("div", { class: "wrap" });
  renderListOnly();
  return h("div", {}, header(), controls(), h("main", {}, listHost), footer(), levelBar());
}

function scoreRow(name, v) {
  return h("div", { class: "sc" }, h("span", { class: "nm" }, name),
    h("span", { class: "bar" }, h("i", { style: { width: (v * 20) + "%", background: scoreColor(v) } })), h("span", { class: "v" }, v));
}
function renderDetail() {
  const d = state.detail, id = state.selected;
  const base = d || state.papers.find(p => p.id === id) || state.all.find(p => p.id === id);
  const inner = h("main", { class: "wrap" }, h("button", { class: "back", onclick: () => backToList() }, "← 一覧へ戻る"));
  const c = h("article", { class: "dcard" });
  inner.appendChild(c);
  if (!base) { c.appendChild(state.detailErr ? h("div", {}, state.detailErr) : h("div", { class: "skel" })); }
  else {
    c.appendChild(h("div", { class: "chips" },
      h("span", { class: "chip score", style: { background: scoreColor(base.overall) } }, "AI総合評価 " + stars(base.overall)),
      (base.category || []).map(x => h("span", { class: "chip cat" }, x)),
      (base.drugClass || []).filter(x => x !== "その他").map(x => h("span", { class: "chip drug" }, x)),
      (base.theme || []).filter(x => x !== "その他").map(x => h("span", { class: "chip theme" }, x)),
      base.studyDesign && h("span", { class: "chip mute" }, base.studyDesign),
      base.oa && h("span", { class: "chip oa" }, "open")));
    c.appendChild(h("h2", { class: "d-ttl" }, base.titleJa || base.titleEn));
    if (base.titleJa) c.appendChild(h("div", { class: "d-en" }, base.titleEn));
    c.appendChild(h("div", { class: "d-bib" }, [base.journal, base.pubDate, d && d.authors].filter(Boolean).join("　/　"),
      d && (d.sampleSize || d.followUp) ? h("div", {}, [d.sampleSize && "対象数：" + d.sampleSize, d.followUp && "追跡期間：" + d.followUp].filter(Boolean).join("　")) : null));
    c.appendChild(h("div", { class: "scores" },
      scoreRow("総合評価", base.overall), scoreRow("薬学的管理への有用性", base.pharmacistUtility),
      scoreRow("エビデンスの強さ", base.evidenceStrength), scoreRow("革新性", base.novelty)));
    if (base.takeHomeMessage) c.appendChild(h("div", { class: "thm", style: { fontSize: "14px" } }, base.takeHomeMessage));
    if (!d) {
      c.appendChild(state.detailErr ? h("div", { class: "state" }, state.detailErr, h("div", { style: { marginTop: "10px" } }, h("button", { class: "btn", onclick: () => openDetail(id, true) }, "再読み込み")))
                                    : h("div", { class: "state" }, "本文を読み込んでいます…"));
    } else {
      if ((d.summary3lines || []).length) c.appendChild(h("div", { class: "box sum" }, h("div", { class: "h" }, "3行まとめ"),
        d.summary3lines.map((l, i) => h("div", { class: "ln" }, h("b", {}, i + 1), h("span", {}, l)))));
      if (d.pharmacistImplication) c.appendChild(h("div", { class: "box pharm" }, h("div", { class: "h" }, "薬剤師の実践への示唆"), h("p", {}, d.pharmacistImplication)));
      [["背景", d.background], ["目的", d.objective], ["方法", d.methods], ["対象", d.participants], ["主要評価項目", d.primaryOutcome], ["結果", d.results], ["結論", d.conclusion]]
        .filter(x => x[1]).forEach(x => c.appendChild(h("div", { class: "sec" }, h("div", { class: "h" }, x[0]), h("div", { class: "t" }, x[1]))));
      if (d.japanNote) c.appendChild(h("div", { class: "box jp" }, h("div", { class: "h" }, "日本で使うときの注意（承認・適応・用量など）"), h("p", {}, d.japanNote)));
      if (d.abstract) c.appendChild(h("details", { class: "abs" }, h("summary", {}, "原文の抄録（英語）を表示"), h("div", {}, d.abstract)));
      c.appendChild(h("div", { class: "links" },
        h("a", { href: "https://pubmed.ncbi.nlm.nih.gov/" + d.pmid + "/", target: "_blank", rel: "noreferrer" }, "PubMedで原文を確認 →"),
        d.doi && h("a", { href: "https://doi.org/" + d.doi, target: "_blank", rel: "noreferrer" }, "出版社ページ（DOI）→"),
        d.pmcid && h("a", { href: "https://pmc.ncbi.nlm.nih.gov/articles/" + d.pmcid + "/", target: "_blank", rel: "noreferrer" }, "全文（PMC）→")));
    }
    const fav = state.favoriteIds.includes(id);
    c.appendChild(h("button", { class: "save" + (fav ? " on" : ""), onclick: () => toggleFav(id) }, fav ? "☆ 保存済み（タップで解除）" : "☆ この論文を保存する"));
    c.appendChild(h("p", { class: "note" }, "AI評価は抄録のみに基づきます" + (d && d.model ? "（" + d.model + "）" : "") + "。数値や結論は必ず原文で確認してください。"));
  }
  return h("div", {}, header(), inner, footer(), levelBar());
}
function renderFavorites() {
  const inner = h("main", { class: "wrap" }, h("button", { class: "back", onclick: () => backToList() }, "← 一覧へ戻る"),
    h("h2", { style: { fontSize: "17px", margin: "0 0 12px", color: "var(--primary-ink)" } }, "保存した論文（" + state.favoriteIds.length + "件）"));
  {
    const L = state.all.filter(p => state.favoriteIds.includes(p.id)).sort((a, b) => String(b.edat).localeCompare(String(a.edat)));
    inner.appendChild(L.length ? h("div", { class: "list" }, L.map(p => card(p, 0)))
      : h("div", { class: "state" }, "まだ保存した論文はありません。論文の詳細画面の「この論文を保存する」で追加できます。"));
  }
  return h("div", {}, header(), inner, footer(), levelBar());
}
function render() {
  const app = document.getElementById("app");
  app.innerHTML = "";
  app.appendChild(state.view === "detail" ? renderDetail() : state.view === "favorites" ? renderFavorites() : renderList());
}

try { history.replaceState({ view: "list" }, ""); } catch (e) {}
render();
init();
})();
