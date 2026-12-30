"use strict";
// 서울 집 찾기 — 공개 데이터(docs/data)만 읽고, 개인 입력값은 이 기기 localStorage(sh_*)에만 저장한다.

const DATA = "data/";
const GU = {"11110":"종로구","11140":"중구","11170":"용산구","11200":"성동구","11215":"광진구","11230":"동대문구","11260":"중랑구","11290":"성북구","11305":"강북구","11320":"도봉구","11350":"노원구","11380":"은평구","11410":"서대문구","11440":"마포구","11470":"양천구","11500":"강서구","11530":"구로구","11545":"금천구","11560":"영등포구","11590":"동작구","11620":"관악구","11650":"서초구","11680":"강남구","11710":"송파구","11740":"강동구"};
const PY = 3.305785;
const ACATS = [["s","~55㎡",a=>a<=55],["59","59㎡",a=>a>=56&&a<=65],["7x","70㎡대",a=>a>=66&&a<=79],["84","84㎡",a=>a>=80&&a<=89],["l","90㎡~",a=>a>=90]];
const RAMP = ["#b6d5f8","#84b9f3","#519ced","#257de0","#1b64be","#0f4a96","#0e3d7e"];   // 단일 색상(파랑) 순서형

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const S = {
  get(k, d) { try { const v = localStorage.getItem("sh_" + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem("sh_" + k, JSON.stringify(v)); } catch (e) {} },
};

// ── 테마 (market-info 와 같은 방식, 같은 'theme' 키 공유) ──
(function () {
  let t = null; try { t = localStorage.getItem("theme"); } catch (e) {}
  if (t) document.documentElement.setAttribute("data-theme", t);
  $("#thm").onclick = () => {
    const cur = document.documentElement.getAttribute("data-theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    const next = cur === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try { localStorage.setItem("theme", next); } catch (e) {}
    redrawCharts();
  };
})();

// ── 숫자·날짜 ──
function fmtE(v) {                       // 만원 → "12.3억" / "8,500만"
  if (v == null || isNaN(v)) return "–";
  const e = v / 10000;
  if (Math.abs(e) >= 1) return String(+e.toFixed(Math.abs(e) >= 10 ? 1 : 2)) + "억";
  return Math.round(v).toLocaleString("ko-KR") + "만";
}
function fmtFull(v) {                    // 만원 → "31억 5,000" / "8,500만"
  if (v == null || isNaN(v)) return "–";
  v = Math.round(v); const e = Math.floor(v / 10000), r = v % 10000;
  if (!e) return r.toLocaleString("ko-KR") + "만";
  return e.toLocaleString("ko-KR") + "억" + (r ? " " + r.toLocaleString("ko-KR") : "");
}
function fmtPy(v) { return v == null ? "–" : v >= 10000 ? (v / 10000).toFixed(2) + "억" : Math.round(v).toLocaleString("ko-KR") + "만"; }
function fmtD(ymd) { const s = String(ymd || ""); return s ? s.slice(2, 4) + "." + s.slice(4, 6) + (s.length > 6 ? "." + s.slice(6, 8) : "") : "–"; }
function pct(v, d = 1) { return v == null || isNaN(v) ? "–" : (v > 0 ? "+" : "") + v.toFixed(d) + "%"; }
function ud(v) { return v > 0.05 ? "up" : v < -0.05 ? "dn" : "flat"; }
function ymdToMs(ymd) { const s = String(ymd); return Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, s.length > 6 ? +s.slice(6, 8) : 15); }
function ymAdd(ym, n) { let y = Math.floor(ym / 100), m = ym % 100 - 1 + n; y += Math.floor(m / 12); m = ((m % 12) + 12) % 12; return y * 100 + m + 1; }
const NOW = new Date();
const CUR_YM = NOW.getFullYear() * 100 + NOW.getMonth() + 1;
const Y1_YMD = ymAdd(CUR_YM, -12) * 100 + NOW.getDate();
const SIX_MO_AGO = ymAdd(CUR_YM, -6) * 100 + NOW.getDate();
function num(s) { const v = parseFloat(String(s ?? "").replace(/,/g, "")); return isNaN(v) ? null : v; }
function median(a) { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }

// ── 데이터 ──
let C = [], BY = new Map(), GS = null, META = null, CX = null;
const DETAIL = {};
async function getJSON(p) { const r = await fetch(DATA + p, {cache: "no-cache"}); if (!r.ok) throw new Error(p + " " + r.status); return r.json(); }
function loadDetail(gu) { return DETAIL[gu] || (DETAIL[gu] = getJSON("detail/" + gu + ".json").catch(e => { delete DETAIL[gu]; throw e; })); }

function prepare(cx) {
  C = cx.items.map(r => {
    const c = {seq: r[0], name: r[1], gu: r[2], umd: r[3] || "", by: r[4], hh: r[5], dongs: r[6], top: r[7], road: r[8], last: r[9], lat: r[11], lng: r[12], st: r[13] || [], to: r[14] ?? null};
    c.nameN = (c.name || "").replace(/\s/g, "").toLowerCase();
    c.areas = r[10].map(a => {
      const o = {a: a[0], n: a[1], ld: a[2], lp: a[3], est: a[4], hi: a[5], hd: a[6], js: a[7], jn: a[8], jr: a[9], n12: a[10] || 0};
      o.base = o.est ?? (o.ld && o.ld >= Y1_YMD ? o.lp : null);
      o.baseIsEst = o.est != null;
      o.ppy = o.base ? o.base / (o.a + 0.5) * PY : null;
      o.drop = o.base && o.hi ? (o.base / o.hi - 1) * 100 : null;
      return o;
    });
    return c;
  });
  BY = new Map(C.map(c => [c.seq, c]));
}

// ── 상태(이 기기에만 저장) ──
const FDEF = {q: "", pmin: "", pmax: "", areas: [], built: 0, hh: 0, walk: 0, gus: [], active: true, sort: "base"};
let F = Object.assign({}, FDEF, S.get("filters", {}));
let FAV = S.get("fav", []);
let SEEN = S.get("seen", {});
function saveF() { S.set("filters", F); }
function isFav(seq) { return FAV.includes(seq); }
function toggleFav(seq) {
  FAV = isFav(seq) ? FAV.filter(x => x !== seq) : [...FAV, seq];
  if (isFav(seq)) { const c = BY.get(seq); if (c && !SEEN[seq]) { SEEN[seq] = c.last; S.set("seen", SEEN); } }
  S.set("fav", FAV);
  document.querySelectorAll(`.star[data-fav="${CSS.escape(seq)}"]`).forEach(b => { b.classList.toggle("on", isFav(seq)); b.textContent = isFav(seq) ? "★" : "☆"; });
  if (VIEW === "fav") renderFav();
}

// ── 화면 전환(주소 #뒤로 관리: 뒤로 가기 버튼 지원) ──
let VIEW = "", SCROLL = {};
function route() {
  const h = location.hash.replace(/^#/, "") || "find";
  const [v, a, b] = h.split("/");
  const next = v === "trend" ? "market" : ["find", "map", "market", "apply", "sale", "fav", "calc", "apt"].includes(v) ? v : "find";
  if (VIEW) SCROLL[VIEW] = scrollY;
  document.querySelectorAll(".view").forEach(s => s.hidden = s.id !== "v-" + next);
  document.querySelectorAll("#nav .tab").forEach(t => t.classList.toggle("on", t.dataset.v === next));
  const prev = VIEW; VIEW = next;
  if (!C.length) return;
  if (next === "find") renderFind(prev !== "find");
  if (next === "map") renderMap();
  if (next === "fav") renderFav();
  if (next === "calc") renderCalc();
  if (next === "market") renderMarket();
  if (next === "apply") renderApply();
  if (next === "sale") renderSale(decodeURIComponent(a || ""));
  if (next === "apt") renderApt(decodeURIComponent(a || ""), b ? +b : null);
  requestAnimationFrame(() => scrollTo(0, next === "apt" || next === "sale" ? 0 : (SCROLL[next] || 0)));
}
let navFromApp = false;
function go(h) { navFromApp = true; location.hash = h; }
document.addEventListener("click", e => { if (e.target.closest('a[href^="#"]')) navFromApp = true; });
$("#nav").addEventListener("click", e => { const t = e.target.closest(".tab"); if (t) go("#" + t.dataset.v); });
addEventListener("hashchange", route);

// ── 찾기 ──
let RES = [], SHOWN = 0, DIRTY = true;
function setupFind() {
  $("#areas").innerHTML = `<button class="chip" data-a="" type="button">전체</button>` + ACATS.map(c => `<button class="chip" data-a="${c[0]}" type="button">${c[1]}</button>`).join("");
  $("#gus").innerHTML = Object.entries(GU).map(([k, v]) => `<button class="chip" data-g="${k}" type="button">${v.replace(/구$/, "")}</button>`).join("");
  const inputs = () => {
    $("#q").value = F.q; $("#pmin").value = F.pmin; $("#pmax").value = F.pmax;
    $("#built").value = String(F.built); $("#hh").value = String(F.hh); $("#walk").value = String(F.walk || 0); $("#sort").value = F.sort; $("#active").checked = !!F.active;
    document.querySelectorAll("#areas .chip").forEach(b => b.classList.toggle("on", b.dataset.a ? F.areas.includes(b.dataset.a) : !F.areas.length));
    document.querySelectorAll("#gus .chip").forEach(b => b.classList.toggle("on", F.gus.includes(b.dataset.g)));
    $("#gubtn").textContent = (F.gus.length ? F.gus.map(g => GU[g].replace(/구$/, "")).join("·") : "전체") + " ▾";
  };
  setupFind.sync = inputs; inputs();
  let t;
  const changed = (now) => { saveF(); inputs(); DIRTY = true; clearTimeout(t); t = setTimeout(() => renderFind(true), now ? 0 : 250); };
  $("#q").addEventListener("input", e => { F.q = e.target.value; DIRTY = true; clearTimeout(t); t = setTimeout(() => { saveF(); renderFind(true); }, 250); });
  ["pmin", "pmax"].forEach(id => $("#" + id).addEventListener("input", e => { F[id] = e.target.value.replace(/[^\d.]/g, ""); DIRTY = true; clearTimeout(t); t = setTimeout(() => { saveF(); renderFind(true); }, 400); }));
  $("#built").onchange = e => { F.built = +e.target.value; changed(true); };
  $("#hh").onchange = e => { F.hh = +e.target.value; changed(true); };
  $("#walk").onchange = e => { F.walk = +e.target.value; changed(true); };
  $("#sort").onchange = e => { F.sort = e.target.value; changed(true); };
  $("#active").onchange = e => { F.active = e.target.checked; changed(true); };
  $("#areas").onclick = e => { const b = e.target.closest(".chip"); if (!b) return; const a = b.dataset.a;
    F.areas = !a ? [] : F.areas.includes(a) ? F.areas.filter(x => x !== a) : [...F.areas, a]; changed(true); };
  $("#gus").onclick = e => { const b = e.target.closest(".chip"); if (!b) return; const g = b.dataset.g;
    F.gus = F.gus.includes(g) ? F.gus.filter(x => x !== g) : [...F.gus, g]; changed(true); };
  $("#gubtn").onclick = () => { $("#gus").hidden = !$("#gus").hidden; };
  $("#pbud").onclick = () => {
    const r = calcResult();
    if (!r || !r.max) { go("#calc"); return; }
    F.pmax = String(+(r.max / 10000).toFixed(1)); F.pmin = String(Math.max(0, +(r.max / 10000 - 3).toFixed(1))); changed(true);
  };
  $("#list").addEventListener("click", listClick);
  $("#more").onclick = () => renderMore();
}
function listClick(e) {
  const s = e.target.closest(".star"); if (s) { toggleFav(s.dataset.fav); return; }
  const r = e.target.closest(".rm"); if (r) go("#apt/" + encodeURIComponent(r.dataset.seq) + (r.dataset.a ? "/" + r.dataset.a : ""));
}
function matchRows(opts = {}) {
  const q = F.q.trim().replace(/\s/g, "").toLowerCase();
  const gus = opts.ignoreGu ? null : new Set(F.gus);
  const cats = ACATS.filter(c => F.areas.includes(c[0]));
  const pmin = num(F.pmin), pmax = num(F.pmax);
  const lo = pmin == null ? null : pmin * 10000, hi = pmax == null ? null : pmax * 10000;
  const out = [];
  for (const c of C) {
    if (gus && gus.size && !gus.has(c.gu)) continue;
    if (q && !c.nameN.includes(q) && !c.umd.includes(q)) continue;
    if (F.built && !(c.by >= F.built)) continue;
    if (F.hh && !(c.hh >= F.hh)) continue;
    if (F.walk && !(c.st[0] && c.st[0][2] <= F.walk)) continue;
    for (const a of c.areas) {
      if (cats.length && !cats.some(k => k[2](a.a))) continue;
      if (F.active && a.n12 < 3) continue;
      if ((lo != null || hi != null) && a.base == null) continue;
      if (lo != null && a.base < lo) continue;
      if (hi != null && a.base > hi) continue;
      out.push([c, a]);
    }
  }
  return out;
}
function sortRows(rows) {
  const nl = (v, d) => v == null ? (d > 0 ? Infinity : -Infinity) : v;
  const k = F.sort;
  const f = {
    "base": (x, y) => nl(x[1].base, 1) - nl(y[1].base, 1),
    "-base": (x, y) => nl(y[1].base, -1) - nl(x[1].base, -1),
    "ppy": (x, y) => nl(x[1].ppy, 1) - nl(y[1].ppy, 1),
    "recent": (x, y) => (y[1].ld || 0) - (x[1].ld || 0),
    "drop": (x, y) => nl(x[1].drop, 1) - nl(y[1].drop, 1),
    "n12": (x, y) => y[1].n12 - x[1].n12,
    "turnover": (x, y) => (y[0].to ?? -1) - (x[0].to ?? -1),
    "walk": (x, y) => (x[0].st[0] ? x[0].st[0][2] : 999) - (y[0].st[0] ? y[0].st[0][2] : 999),
  }[k] || ((x, y) => 0);
  return rows.sort(f);
}
function rowHTML(c, a, opt = {}) {
  const fav = isFav(c.seq);
  const meta = [GU[c.gu]?.replace(/구$/, "") + " " + c.umd, c.by ? c.by + "년" : "", c.hh ? c.hh.toLocaleString("ko-KR") + "세대" : "", a ? a.a + "㎡" : ""].filter(Boolean).join(" · ");
  const isNew = opt.newBadge && SEEN[c.seq] && c.last > SEEN[c.seq];
  let pr = "–", d = "", r3 = "";
  if (a) {
    pr = a.base ? `<small>${a.baseIsEst ? "추정" : "최근"}</small>${fmtE(a.base)}` : `<small>최근 1년 거래 없음</small>`;
    d = a.drop != null ? `<span class="d ${ud(a.drop)}">고점 ${pct(a.drop, 0)}</span>` : "";
    r3 = [stShort(c), a.ld ? `최근 ${fmtE(a.lp)}(${fmtD(a.ld)})` : "", a.jr != null ? `전세 ${fmtE(a.js)} · 전세가율 ${a.jr}%` : "", `1년 ${a.n12}건`].filter(Boolean).join(" · ");
  } else {
    r3 = [stShort(c), c.areas.filter(x => x.base).slice(0, 4).map(x => `${x.a}㎡ ${fmtE(x.base)}`).join(" · ") || "최근 1년 거래 없음"].filter(Boolean).join(" · ");
  }
  return `<div class="row"><button class="star${fav ? " on" : ""}" data-fav="${esc(c.seq)}" type="button" aria-label="즐겨찾기">${fav ? "★" : "☆"}</button>` +
    `<button class="rm" data-seq="${esc(c.seq)}" data-a="${a ? a.a : ""}" type="button"><div class="r1"><span class="nm">${esc(c.name)}${isNew ? '<span class="badge">새 거래</span>' : ""}</span><span class="pr">${pr}</span></div>` +
    `<div class="r2"><span class="l">${esc(meta)}</span>${d}</div><div class="r3">${r3}</div></button></div>`;
}
// 가까운 역: 목록용 짧은 표기 / 상세용 긴 표기 (도보 시간은 직선거리 기준 추정)
function stShort(c) { const s = c.st[0]; return s ? `${s[0]}역 ${s[2]}분` : ""; }
function stLong(c) {
  if (!c.st.length) return "";
  return "가까운 역: " + c.st.map((s, i) => `<b>${esc(s[0])}역</b>(${esc(s[1])}) ${i ? "" : "도보 "}약 ${s[2]}분`).join(" · ");
}
function renderFind(reset) {
  if (!DIRTY && !reset) return;
  if (DIRTY) { RES = sortRows(matchRows()); DIRTY = false; SHOWN = 0; $("#list").innerHTML = ""; }
  else if (reset && SHOWN) return;   // 이미 그려져 있으면 그대로(스크롤 위치 유지)
  $("#rcount").textContent = RES.length.toLocaleString("ko-KR") + "건";
  if (!RES.length) { $("#list").innerHTML = `<div class="msg">조건에 맞는 단지가 없습니다. 가격·면적 조건을 넓혀 보세요.</div>`; $("#more").hidden = true; return; }
  renderMore();
}
function renderMore() {
  const n = SHOWN ? 60 : 40;
  $("#list").insertAdjacentHTML("beforeend", RES.slice(SHOWN, SHOWN + n).map(([c, a]) => rowHTML(c, a)).join(""));
  SHOWN = Math.min(RES.length, SHOWN + n);
  $("#more").hidden = SHOWN >= RES.length;
  $("#more").textContent = `더 보기 (${(RES.length - SHOWN).toLocaleString("ko-KR")}건 남음)`;
}

// ── 즐겨찾기 ──
function renderFav() {
  const el = $("#favlist");
  const list = FAV.map(s => BY.get(s)).filter(Boolean);
  if (!list.length) { el.innerHTML = `<div class="msg">아직 즐겨찾기한 단지가 없습니다.<br>찾기 목록이나 단지 화면의 ☆를 눌러 추가하세요.</div>`; return; }
  el.innerHTML = list.map(c => rowHTML(c, null, {newBadge: true})).join("");
  if (!el.dataset.bound) { el.addEventListener("click", listClick); el.dataset.bound = 1; }
}

// ── 단지 상세 ──
let D = null;
async function renderApt(seq, area) {
  const el = $("#v-apt");
  const c = BY.get(seq);
  if (!c) { el.innerHTML = `<div class="msg">단지를 찾을 수 없습니다.</div>`; return; }
  if (!area || !c.areas.some(a => a.a === area)) {
    const best = [...c.areas].sort((x, y) => y.n12 - x.n12 || y.n - x.n)[0];
    area = best ? best.a : null;
  }
  const keep = D && D.seq === seq;
  D = {seq, c, area, jeonse: keep ? D.jeonse : true, period: keep ? D.period : "all", list: keep ? D.list : "trade", cancel: keep ? D.cancel : false};
  if (isFav(seq) && c.last) { SEEN[seq] = c.last; S.set("seen", SEEN); }
  const fav = isFav(seq);
  const info = [c.by ? c.by + "년 준공" : "", c.hh ? c.hh.toLocaleString("ko-KR") + "세대" : "", c.dongs ? c.dongs + "개 동" : "", c.top ? "최고 " + c.top + "층" : "", c.to != null ? `1년 거래 회전율 ${c.to}%` : ""].filter(Boolean).join(" · ");
  el.innerHTML = `<div class="dtop"><button class="back" id="back" type="button">← 뒤로</button><button class="star${fav ? " on" : ""}" data-fav="${esc(seq)}" type="button" aria-label="즐겨찾기">${fav ? "★" : "☆"}</button></div>
    <h2>${esc(c.name)}</h2>
    <div class="dsub">${esc(GU[c.gu] + " " + c.umd)}${c.road ? " · " + esc(c.road) : ""}<br>${esc(info || "단지 정보 없음")}${c.st.length ? `<br>${stLong(c)} <span class="mute">(직선거리 기준 추정)</span>` : ""}</div>
    <div class="chips" id="dareas">${c.areas.map(a => `<button class="chip${a.a === area ? " on" : ""}" data-a="${a.a}" type="button">${a.a}㎡ <span class="mute">${a.n12}</span></button>`).join("")}</div>
    <p class="note" style="margin:4px 2px 0">면적 옆 숫자 = 최근 1년 거래 건수</p>
    <div class="tiles" id="dtiles"></div>
    <div class="card"><div class="ch"><h3>거래가 추이</h3><div class="seg" id="dper"><button data-p="1" type="button">1년</button><button data-p="3" type="button">3년</button><button data-p="all" type="button">전체</button></div></div>
      <div class="lg" id="dlg"></div><div class="cv" id="dchart"><div class="msg">불러오는 중…</div></div></div>
    <div class="card"><div class="ch"><div class="seg" id="dlist"><button data-l="trade" type="button">매매</button><button data-l="rent" type="button">전월세</button></div>
      <label class="chk" id="dcx"><input type="checkbox"> 해제 거래 보기</label></div><div class="tbw" id="dtable"></div></div>`;
  $("#back").onclick = () => { if (navFromApp && history.length > 1) history.back(); else location.hash = "#find"; };
  el.querySelector(".dtop .star").onclick = e => toggleFav(e.currentTarget.dataset.fav);
  $("#dareas").onclick = e => { const b = e.target.closest(".chip"); if (b) location.replace("#apt/" + encodeURIComponent(seq) + "/" + b.dataset.a); };
  $("#dper").onclick = e => { const b = e.target.closest("button"); if (b) { D.period = b.dataset.p; drawApt(); } };
  $("#dlist").onclick = e => { const b = e.target.closest("button"); if (b) { D.list = b.dataset.l; drawAptTable(); } };
  $("#dcx input").onchange = e => { D.cancel = e.target.checked; drawAptTable(); };
  $("#dlg").onclick = e => { const b = e.target.closest("button[data-s]"); if (b && b.dataset.s === "jeonse") { D.jeonse = !D.jeonse; drawApt(); } };
  drawAptTiles();
  loadReb().then(r => { REB = r; if (D && D.seq === seq) { D.rebReady = true; drawAptTiles(); } });
  try {
    const det = await loadDetail(c.gu);
    if (!D || D.seq !== seq) return;
    D.det = det.apts[seq] || {t: [], r: []};
    drawAptTiles(); drawApt(); drawAptTable();
  } catch (e) {
    $("#dchart").innerHTML = `<div class="msg">거래 내역을 불러오지 못했습니다.</div>`;
  }
}
function drawAptTiles() {
  const a = D.c.areas.find(x => x.a === D.area);
  if (!a) { $("#dtiles").innerHTML = ""; return; }
  const t = (l, v, s) => `<div class="tile"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${s}</div></div>`;
  // 최근 3개월 시세: 추정 시세와 같은 방식(해제·직거래 제외, 2건 이상일 때 중간값)에 기간만 3개월
  let t3 = t("최근 3개월 시세", "…", "불러오는 중");
  if (D.det) {
    const from = ymAdd(CUR_YM, -2) * 100;
    const p = D.det.t.filter(x => Math.floor(x[1]) === D.area && !x[4] && !x[5] && x[0] >= from).map(x => x[2]);
    const v3 = p.length >= 2 ? Math.round(median(p)) : null, d3 = v3 != null && a.est ? (v3 / a.est - 1) * 100 : null;
    t3 = t("최근 3개월 시세", v3 != null ? fmtFull(v3) : "–",
      v3 != null ? `${p.length}건${d3 != null ? ` · 6개월보다 <b class="${ud(d3)}">${pct(d3, 1)}</b>` : ""}` : `최근 3개월 거래 ${p.length}건(2건 미만)`);
  }
  // 이 단지가 있는 구의 부동산원 주간 매매지수(같은 표본 아파트, 매주 발표라 실거래보다 빠름)
  const gn = GU[D.c.gu] || "구", rs = rebSer("sale", D.c.gu), r4 = rebChg(rs, 4);
  const tg = !D.rebReady ? t(gn + " 집값 흐름", "…", "불러오는 중")
    : r4 == null ? t(gn + " 집값 흐름", "–", "부동산원 주간지수 없음")
    : t(gn + " 집값 흐름", `<span class="${ud(r4)}">${pct(r4, 2)}</span><small> 4주</small>`,
        `12주 <b class="${ud(rebChg(rs, 12))}">${pct(rebChg(rs, 12), 1)}</b> · 부동산원 주간지수 ${rs[rs.length - 1][0].slice(5).replace("-", ".")} 기준`);
  $("#dtiles").innerHTML =
    t("추정 시세", a.est != null ? fmtFull(a.est) : "–", a.est != null ? "최근 6개월 거래 중간값" : "최근 6개월 거래 2건 미만") + t3 +
    t("최근 거래", a.ld ? fmtFull(a.lp) : "–", a.ld ? fmtD(a.ld) + " 계약" : "거래 없음") +
    t("전고점(5년)", a.hi ? fmtFull(a.hi) : "–", a.hi ? `${fmtD(a.hd)} · 지금 <b class="${ud(a.drop)}">${pct(a.drop, 1)}</b>` : "") +
    t("전세(6개월 중간값)", a.js ? fmtFull(a.js) : "–", a.jr != null ? `전세가율 ${a.jr}% · ${a.jn}건` : "최근 전세 거래 없음") + tg;
}
function aptSeries() {
  const det = D.det || {t: [], r: []}, area = D.area;
  const since = D.period === "all" ? 0 : ymAdd(CUR_YM, -12 * +D.period) * 100;
  const tr = det.t.filter(x => Math.floor(x[1]) === area && !x[4] && x[0] >= since);
  const js = det.r.filter(x => Math.floor(x[1]) === area && x[3] === 0 && x[0] >= since);
  return {tr, js, since};
}
function monthlyMedian(rows, vi) {
  const m = new Map();
  rows.forEach(r => { const k = Math.floor(r[0] / 100); (m.get(k) || m.set(k, []).get(k)).push(r[vi]); });
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => [ymdToMs(k), median(v)]);
}
function drawApt() {
  document.querySelectorAll("#dper button").forEach(b => b.classList.toggle("on", b.dataset.p === D.period));
  if (!D.det) return;
  const {tr, js, since} = aptSeries();
  $("#dlg").innerHTML = `<button type="button" data-s="trade"><i style="background:var(--s-trade)"></i>매매 ${tr.length}건</button>` +
    `<button type="button"><i class="ho"></i>직거래</button>` +
    `<button type="button" data-s="jeonse" class="${D.jeonse ? "" : "off"}"><i style="background:var(--s-jeonse)"></i>전세 ${js.length}건</button>` +
    `<span class="mute">선 = 월별 중간값(직거래 제외)</span>`;
  const series = [{cls: "trade", pts: tr.map(x => [ymdToMs(x[0]), x[2], x[5], `<div class="d">${fmtD(x[0])} · ${x[3]}층${x[5] ? " · 직거래" : ""}</div><b>매매 ${fmtFull(x[2])}</b>`]), line: monthlyMedian(tr.filter(x => !x[5]), 2)}];
  if (D.jeonse) series.push({cls: "jeonse", pts: js.map(x => [ymdToMs(x[0]), x[2], 0, `<div class="d">${fmtD(x[0])} · 전세</div><b>${fmtFull(x[2])}</b>`]), line: monthlyMedian(js, 2)});
  const x0 = since ? ymdToMs(since) : null;
  drawXY($("#dchart"), {series, x0, x1: Date.now(), yfmt: fmtE, mode: "xy"});
}
function drawAptTable() {
  document.querySelectorAll("#dlist button").forEach(b => b.classList.toggle("on", b.dataset.l === D.list));
  $("#dcx").hidden = D.list !== "trade";
  if (!D.det) return;
  const area = D.area;
  if (D.list === "trade") {
    const rows = D.det.t.filter(x => Math.floor(x[1]) === area && (D.cancel || !x[4])).slice(-40).reverse();
    // 이번 달·지난달은 신고 기한(계약 후 30일) 때문에 아직 다 안 들어옴 → 건수와 함께 알려 줌
    const pm = ymAdd(CUR_YM, -1), inM = (x, ym) => !x[4] && Math.floor(x[0] / 100) === ym;
    const nA = ym => D.det.t.filter(x => Math.floor(x[1]) === area && inM(x, ym)).length, nAll = ym => D.det.t.filter(x => inM(x, ym)).length;
    const lag = `<p class="note lag"><b>신고 진행 중</b> ${pm % 100}월 ${nA(pm)}건 · ${CUR_YM % 100}월 ${nA(CUR_YM)}건 <span class="mute">(단지 전체 ${nAll(pm)}건 · ${nAll(CUR_YM)}건)</span><br>계약 후 30일 안에 신고하는 구조라 이 두 달 거래는 앞으로 더 들어옵니다.</p>`;
    $("#dtable").innerHTML = lag + (rows.length ? `<table class="tb"><tr><th>계약일</th><th class="n">층</th><th class="n">거래가</th><th>비고</th></tr>` +
      rows.map(x => `<tr class="${x[4] ? "cx" : ""}"><td>${fmtD(x[0])}</td><td class="n">${x[3]}</td><td class="n">${fmtFull(x[2])}</td><td class="tag">${[x[4] ? "해제" : "", x[5] ? "직거래" : "", !x[4] && x[6] ? "등기" : "", !x[4] && !x[6] && x[0] < SIX_MO_AGO ? "⚠ 6개월+ 미등기" : ""].filter(Boolean).join(" · ")}</td></tr>`).join("") + `</table>`
      : `<div class="msg">이 면적의 매매 거래가 없습니다.</div>`);
  } else {
    const rows = D.det.r.filter(x => Math.floor(x[1]) === area).slice(-40).reverse();
    $("#dtable").innerHTML = rows.length ? `<table class="tb"><tr><th>계약일</th><th class="n">보증금</th><th class="n">월세</th><th>구분</th></tr>` +
      rows.map(x => `<tr><td>${fmtD(x[0])}</td><td class="n">${fmtFull(x[2])}</td><td class="n">${x[3] ? x[3].toLocaleString("ko-KR") + "만" : "–"}</td><td class="tag">${x[3] ? "월세" : "전세"}</td></tr>`).join("") + `</table>`
      : `<div class="msg">이 면적의 전월세 거래가 없습니다(최근 2년).</div>`;
  }
}

// ── 차트(SVG, 외부 라이브러리 없음) ──
const DRAWN = new Map();   // el → cfg (테마·화면 폭 바뀌면 다시 그림)
function niceTicks(lo, hi, n) {
  const span = hi - lo || 1, step0 = span / n, mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => span / s <= n) || 10 * mag;
  const out = []; for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(6));
  return out;
}
function drawXY(el, cfg) {
  DRAWN.set(el, cfg);
  const W = el.clientWidth, H = el.clientHeight;
  if (!W) return;
  const L = 46, R = 8, T = 10, B = 22;
  const xs = [], ys = [];
  cfg.series.forEach(s => { s.pts.forEach(p => { xs.push(p[0]); ys.push(p[1]); }); (s.line || []).forEach(p => { xs.push(p[0]); ys.push(p[1]); }); });
  (cfg.bars || []).forEach(p => { xs.push(p[0]); ys.push(p[1]); });
  if (cfg.ref != null && ys.length) ys.push(cfg.ref);
  if (!ys.length) { el.innerHTML = `<div class="msg">표시할 거래가 없습니다.</div>`; return; }
  let x0 = cfg.x0 ?? Math.min(...xs), x1 = cfg.x1 ?? Math.max(...xs);
  if (x1 - x0 < 864e5 * 60) { x0 -= 864e5 * 30; x1 += 864e5 * 30; }
  let y0 = cfg.zero ? 0 : Math.min(...ys), y1 = Math.max(...ys);
  const pad = (y1 - y0) * 0.08 || Math.abs(y1) * 0.05 || 1;
  if (!cfg.zero) y0 -= pad; y1 += pad;
  const ticks = niceTicks(y0, y1, 4);
  const sx = x => L + (x - x0) / (x1 - x0) * (W - L - R), sy = y => T + (1 - (y - y0) / (y1 - y0)) * (H - T - B);
  let g = "";
  ticks.forEach(v => { if (v < y0 || v > y1) return; const y = sy(v).toFixed(1); g += `<line class="gl" x1="${L}" x2="${W - R}" y1="${y}" y2="${y}"/><text class="ax" x="${L - 6}" y="${+y + 3.5}" text-anchor="end">${cfg.yfmt(v)}</text>`; });
  // x 눈금: 기간이 길면 연도, 짧으면 분기
  const d0 = new Date(x0), d1 = new Date(x1), longR = (x1 - x0) > 864e5 * 600;
  for (let y = d0.getUTCFullYear(); y <= d1.getUTCFullYear(); y++) {
    for (let m = 0; m < 12; m += longR ? 12 : 3) {
      const t = Date.UTC(y, m, 1); if (t < x0 || t > x1) continue;
      const x = sx(t).toFixed(1);
      g += `<line class="gl" x1="${x}" x2="${x}" y1="${T}" y2="${H - B}" stroke-dasharray="2 3"/><text class="ax" x="${x}" y="${H - 6}" text-anchor="middle">${longR ? "'" + String(y).slice(2) : String(y).slice(2) + "." + String(m + 1).padStart(2, "0")}</text>`;
    }
  }
  if (cfg.ref != null) { const ry = sy(cfg.ref).toFixed(1); g += `<line x1="${L}" x2="${W - R}" y1="${ry}" y2="${ry}" stroke="var(--sub)" stroke-width="1.2" stroke-dasharray="5 4"/><text class="ax" x="${W - R}" y="${+ry + 13}" text-anchor="end">${cfg.refLabel || ""}</text>`; }
  const hit = [];
  if (cfg.bars) {
    const bw = Math.max(2, (W - L - R) / Math.max(cfg.bars.length, 1) * 0.7);
    cfg.bars.forEach(p => {
      const x = sx(p[0]), y = sy(p[1]), y0p = sy(Math.max(0, y0));
      g += `<rect x="${(x - bw / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0, y0p - y).toFixed(1)}" rx="${Math.min(2, bw / 2)}" fill="var(--s-trade)" opacity="${p[3] ? .45 : 1}"/>`;
      hit.push({x, y, html: p[2]});
    });
  }
  cfg.series.forEach(s => {
    const col = `var(--s-${s.cls})`;
    s.pts.forEach(p => {
      const x = sx(p[0]), y = sy(p[1]);
      g += p[2] ? `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.2" fill="none" stroke="${col}" stroke-width="1.6"/>`
                : `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" fill="${col}" fill-opacity=".5" stroke="var(--panel)" stroke-width="1"/>`;
      hit.push({x, y, html: p[3]});
    });
    if (s.line && s.line.length > 1) g += `<polyline fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round" points="${s.line.map(p => sx(p[0]).toFixed(1) + "," + sy(p[1]).toFixed(1)).join(" ")}"/>`;
    if (cfg.mode === "x") (s.line || []).forEach(p => hit.push({x: sx(p[0]), y: sy(p[1]), html: p[2]}));
  });
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img">${g}<g class="hl"></g></svg><div class="tip"></div>`;
  const svg = el.querySelector("svg"), tip = el.querySelector(".tip"), hl = el.querySelector(".hl");
  const show = ev => {
    const r = svg.getBoundingClientRect(), px = ev.clientX - r.left, py = ev.clientY - r.top;
    let best = null, bd = Infinity;
    for (const h of hit) { const d = cfg.mode === "xy" ? (h.x - px) ** 2 + (h.y - py) ** 2 : Math.abs(h.x - px); if (d < bd) { bd = d; best = h; } }
    if (!best || (cfg.mode === "xy" && bd > 900)) { tip.style.display = "none"; hl.innerHTML = ""; return; }
    hl.innerHTML = cfg.mode === "xy" ? `<circle cx="${best.x}" cy="${best.y}" r="6" fill="none" stroke="var(--tx)" stroke-width="1.5"/>`
      : `<line x1="${best.x}" x2="${best.x}" y1="${T}" y2="${H - B}" stroke="var(--mute)" stroke-width="1"/><circle cx="${best.x}" cy="${best.y}" r="4" fill="var(--tx)"/>`;
    tip.innerHTML = best.html; tip.style.display = "block";
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    tip.style.left = Math.min(Math.max(0, best.x - tw / 2), W - tw) + "px";
    tip.style.top = Math.max(0, best.y - th - 12) + "px";
  };
  svg.addEventListener("pointerdown", show);
  svg.addEventListener("pointermove", ev => { if (ev.pointerType === "mouse" || ev.buttons) show(ev); });
  svg.addEventListener("pointerleave", () => { tip.style.display = "none"; hl.innerHTML = ""; });
}
function redrawCharts() { for (const [el, cfg] of DRAWN) if (el.isConnected && el.offsetParent) drawXY(el, cfg); }
let lastW = innerWidth, rt;
addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => { if (innerWidth === lastW) return; lastW = innerWidth; redrawCharts(); }, 200); });

// ── 구별 통계 ──
function guRecent(gu, back = 0) {         // 이번 달 제외 최근 3개월(back=12 → 1년 전 같은 3개월), 거래량 가중 평균
  const ms = GS?.gu[gu]?.months || [];
  const end = ymAdd(CUR_YM, -1 - back), start = ymAdd(end, -2);
  const sel = ms.filter(m => m[0] >= start && m[0] <= end);
  const n = sel.reduce((s, m) => s + m[1], 0);
  return {n, py: n ? sel.reduce((s, m) => s + m[2] * m[1], 0) / n : null};
}
// ── 시장 온도(월별 지표: market.json, 시장 탭을 처음 열 때만 받음) ──
let MK = null, MKP = null, REB = null, REBP = null;
function loadMarket() { return MKP || (MKP = getJSON("market.json").catch(e => { MKP = null; throw e; })); }
function loadReb() { return REBP || (REBP = getJSON("reb_weekly.json").catch(() => null)); }
// 부동산원 주간 지수: [[날짜, 지수], ...] → 최근 n주 전 대비 변동률(%)
function rebSer(kind, scope) { return REB?.series?.[kind]?.[scope] || []; }
function rebChg(s, weeks) { if (s.length <= weeks) return null; const a = s[s.length - 1][1], b = s[s.length - 1 - weeks][1]; return b ? (a / b - 1) * 100 : null; }
const mkIdx = ym => { const s = `${Math.floor(ym / 100)}-${String(ym % 100).padStart(2, "0")}`; return MK.months.indexOf(s); };
const mkMs = i => { const [y, m] = MK.months[i].split("-"); return Date.UTC(+y, +m - 1, 15); };
const mkLabel = i => MK.months[i].slice(2).replace("-", ".");
// 비교 창: 신고가 거의 끝난 달(이번 달·지난달 제외)의 최근 3개월 ↔ 1년 전 같은 3개월
function mkWin(back = 0) { const e = mkIdx(ymAdd(CUR_YM, -2 - back)); return e < 0 ? [] : [e - 2, e - 1, e].filter(i => i >= 0); }
function sumAt(arr, w) { return w.reduce((s, i) => s + (arr[i] || 0), 0); }
function avgAt(arr, w) { const v = w.map(i => arr[i]).filter(x => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; }
function nhAt(d, w) { const b = sumAt(d.nhb, w); return b >= 20 ? sumAt(d.nh, w) / b * 100 : null; }
// 찾기 탭의 가격·면적 조건(예산 범위)으로 band/afford 분포를 합산
function budgetSel() {
  const lo = num(F.pmin), hi = num(F.pmax);
  if (lo == null && hi == null) return null;
  const cats = F.areas.length ? F.areas.map(a => MK.cats.indexOf(a)).filter(i => i >= 0) : MK.cats.map((_, i) => i);
  const b0 = lo == null ? 0 : Math.floor(lo * 10000 / MK.bucket), b1 = hi == null ? 1e9 : Math.ceil(hi * 10000 / MK.bucket) - 1;
  const label = `${lo == null ? "" : lo + "억"}~${hi == null ? "" : hi + "억"} · ${F.areas.length ? ACATS.filter(c => F.areas.includes(c[0])).map(c => c[1]).join("·") : "전체 면적"}`;
  return {cats: new Set(cats), b0, b1, label};
}
function bandSeries(list, sel) {
  const out = new Array(MK.months.length).fill(0);
  for (const [i, c, b, v] of list) if (sel.cats.has(c) && b >= sel.b0 && b <= sel.b1) out[i] += v;
  return out;
}
async function renderMarket() {
  try { [MK, REB] = await Promise.all([loadMarket(), loadReb()]); } catch (e) { $("#mksum").textContent = "시장 데이터를 불러오지 못했습니다. 잠시 후 다시 열어 주세요."; return; }
  if (VIEW !== "market") return;
  const sel = $("#mkscope");
  if (!sel.options.length) {
    sel.innerHTML = `<option value="seoul">서울 전체</option>` + Object.entries(GU).map(([k, v]) => `<option value="${k}">${v}</option>`).join("");
    sel.onchange = () => { S.set("mkScope", sel.value); renderMarket(); };
    $("#mktable").addEventListener("click", e => { const tr = e.target.closest("tr[data-g]"); if (tr) { sel.value = tr.dataset.g; S.set("mkScope", sel.value); renderMarket(); scrollTo({top: 0, behavior: "smooth"}); } });
  }
  const scope = S.get("mkScope", "seoul"); sel.value = scope;
  const D = scope === "seoul" ? MK.seoul : MK.gu[scope];
  const name = scope === "seoul" ? "서울" : GU[scope];
  if (!D) { $("#mksum").textContent = "이 구의 데이터가 없습니다."; return; }
  const n = MK.months.length, curI = mkIdx(CUR_YM), partial = i => i >= mkIdx(ymAdd(CUR_YM, -1));
  const W = mkWin(), W1 = mkWin(12), Wp = mkWin(3);
  const wl = W.length ? `${+MK.months[W[0]].slice(5)}~${+MK.months[W[W.length - 1]].slice(5)}월` : "";
  // 요약 타일
  const vol = sumAt(D.vol, W) / (W.length || 1), vol1 = sumAt(D.vol, W1) / (W1.length || 1);
  const nh = nhAt(D, W), nhp = nhAt(D, Wp);
  const py = avgAt(D.py, W), py1 = avgAt(D.py, W1);
  const roll = D.py.map((_, i) => avgAt(D.py, [i - 2, i - 1, i].filter(j => j >= 0 && j < (curI < 0 ? n : mkIdx(ymAdd(CUR_YM, -1))))));
  let peak = null, peakI = -1; roll.forEach((v, i) => { if (v != null && (peak == null || v > peak)) { peak = v; peakI = i; } });
  const jr = avgAt(D.jr, W), jr1 = avgAt(D.jr, W1);
  const bs = budgetSel();
  const band = bs ? bandSeries(MK.band, bs) : null, aff = bs ? bandSeries(MK.afford, bs) : null;
  const bv = band ? sumAt(band, W) / (W.length || 1) : null, bv1 = band ? sumAt(band, W1) / (W1.length || 1) : null;
  const affI = W.length ? W[W.length - 1] : -1, aff1I = W1.length ? W1[W1.length - 1] : -1;
  const chg = (a, b) => (a != null && b) ? (a / b - 1) * 100 : null;
  const rs = rebSer("sale", scope), rj = rebSer("jeonse", scope), r52 = rebChg(rs, 52), r4 = rebChg(rs, 4);
  const t = (l, v, s) => `<div class="tile"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${s}</div></div>`;
  const pp = (a, b) => a != null && b != null ? `<b class="${ud(a - b)}">${a - b > 0 ? "+" : ""}${(a - b).toFixed(1)}%p</b>` : "–";
  $("#mktiles").innerHTML =
    t(`월 거래량 (${wl})`, `${Math.round(vol).toLocaleString("ko-KR")}<small>건</small>`, `1년 전보다 <b class="${ud(chg(vol, vol1))}">${pct(chg(vol, vol1), 0)}</b>`) +
    t("신고가 비율", nh != null ? `${nh.toFixed(0)}<small>%</small>` : "–", `직전 3개월보다 ${pp(nh, nhp)}`) +
    (rs.length ? t("집값 흐름(부동산원 지수)", `<span class="${ud(r52)}">${pct(r52, 1)}</span><small> 1년</small>`, `최근 4주 <b class="${ud(r4)}">${pct(r4, 2)}</b> · ${rs[rs.length - 1][0].slice(5).replace("-", ".")} 기준`)
                : t("평당가 중간값", fmtPy(py), `1년 전보다 <b class="${ud(chg(py, py1))}">${pct(chg(py, py1), 1)}</b> · 고점 대비 <b class="${ud(chg(py, peak))}">${pct(chg(py, peak), 0)}</b>`)) +
    t("전세가율", jr != null ? `${jr.toFixed(0)}<small>%</small>` : "–", `1년 전보다 ${pp(jr, jr1)}`) +
    t("내 예산대 거래량", bv != null ? `${Math.round(bv).toLocaleString("ko-KR")}<small>건/월</small>` : "–", bs ? `서울 · 1년 전보다 <b class="${ud(chg(bv, bv1))}">${pct(chg(bv, bv1), 0)}</b>` : "찾기 탭에서 가격을 정하면 표시") +
    t("내 예산 안 단지·면적", aff && affI >= 0 ? `${aff[affI].toLocaleString("ko-KR")}<small>곳</small>` : "–", aff && aff1I >= 0 ? `서울 · 1년 전 ${aff[aff1I].toLocaleString("ko-KR")}곳` : "찾기 탭에서 가격을 정하면 표시");
  // 한 줄 요약(설명만, 판단은 하지 않음)
  const parts = [];
  if (chg(vol, vol1) != null) parts.push(`${wl} 거래량은 1년 전보다 ${Math.abs(chg(vol, vol1)).toFixed(0)}% ${chg(vol, vol1) >= 0 ? "많고" : "적고"}`);
  if (nh != null) parts.push(`신고가 비율은 ${nh.toFixed(0)}%${nhp != null ? `로 직전 3개월보다 ${nh >= nhp ? "높아요" : "낮아요"}` : "예요"}`);
  let sumTxt = parts.length ? `${name} ${parts.join(", ")}.` : "";
  if (rs.length && r52 != null) sumTxt += ` 부동산원 매매지수는 1년 전보다 ${pct(r52, 1)}, 최근 4주 ${pct(r4, 2)} 움직였어요.`;
  else if (chg(py, peak) != null) sumTxt += ` 거래된 집의 평당가 중간값은 1년 전보다 ${pct(chg(py, py1), 0)}, ${peakI >= 0 ? mkLabel(peakI) + " 고점" : "고점"} 대비 ${pct(chg(py, peak), 0)}입니다(어떤 동네가 거래됐는지에 따라 흔들림).`;
  $("#mksum").textContent = sumTxt;
  // 차트(이번 달 제외, 최근 2개월은 신고 진행 중 표시)
  const done = [...Array(n).keys()].filter(i => i !== curI);
  const barsOf = (arr, unit) => done.map(i => [mkMs(i), arr[i], `<div class="d">${mkLabel(i)}${partial(i) ? " · 신고 진행 중" : ""}</div><b>${Math.round(arr[i]).toLocaleString("ko-KR")}${unit}</b>`, partial(i)]);
  const lineOf = (vals, fmt, from = 0) => done.filter(i => i >= from && vals[i] != null).map(i => [mkMs(i), vals[i], `<div class="d">${mkLabel(i)}${partial(i) ? " · 신고 진행 중" : ""}</div><b>${fmt(vals[i])}</b>`]);
  drawXY($("#mkvol"), {series: [], bars: barsOf(D.vol, "건"), yfmt: v => Math.round(v).toLocaleString("ko-KR"), zero: true, mode: "x"});
  if (band) {
    $("#mkbandcap").innerHTML = `찾기 탭 조건 <b>${esc(bs.label)}</b>에 들어가는 매매가 몇 건이었는지. <a href="#find">조건 바꾸기 →</a>`;
    drawXY($("#mkband"), {series: [], bars: barsOf(band, "건"), yfmt: v => Math.round(v).toLocaleString("ko-KR"), zero: true, mode: "x"});
    $("#mkaffcap").innerHTML = `그달 기준 추정 시세(최근 6개월 거래 중간값)가 <b>${esc(bs.label)}</b> 안에 드는 단지·면적 수. 줄어들면 집값이 내 예산에서 멀어지는 중입니다.`;
    drawXY($("#mkaff"), {series: [{cls: "trade", pts: [], line: lineOf(aff, v => v.toLocaleString("ko-KR") + "곳", 5)}], yfmt: v => Math.round(v).toLocaleString("ko-KR"), mode: "x"});
  } else {
    for (const id of ["mkband", "mkaff"]) { DRAWN.delete($("#" + id)); $("#" + id).innerHTML = `<div class="msg">찾기 탭에서 가격 범위를 정하면 표시됩니다. <a href="#find">찾기로 →</a></div>`; }
    $("#mkbandcap").textContent = ""; $("#mkaffcap").textContent = "";
  }
  const nhPct = D.nh.map((v, i) => D.nhb[i] >= 20 ? v / D.nhb[i] * 100 : null);
  drawXY($("#mknh"), {series: [{cls: "trade", pts: [], line: lineOf(nhPct, v => v.toFixed(1) + "%", Math.max(0, mkIdx(202301)))}], yfmt: v => v.toFixed(0) + "%", mode: "x"});
  drawXY($("#mkpy"), {series: [{cls: "trade", pts: [], line: lineOf(D.py, v => "평당 " + fmtPy(v))}], yfmt: fmtPy, mode: "x"});
  drawXY($("#mkjr"), {series: [{cls: "jeonse", pts: [], line: lineOf(D.jr, v => v.toFixed(1) + "%")}], yfmt: v => v.toFixed(0) + "%", mode: "x"});
  drawReb();
  // 매수·매도 심리: 부동산원 매매·전세 수급동향(서울·권역 단위, 100 = 균형)
  const sdKey = scope === "seoul" ? "seoul" : (REB?.gu_region?.[scope] || null);
  const sd = sdKey ? rebSer("sale_sd", sdKey) : [];
  if (sd.length > 4) {
    const last = sd[sd.length - 1][1], prev = sd[sd.length - 5][1];
    $("#mksum").textContent += ` 매매수급지수는 ${last.toFixed(1)}로 4주 전(${prev.toFixed(1)})보다 ${last >= prev ? "올라" : "내려"} ${last >= 100 ? "아직 사려는 사람이 더 많지만" : "팔려는 사람이 더 많고"}, 심리가 ${last >= prev ? "강해지는" : "약해지는"} 중이에요.`;
  }
  drawSd();
  // 25개 구 비교
  $("#mktnote").textContent = wl ? `${wl} 기준` : "";
  const rows = Object.keys(GU).map(g => { const d = MK.gu[g]; if (!d) return null;
    const a = avgAt(d.py, W), b = avgAt(d.py, W1); const rr = rebChg(rebSer("sale", g), 52);
    return {g, py: a, yoy: rr != null ? rr : chg(a, b), nh: nhAt(d, W), jr: avgAt(d.jr, W)}; }).filter(Boolean).sort((x, y) => (y.py || 0) - (x.py || 0));
  $("#mktable").innerHTML = `<tr><th>구</th><th class="n">평당가</th><th class="n">${REB ? "지수 1년" : "1년"}</th><th class="n">신고가</th><th class="n">전세가율</th></tr>` +
    rows.map(r => `<tr class="clk${r.g === scope ? " sel" : ""}" data-g="${r.g}"><td>${GU[r.g].replace(/구$/, "")}</td><td class="n">${fmtPy(r.py)}</td><td class="n ${ud(r.yoy)}">${pct(r.yoy, 0)}</td><td class="n">${r.nh != null ? r.nh.toFixed(0) + "%" : "–"}</td><td class="n">${r.jr != null ? r.jr.toFixed(0) + "%" : "–"}</td></tr>`).join("");
}

// 부동산원 주간 카드(가격지수·수급지수) 공통: 그래프 ↔ 주간표. 고른 보기는 이 기기에 기억(sh_<p>View·Kind·Span).
function viewOpts(p, redraw) {
  const o = {view: S.get(p + "View", "chart") === "table" ? "table" : "chart", kind: S.get(p + "Kind", "sale") === "jeonse" ? "jeonse" : "sale", span: S.get(p + "Span", 52) === 104 ? 104 : 52};
  const v = $(`#mk${p}v`), k = $(`#mk${p}k`), s = $(`#mk${p}s`);
  if (!v.dataset.bound) {
    v.dataset.bound = 1;
    v.onclick = e => { const b = e.target.closest("button"); if (b) { S.set(p + "View", b.dataset.v); redraw(); } };
    k.onclick = e => { const b = e.target.closest("button"); if (b) { S.set(p + "Kind", b.dataset.k); redraw(); } };
    s.onclick = e => { const b = e.target.closest("button"); if (b) { S.set(p + "Span", +b.dataset.s); redraw(); } };
  }
  v.querySelectorAll("button").forEach(b => b.classList.toggle("on", b.dataset.v === o.view));
  k.querySelectorAll("button").forEach(b => b.classList.toggle("on", b.dataset.k === o.kind));
  s.querySelectorAll("button").forEach(b => b.classList.toggle("on", +b.dataset.s === o.span));
  k.hidden = s.hidden = o.view !== "table";
  return o;
}
// 1년 = 최근 12개월, 2년 = 24개월(달 단위로 잘라 첫 줄이 한두 칸만 남지 않게)
function lastMonths(arr, span) {
  if (!arr.length) return [];
  const ymOf = d => +d.slice(0, 7).replace("-", ""), from = ymAdd(ymOf(arr[arr.length - 1][0]), -(span === 104 ? 23 : 11));
  return arr.filter(x => ymOf(x[0]) >= from);
}
// 달마다 한 줄, 주마다 한 칸(주 날짜 = 조사 기준 월요일). cls(v) → 칸 색 단계, txt(v) → 칸 숫자
function heatGrid(ch, cls, txt, unit, aria) {
  const rows = [];
  for (const [d, v] of ch) { const ym = d.slice(2, 7).replace("-", "."); if (!rows.length || rows[rows.length - 1].ym !== ym) rows.push({ym, w: []}); rows[rows.length - 1].w.push([d, v]); }
  return `<div class="rhm" role="table" aria-label="${esc(aria)}">` + rows.map(r => `<div class="m" role="rowheader">${r.ym}</div>` +
    r.w.map(([d, v]) => `<div class="c ${cls(v)}" role="cell" title="${d.slice(2).replace(/-/g, ".")} 주 ${txt(v)}${unit}"><i>${d.slice(5).replace("-", ".")}</i><b>${txt(v)}</b></div>`).join("") +
    (r.w.length < 5 ? `<div style="grid-column:span ${5 - r.w.length}"></div>` : "")).join("") + `</div>`;
}
function heatLegend(lo, hi, note) {
  const sw = ["d4", "d3", "d2", "d1", "z", "u1", "u2", "u3", "u4"].map(c => `<span style="background:var(--h-${c})"></span>`).join("");
  return `<div class="rlg"><span>${lo}</span><div class="sw">${sw}</div><span>${hi}</span><span class="mute">· ${note}</span></div>`;
}
const dot = c => `<i style="display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--s-${c})"></i>`;
const wkLine = (s, nm, dg) => s.map(([d, v]) => [Date.parse(d + "T00:00:00Z"), v, `<div class="d">${d.slice(2).replace(/-/g, ".")} 주</div><b>${nm} ${v.toFixed(dg)}</b>`]);

// 가격지수: 그래프(지수 수준) ↔ 주간표(전주 대비 변동률 칸)
const REB_BINS = [0.05, 0.15, 0.30];     // 칸 색 구간(%): 0 / ~0.05 / ~0.15 / ~0.30 / 그 이상
const r2 = v => Math.round(v * 100) / 100;
function rebStep(v) { const a = Math.abs(r2(v)); if (!a) return "z"; const i = REB_BINS.findIndex(b => a <= b); return (v > 0 ? "u" : "d") + (i < 0 ? 4 : i + 1); }
function wkTxt(v) { const x = r2(v); return x ? (x > 0 ? "+" : "") + x.toFixed(2) : "0.00"; }
function drawReb() {
  const scope = S.get("mkScope", "seoul"), name = scope === "seoul" ? "서울" : GU[scope];
  const rs = rebSer("sale", scope), rj = rebSer("jeonse", scope);
  const o = viewOpts("reb", drawReb), box = $("#mkrebc"), tab = $("#mkrebt");
  if (!rs.length) {
    DRAWN.delete(box); box.hidden = false; tab.hidden = true; $("#mkreblg").textContent = "";
    box.innerHTML = `<div class="msg">부동산원 지수를 아직 받지 못했습니다(다음 아침 수집 후 표시).</div>`;
    return;
  }
  $("#mkrebnote").textContent = `${name} · ${REB.last_week || ""} 주`;
  if (o.view === "chart") {
    tab.hidden = true; box.hidden = false;
    $("#mkreblg").innerHTML = `<span>${dot("trade")} 매매 ${pct(rebChg(rs, 52), 1)}(1년)</span><span>${dot("jeonse")} 전세 ${pct(rebChg(rj, 52), 1)}(1년)</span><span>같은 표본 아파트의 가격 변화(2026.7.6 = 100). 거래 구성에 흔들리지 않아 가격 흐름 보기에 가장 좋습니다. 매주 목요일 발표.</span>`;
    drawXY(box, {series: [{cls: "trade", pts: [], line: wkLine(rs, "매매", 2)}, {cls: "jeonse", pts: [], line: wkLine(rj, "전세", 2)}], yfmt: v => v.toFixed(0), mode: "x"});
    return;
  }
  // 주간표: 전주 대비 변동률(%). 부동산원 발표값은 더 정밀한 지수로 계산해 가끔 0.01%p 다를 수 있음.
  box.hidden = true; tab.hidden = false;
  $("#mkreblg").innerHTML = `<span>칸 하나 = 한 주의 전주 대비 변동률(%). 오르면 빨강, 내리면 파랑, 많이 움직일수록 진합니다. 설·추석 주는 발표가 없어 빠집니다.</span>`;
  const s = o.kind === "sale" ? rs : rj, kn = o.kind === "sale" ? "매매" : "전세";
  const all = s.slice(1).map((x, i) => [x[0], (x[1] / s[i][1] - 1) * 100]), ch = lastMonths(all, o.span);
  if (!ch.length) { tab.innerHTML = `<div class="msg">표시할 주간 데이터가 없습니다.</div>`; return; }
  // 맨 끝에서 같은 방향으로 몇 주 연속인지 + 그동안 누적 변동
  const sg = Math.sign(r2(all[all.length - 1][1]));
  let k = 0; while (sg && k < all.length && Math.sign(r2(all[all.length - 1 - k][1])) === sg) k++;
  const cum = k ? (s[s.length - 1][1] / s[s.length - 1 - k][1] - 1) * 100 : 0;
  const lastK = all.slice(-Math.min(Math.max(k, 1), 6)).map(x => wkTxt(x[1])).join(" → ");
  const sum = !sg ? `이번 주는 보합(0.00%)이에요.`
    : k === 1 ? `<b class="${sg > 0 ? "up" : "dn"}">이번 주 ${sg > 0 ? "상승" : "하락"}</b> ${wkTxt(all[all.length - 1][1])}% <span class="mute">(직전 주는 ${all.length > 1 ? wkTxt(all[all.length - 2][1]) + "%" : "–"})</span>`
    : `<b class="${sg > 0 ? "up" : "dn"}">${k}주 연속 ${sg > 0 ? "상승" : "하락"}</b> · 그동안 ${pct(cum, 2)} <span class="mute">(${k > 6 ? "최근 6주 " : ""}${lastK})</span>`;
  tab.innerHTML = `<p class="rsum">${esc(name)} ${kn} ${sum}</p>` + heatGrid(ch, rebStep, wkTxt, "%", `${name} ${kn} 주간 변동률`) + heatLegend("내림", "오름", "구간 0.05 / 0.15 / 0.30%");
}

// 수급지수(100 = 균형): 그래프 ↔ 주간표(그 주의 지수 칸, 100보다 높으면 빨강·낮으면 파랑)
const SD_BINS = [3, 7, 15];              // 100에서 떨어진 정도: 1 미만 = 균형(회색) / ~3 / ~7 / ~15 / 그 이상
const r1 = v => Math.round(v * 10) / 10;
function sdStep(v) { const a = Math.abs(r1(v) - 100); if (a < 1) return "z"; const i = SD_BINS.findIndex(b => a < b); return (v > 100 ? "u" : "d") + (i < 0 ? 4 : i + 1); }
function drawSd() {
  const scope = S.get("mkScope", "seoul"), name = scope === "seoul" ? "서울" : GU[scope];
  const key = scope === "seoul" ? "seoul" : (REB?.gu_region?.[scope] || null);
  const sd = key ? rebSer("sale_sd", key) : [], jd = key ? rebSer("jeonse_sd", key) : [];
  const o = viewOpts("sd", drawSd), box = $("#mksdc"), tab = $("#mksdt");
  if (!sd.length) {
    DRAWN.delete(box); box.hidden = false; tab.hidden = true; $("#mksdlg").textContent = ""; $("#mksdnote").textContent = "";
    box.innerHTML = `<div class="msg">부동산원 수급지수를 아직 받지 못했습니다(다음 수집 후 표시).</div>`;
    return;
  }
  const rn = key === "seoul" ? "서울" : key;
  $("#mksdnote").textContent = `${key === "seoul" ? "서울" : key + "(" + name + " 포함)"} · ${sd[sd.length - 1][0].slice(5).replace("-", ".")} 주`;
  const kbNote = `KB 매수우위지수와는 조사·계산 방식이 달라 <b>숫자 수준은 다르고 방향을 보는 용도</b>입니다.`;
  if (o.view === "chart") {
    tab.hidden = true; box.hidden = false;
    const prev = sd.length > 4 ? sd[sd.length - 5][1] : null;
    $("#mksdlg").innerHTML = `<span>${dot("trade")} 매매수급 <b>${sd[sd.length - 1][1].toFixed(1)}</b>${prev != null ? ` (4주 전 ${prev.toFixed(1)})` : ""}</span>` +
      (jd.length ? `<span>${dot("jeonse")} 전세수급 <b>${jd[jd.length - 1][1].toFixed(1)}</b></span>` : "") +
      `<span>100보다 높으면 사려는(전세는 구하려는) 사람이 더 많고, 낮으면 팔려는 사람이 더 많습니다. ${kbNote}</span>`;
    drawXY(box, {series: [{cls: "trade", pts: [], line: wkLine(sd, "매매수급", 1)}].concat(jd.length ? [{cls: "jeonse", pts: [], line: wkLine(jd, "전세수급", 1)}] : []), yfmt: v => v.toFixed(0), mode: "x", ref: 100, refLabel: "100 = 균형"});
    return;
  }
  box.hidden = true; tab.hidden = false;
  const sale = o.kind === "sale", s = sale ? sd : jd, kn = sale ? "매매수급" : "전세수급";
  $("#mksdlg").innerHTML = `<span>칸 하나 = 그 주의 ${kn}지수. 100보다 높으면 빨강(${sale ? "사려는" : "전세 구하려는"} 사람이 더 많음), 낮으면 파랑(${sale ? "팔려는 사람" : "전세 놓으려는 집"}이 더 많음), 100에서 멀수록 진합니다. ${kbNote}</span>`;
  const ch = lastMonths(s, o.span);
  if (!ch.length) { tab.innerHTML = `<div class="msg">표시할 주간 데이터가 없습니다.</div>`; return; }
  // 요약: 지금 수준(100 기준) + 몇 주째 같은 방향으로 움직이는지
  const last = s[s.length - 1][1], gap = r1(last) - 100;
  let k = 0, dir = 0;
  for (let i = s.length - 1; i > 0; i--) { const dd = Math.sign(r1(s[i][1]) - r1(s[i - 1][1])); if (!dd || (dir && dd !== dir)) break; dir = dd; k++; }
  const lvl = Math.abs(gap) < 1 ? "100 근처(균형)" : gap > 0 ? `100보다 높음 · ${sale ? "사려는" : "전세 구하려는"} 사람이 더 많음` : `100보다 낮음 · ${sale ? "팔려는 사람" : "전세 놓으려는 집"}이 더 많음`;
  const mv = !k ? "지난주와 같아요."
    : k === 1 ? `<b class="${dir > 0 ? "up" : "dn"}">이번 주 ${dir > 0 ? "올라감" : "내려감"}</b> <span class="mute">(직전 주 ${s[s.length - 2][1].toFixed(1)})</span>`
    : `<b class="${dir > 0 ? "up" : "dn"}">${k}주 연속 ${dir > 0 ? "올라가는" : "내려가는"} 중</b> <span class="mute">(${k}주 전 ${s[s.length - 1 - k][1].toFixed(1)})</span>`;
  tab.innerHTML = `<p class="rsum">${esc(rn)} ${kn} <b class="${gap >= 1 ? "up" : gap <= -1 ? "dn" : ""}">${last.toFixed(1)}</b> · ${lvl}<br>${mv}</p>` +
    heatGrid(ch, sdStep, v => v.toFixed(1), "", `${rn} ${kn}지수 주간표`) +
    heatLegend(sale ? "매도 우위" : "공급 우위", sale ? "매수 우위" : "수요 우위", "100 기준 ±1 / 3 / 7 / 15");
}

// ── 구 지도(서울 모양 격자: 7열 × 5행, 실제 위치를 대략 반영) ──
const GRID = {"11320":[0,4],"11350":[0,5],"11305":[0,3],
  "11380":[1,1],"11110":[1,2],"11290":[1,3],"11230":[1,4],"11260":[1,5],
  "11500":[2,0],"11440":[2,1],"11410":[2,2],"11140":[2,3],"11200":[2,4],"11215":[2,5],"11740":[2,6],
  "11470":[3,0],"11560":[3,1],"11590":[3,2],"11170":[3,3],"11680":[3,4],"11710":[3,5],
  "11530":[4,0],"11545":[4,1],"11620":[4,2],"11650":[4,3]};
// ── 지도: 단지(실제 지도, Leaflet은 지도 탭을 처음 열 때만 불러옴) / 구별 요약(격자) ──
let MAPMODE = S.get("mapMode", "apt"), MAP = null, MLAYER = null, MSIG = "", APLAYER = null;
async function drawApplyLayer() {
  const on = S.get("mapApply", true), cb = $("#mapap");
  if (cb) { cb.checked = on; cb.onchange = () => { S.set("mapApply", cb.checked); drawApplyLayer(); }; }
  if (APLAYER) { APLAYER.remove(); APLAYER = null; }
  if (!on || !MAP) return;
  const ap = await loadApply();
  if (!ap?.items) return;
  const ms = ap.items.filter(x => x.lat && apStatus(x).k !== "end").map(x => {
    const st = apStatus(x), nx = apNext(x);
    return L.circleMarker([x.lat, x.lng], {radius: 9, color: "#ffffff", weight: 2, fillColor: "#f47230", fillOpacity: .95})
      .bindPopup(() => `<b>${esc(x.name)}</b> <span class="st ${st.k}">${st.t}</span><br><span class="mute">${esc((x.gu ? GU[x.gu] : "") + " " + (x.umd || ""))} · 대략 위치</span>` +
        (nx ? `<br>${esc(nx.nm)} ${dShort(nx.b)}` : "") + `<br>분양가 ${apRange(x)}<br><a class="go" href="#sale/${encodeURIComponent(x.id)}">청약 정보 →</a>`, {maxWidth: 260});
  });
  APLAYER = L.featureGroup(ms).addTo(MAP);
}
const PY_BREAKS = [3000, 4000, 5000, 6000, 7500, 9000];   // 평당가(만원) 구간 → RAMP 7단계
function pyStep(v) { let i = 0; while (i < PY_BREAKS.length && v >= PY_BREAKS[i]) i++; return i; }
function renderMap() {
  const hasGeo = C.some(c => c.lat);
  const mode = hasGeo ? MAPMODE : "gu";
  $("#mapmode").hidden = !hasGeo;
  document.querySelectorAll("#mapmode button").forEach(b => b.classList.toggle("on", b.dataset.m === mode));
  if (!$("#mapmode").dataset.bound) {
    $("#mapmode").onclick = e => { const b = e.target.closest("button"); if (!b) return; MAPMODE = b.dataset.m; S.set("mapMode", MAPMODE); renderMap(); };
    $("#mapmode").dataset.bound = 1;
  }
  $("#mapapt").hidden = mode !== "apt"; $("#mapgu").hidden = mode !== "gu";
  if (mode === "gu") renderGuGrid(); else renderAptMap();
}
function loadLeaflet() {
  if (window.L) return Promise.resolve();
  return new Promise((ok, ng) => {
    const css = document.createElement("link"); css.rel = "stylesheet"; css.crossOrigin = "anonymous";
    css.href = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.css";
    css.integrity = "sha384-sHL9NAb7lN7rfvG5lfHpm643Xkcjzp4jFvuavGOndn6pjVqS6ny56CAt3nsEVT4H";
    document.head.appendChild(css);
    const sc = document.createElement("script"); sc.crossOrigin = "anonymous";
    sc.src = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.js";
    sc.integrity = "sha384-cxOPjt7s7Iz04uaHJceBmS+qpjv2JkIHNVcuOrM+YHwZOmJGBXI00mdUXEq65HTH";
    sc.onload = ok; sc.onerror = ng; document.head.appendChild(sc);
  });
}
async function renderAptMap() {
  try { await loadLeaflet(); } catch (e) { $("#map").innerHTML = `<div class="msg">지도를 불러오지 못했습니다. 잠시 후 다시 열어 주세요.</div>`; return; }
  if (VIEW !== "map") return;
  const first = !MAP;
  if (first) {
    MAP = L.map("map", {zoomControl: true, scrollWheelZoom: false, preferCanvas: true, renderer: L.canvas({tolerance: 8}), zoomSnap: 0.5});
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}).addTo(MAP);
    MAP.setView([37.5565, 126.988], 11);
  } else MAP.invalidateSize();
  drawApplyLayer();
  const sig = JSON.stringify(F);
  if (sig === MSIG && MLAYER) return;
  MSIG = sig;
  // 단지별로 조건에 맞는 면적 모으기
  const by = new Map();
  for (const [c, a] of matchRows()) { if (!by.has(c.seq)) by.set(c.seq, {c, as: []}); by.get(c.seq).as.push(a); }
  let noGeo = 0;
  const ms = [];
  for (const {c, as} of by.values()) {
    if (!c.lat) { noGeo++; continue; }
    const pys = as.map(a => a.ppy).filter(Boolean);
    const py = pys.length ? Math.min(...pys) : null;
    const col = py ? RAMP[pyStep(py)] : "#9aa3af";
    ms.push(L.circleMarker([c.lat, c.lng], {radius: 7, color: "#0d1b33", weight: 1, opacity: .55, fillColor: col, fillOpacity: .9})
      .bindPopup(() => mapPopup(c, as), {maxWidth: 260, autoPanPadding: [20, 20]}));
  }
  if (MLAYER) MLAYER.remove();
  MLAYER = L.featureGroup(ms).addTo(MAP);
  $("#mapnote").textContent = `조건에 맞는 단지 ${ms.length.toLocaleString("ko-KR")}곳` + (noGeo ? ` (위치 정보가 없는 ${noGeo}곳은 목록에서만 보임)` : "") + " · 점 색 = 평당가";
  if (first && ms.length) MAP.fitBounds(MLAYER.getBounds(), {padding: [20, 20], maxZoom: 14});
  const lab = ["~3천", "3~4천", "4~5천", "5~6천", "6~7.5천", "7.5~9천", "9천~"];
  $("#mramp").innerHTML = `<span>평당가(만원)</span>` + RAMP.map((c, i) => `<span><span class="sw" style="background:${c}"></span> ${lab[i]}</span>`).join("") + `<span><span class="sw" style="background:#9aa3af"></span> 최근 거래 없음</span>`;
}
function mapPopup(c, as) {
  const meta = [GU[c.gu].replace(/구$/, "") + " " + c.umd, c.by ? c.by + "년" : "", c.hh ? c.hh.toLocaleString("ko-KR") + "세대" : ""].filter(Boolean).join(" · ");
  const best = [...as].sort((x, y) => y.n12 - x.n12)[0];
  return `<b>${esc(c.name)}</b><br><span class="mute">${esc(meta)}</span>` + (c.st[0] ? `<br>${esc(c.st[0][0])}역(${esc(c.st[0][1])}) 도보 약 ${c.st[0][2]}분` : "") +
    as.map(a => `<div class="pop-a"><span>${a.a}㎡</span><span>${a.base ? (a.baseIsEst ? "추정 " : "최근 ") + fmtE(a.base) : "거래 없음"}${a.drop != null ? ` <span class="${ud(a.drop)}">${pct(a.drop, 0)}</span>` : ""}</span></div>`).join("") +
    `<a class="go" href="#apt/${encodeURIComponent(c.seq)}/${best ? best.a : ""}">상세 보기 →</a>`;
}
function renderGuGrid() {
  const counts = {}, seen = new Set();
  matchRows({ignoreGu: true}).forEach(([c]) => { if (!seen.has(c.seq)) { seen.add(c.seq); counts[c.gu] = (counts[c.gu] || 0) + 1; } });
  const vals = Object.keys(GU).map(g => [g, guRecent(g).py]).filter(x => x[1]).sort((a, b) => a[1] - b[1]);
  const step = {}; vals.forEach(([g], i) => step[g] = Math.min(RAMP.length - 1, Math.floor(i / vals.length * RAMP.length)));
  const el = $("#ggrid");
  el.innerHTML = Object.entries(GRID).map(([g, [r, c]]) => {
    const st = step[g] ?? 0;
    return `<button class="gcell${F.gus.includes(g) ? " sel" : ""}" data-g="${g}" type="button" style="grid-row:${r + 1};grid-column:${c + 1};background:${RAMP[st]};color:${st < 3 ? "#0d1b33" : "#fff"}"><b>${GU[g].replace(/구$/, "")}</b><span>${fmtPy(guRecent(g).py)}</span><small>${(counts[g] || 0).toLocaleString("ko-KR")}곳</small></button>`;
  }).join("");
  if (!el.dataset.bound) {
    el.addEventListener("click", e => { const b = e.target.closest(".gcell"); if (!b) return; F.gus = [b.dataset.g]; saveF(); setupFind.sync(); DIRTY = true; SCROLL.find = 0; go("#find"); });
    el.dataset.bound = 1;
  }
  if (vals.length) $("#ramp").innerHTML = `평당가 낮음 ${RAMP.map(c => `<span class="sw" style="background:${c}"></span>`).join("")} 높음 <span class="mute">(${fmtPy(vals[0][1])} ~ ${fmtPy(vals[vals.length - 1][1])})</span>`;
}

// ── 청약(분양) 정보: data/apply_view.json (청약 탭·지도에서 처음 필요할 때만 받음) ──
let AP = null, APP = null;
function loadApply() { return APP || (APP = getJSON("apply_view.json").catch(() => null)); }
const TODAY_S = `${NOW.getFullYear()}-${String(NOW.getMonth() + 1).padStart(2, "0")}-${String(NOW.getDate()).padStart(2, "0")}`;
function dShort(s) { if (!s) return "–"; const d = new Date(s.slice(0, 10) + "T00:00:00"); return isNaN(d) ? s : `${d.getMonth() + 1}.${d.getDate()}(${"일월화수목금토"[d.getDay()]})`; }
function dday(s) { return Math.round((new Date(s.slice(0, 10) + "T00:00:00") - new Date(TODAY_S + "T00:00:00")) / 864e5); }
function apSteps(x) {
  return [["모집공고", [x.pblanc, x.pblanc]], ["특별공급", x.sp], ["1순위(해당지역)", x.r1], ["2순위(해당지역)", x.r2], ["당첨자 발표", [x.ann, x.ann]], ["계약", x.ct]]
    .filter(s => s[1] && s[1][0]);
}
function apStatus(x) {
  const t = TODAY_S;
  const first = (x.sp && x.sp[0]) || (x.r1 && x.r1[0]) || (x.rcpt && x.rcpt[0]);
  const lastRcpt = (x.r2 && (x.r2[1] || x.r2[0])) || (x.r1 && (x.r1[1] || x.r1[0])) || (x.rcpt && x.rcpt[1]);
  if (first && t < first) return {k: "soon", t: "접수 예정"};
  if (lastRcpt && t <= lastRcpt) return {k: "on", t: "접수 중"};
  if (x.ann && t < x.ann) return {k: "wait", t: "발표 대기"};
  if (x.ct && x.ct[1] && t <= x.ct[1]) return {k: "wait", t: "계약 기간"};
  return {k: "end", t: "종료"};
}
function apNext(x) { for (const [nm, [b, e]] of apSteps(x)) if ((e || b) >= TODAY_S) return {nm, b, e}; return null; }
function apRange(x) { const p = x.models.map(m => m.price).filter(Boolean); if (!p.length) return "–"; const a = Math.min(...p), b = Math.max(...p); return a === b ? fmtE(a) : `${fmtE(a)}~${fmtE(b)}`; }
function apNew(x) { return (x.first_seen && dday(x.first_seen) >= -7) || (x.pblanc && dday(x.pblanc) >= -7); }
function apBest(x) {   // 결과 요약: 1순위 해당지역 최고 경쟁률·최저 당첨가점
  const rates = x.models.map(m => parseFloat(String(m.rate1 || "").replace(/[^\d.]/g, ""))).filter(v => !isNaN(v));
  const mins = x.models.map(m => m.score?.min).filter(v => v != null);
  return [rates.length ? `1순위 최고 ${Math.max(...rates)}:1` : "", mins.length ? `최저 당첨가점 ${Math.min(...mins)}~${Math.max(...mins)}점` : ""].filter(Boolean).join(" · ");
}
let APF = S.get("apFilter", "live");
async function renderApply() {
  renderMe();
  AP = await loadApply();
  if (VIEW !== "apply") return;
  const el = $("#aplist");
  if (!AP || !AP.items) { el.innerHTML = `<div class="msg">청약 정보를 아직 받지 못했습니다. 공공데이터포털 활용신청 후 다음 아침 수집 때부터 표시됩니다.</div>`; return; }
  $("#apupd").textContent = AP.updated_at ? "기준 " + AP.updated_at.slice(5, 10).replace("-", ".") : "";
  const live = AP.items.filter(x => apStatus(x).k !== "end"), done = AP.items.filter(x => apStatus(x).k === "end");
  $("#apfilter").innerHTML = [["live", `진행·예정 ${live.length}`], ["end", `지난 공고 ${done.length}`], ["all", "전체"]]
    .map(([k, l]) => `<button class="chip${APF === k ? " on" : ""}" data-f="${k}" type="button">${l}</button>`).join("");
  $("#apfilter").onclick = e => { const b = e.target.closest(".chip"); if (b) { APF = b.dataset.f; S.set("apFilter", APF); renderApply(); } };
  let list = APF === "live" ? live : APF === "end" ? done : AP.items;
  list = [...list].sort((a, b) => APF === "live" ? ((apNext(a)?.b || "9") < (apNext(b)?.b || "9") ? -1 : 1) : ((b.pblanc || "") > (a.pblanc || "") ? 1 : -1));
  if (!list.length) { el.innerHTML = `<div class="msg">${APF === "live" ? "지금 진행 중이거나 예정된 서울 분양 공고가 없습니다." : "공고가 없습니다."}</div>`; return; }
  el.innerHTML = list.map(x => {
    const st = apStatus(x), nx = apNext(x);
    const when = nx ? `<span class="next">${esc(nx.nm)} ${dShort(nx.b)}${nx.e && nx.e !== nx.b ? "~" + dShort(nx.e) : ""}${dday(nx.b) >= 0 ? ` · D-${dday(nx.b)}` : ""}</span>` : esc(apBest(x) || "결과 집계 전");
    const meta = [x.gu ? GU[x.gu].replace(/구$/, "") + " " + (x.umd || "") : x.region, x.total ? `총 ${x.total.toLocaleString("ko-KR")}세대` : "", x.builder].filter(Boolean).join(" · ");
    return `<div class="row"><button class="rm" data-ap="${esc(x.id)}" type="button" style="padding-left:14px">
      <div class="r1"><span class="nm">${esc(x.name)}${apNew(x) ? '<span class="badge">NEW</span>' : ""}<span class="st ${st.k}">${st.t}</span></span><span class="pr">${apRange(x)}</span></div>
      <div class="r2"><span class="l">${esc(meta)}</span></div><div class="r3">${when}</div>
      ${x.regs.length ? `<div>${x.regs.map(r => `<span class="rg">${esc(r)}</span>`).join("")}</div>` : ""}</button></div>`;
  }).join("");
  if (!el.dataset.bound) { el.addEventListener("click", e => { const b = e.target.closest("[data-ap]"); if (b) go("#sale/" + encodeURIComponent(b.dataset.ap)); }); el.dataset.bound = 1; }
}
async function renderSale(id) {
  const el = $("#v-sale");
  AP = await loadApply();
  const x = AP?.items?.find(i => i.id === id);
  if (!x) { el.innerHTML = `<div class="dtop"><button class="back" id="sback" type="button">← 뒤로</button></div><div class="msg">공고를 찾을 수 없습니다.</div>`; $("#sback").onclick = () => history.back(); return; }
  const st = apStatus(x), nx = apNext(x), me = myScore();
  const rows = apSteps(x).map(([nm, [b, e]]) => {
    const isNext = nx && nm === nx.nm;
    return `<tr class="${isNext ? "nx" : ""}"><td>${esc(nm)}</td><td class="n">${dShort(b)}${e && e !== b ? " ~ " + dShort(e) : ""}</td><td class="n">${(e || b) >= TODAY_S ? "D-" + Math.max(0, dday(b)) : ""}</td></tr>`;
  }).join("") + (x.movein ? `<tr><td>입주 예정</td><td class="n">${esc(String(x.movein).replace(/(\d{4})(\d{2})/, "$1.$2"))}</td><td></td></tr>` : "");
  const mdl = x.models.map(m => {
    const n = m.near || {};
    const gap = m.price && n.med ? m.price - n.med : null;
    const sp = Object.entries(m.spd || {}).map(([k, v]) => `${k} ${v}`).join(", ");
    const sc = m.score;
    const meCmp = me && sc?.min != null ? `<div class="kv"><span>└ 내 가점 ${me.total}점(간이)</span><b class="${me.total >= sc.min ? "ok" : "ng"}">${me.total >= sc.min ? "최저 당첨가점 이상" : "최저보다 " + (sc.min - me.total) + "점 부족"}</b></div>` : "";
    return `<div class="mdl"><div class="h"><b>${m.area ? m.area.toFixed(2) + "㎡" : esc(m.ty)}</b><span class="mute" style="font-size:12px">${esc(m.ty)}</span><b style="margin-left:auto">${m.price ? fmtFull(m.price) : "–"}</b></div>
      <div class="kv"><span>공급</span><b>일반 ${m.gen ?? "–"} · 특별 ${m.sp ?? "–"}${sp ? `<span class="mute" style="font-weight:400"> (${esc(sp)})</span>` : ""}</b></div>
      <div class="kv"><span>주변 시세 <span class="mute">(같은 ${n.scope || "동"}·비슷한 면적 ${n.n || 0}곳, 참고)</span></span><b>${n.med ? fmtE(n.med) : "–"}${gap != null ? ` <span class="${gap < 0 ? "dn" : "up"}">분양가 ${gap < 0 ? fmtE(-gap) + " 낮음" : fmtE(gap) + " 높음"}</span>` : ""}</b></div>
      ${n.newMed ? `<div class="kv"><span>└ 10년 이내 준공 단지 <span class="mute">(${n.newN}곳)</span></span><b>${fmtE(n.newMed)}</b></div>` : ""}
      ${m.rate1 ? `<div class="kv"><span>1순위 해당지역 경쟁률</span><b>${esc(m.rate1)}${/\d/.test(m.rate1) && !/:/.test(m.rate1) ? ":1" : ""}${m.req1 != null ? ` <span class="mute">(${m.req1.toLocaleString("ko-KR")}건)</span>` : ""}</b></div>` : ""}
      ${sc ? `<div class="kv"><span>당첨 가점(해당지역)</span><b>최저 ${sc.min ?? "–"} · 평균 ${sc.avg ?? "–"} · 최고 ${sc.max ?? "–"}</b></div>${meCmp}` : ""}</div>`;
  }).join("");
  el.innerHTML = `<div class="dtop"><button class="back" id="sback" type="button">← 뒤로</button></div>
    <h2>${esc(x.name)} <span class="st ${st.k}">${st.t}</span></h2>
    <div class="dsub">${esc(x.addr || "")}<br>${esc([x.kind, x.type, x.total ? `총 ${x.total.toLocaleString("ko-KR")}세대` : "", x.builder ? "시공 " + x.builder : ""].filter(Boolean).join(" · "))}</div>
    ${x.regs.length ? `<div style="margin:-4px 0 10px">${x.regs.map(r => `<span class="rg">${esc(r)}</span>`).join("")}</div>` : ""}
    <div class="card"><div class="ch"><h3>일정</h3></div><div class="tbw"><table class="tb">${rows}</table></div></div>
    <div class="card"><div class="ch"><h3>주택형별</h3><span class="note">분양가는 최고가 기준</span></div>${mdl || `<div class="msg">주택형 정보가 아직 없습니다.</div>`}</div>
    <div class="btns" style="padding:0">${x.url ? `<a class="btn" href="${esc(x.url)}" target="_blank" rel="noopener">청약홈 공고 보기</a>` : ""}${x.home ? `<a class="btn ghost" href="${esc(/^https?:/.test(x.home) ? x.home : "https://" + x.home)}" target="_blank" rel="noopener">분양 홈페이지</a>` : ""}</div>
    <p class="note">주변 시세는 같은 동(적으면 같은 구)·비슷한 전용면적 단지들의 추정 시세 중간값으로, 신축 프리미엄·입지 차이를 반영하지 않은 <b>참고용</b>입니다. 위치는 동 중심의 대략 위치입니다. 전매제한·실거주 의무·재당첨 제한은 공고문으로 확인하세요.</p>`;
  $("#sback").onclick = () => { if (navFromApp && history.length > 1) history.back(); else location.hash = "#apply"; };
}

// ── 내 청약 가점·자격 간이 점검(입력값은 이 기기에만 저장) ──
let ME = S.get("applyMe", {});
const ymNow = () => TODAY_S.slice(0, 7);
function monthsBetween(a, b) { if (!a || !b) return null; const [y1, m1] = a.split("-").map(Number), [y2, m2] = b.split("-").map(Number); return (y2 - y1) * 12 + (m2 - m1); }
function addYears(ym, n) { const [y, m] = ym.split("-").map(Number); return `${y + n}-${String(m).padStart(2, "0")}`; }
function acctScore(m) { if (m == null || m < 0) return 0; if (m < 6) return 1; if (m < 12) return 2; return Math.min(17, Math.floor(m / 12) + 2); }
function myScore() {
  if (!ME.birth || !ME.acct) return null;
  const now = ymNow();
  let noHome = 0, nhYears = null;
  if (ME.owned !== "now") {
    let start = addYears(ME.birth, 30);
    if (ME.married === "y" && ME.marriedAt && ME.marriedAt < start) start = ME.marriedAt;
    if (ME.owned === "past" && ME.ownedEnd && ME.ownedEnd > start) start = ME.ownedEnd;
    const m = monthsBetween(start, now);
    if (m != null && m >= 0) { nhYears = m / 12; noHome = Math.min(32, 2 * (Math.floor(m / 12) + 1)); }
  }
  const deps = Math.min(6, Math.max(0, parseInt(ME.deps || "0", 10) || 0));
  const depScore = 5 * (deps + 1);
  const am = monthsBetween(ME.acct, now);
  let acct = acctScore(am);
  const spouse = ME.married === "y" && ME.spouseAcct ? Math.min(3, Math.floor(acctScore(monthsBetween(ME.spouseAcct, now)) * 0.5)) : 0;
  acct = Math.min(17, acct + spouse);
  return {total: noHome + depScore + acct, noHome, nhYears, depScore, deps, acct, spouse, am};
}
function renderMe() {
  const el = $("#apme"), R = POL?.apply_rules || {};
  const sc = myScore(), open = !!S.get("meOpen", !sc);
  const sum = sc ? `내 청약 가점(간이) <b class="score">${sc.total}</b>점 / 84` : "내 청약 가점·자격 간이 점검";
  let body = "";
  if (open) {
    const f = (k, l, type = "month", extra = "") => `<div class="cf"><label for="me_${k}">${l}</label><input id="me_${k}" data-k="${k}" type="${type}" ${extra} value="${esc(ME[k] ?? "")}"><span class="u"></span></div>`;
    const sel = (k, l, opts) => `<div class="cf"><label for="me_${k}">${l}</label><select id="me_${k}" data-k="${k}">${opts.map(([v, t]) => `<option value="${v}"${(ME[k] ?? opts[0][0]) === v ? " selected" : ""}>${t}</option>`).join("")}</select><span class="u"></span></div>`;
    body = `<div class="cg me">
      ${f("birth", "생년월")}
      ${sel("married", "혼인", [["n", "미혼"], ["y", "기혼"]])}
      ${f("marriedAt", "혼인신고 연월")}
      ${sel("owned", "주택 소유 이력(세대)", [["never", "없음"], ["past", "있었으나 처분"], ["now", "현재 보유"]])}
      ${f("ownedEnd", "처분(무주택 시작) 연월")}
      ${f("deps", "부양가족 수(본인 제외)", "number", 'inputmode="numeric" min="0" max="10"')}
      ${f("acct", "청약통장 가입 연월")}
      ${f("pays", "납입 인정 횟수", "number", 'inputmode="numeric" min="0"')}
      ${f("deposit", "통장 잔액(예치금, 만원)", "number", 'inputmode="numeric" min="0"')}
      ${f("spouseAcct", "배우자 통장 가입 연월(선택)")}
      ${sel("head", "세대주", [["y", "예"], ["n", "아니오"]])}
      ${sel("won5", "최근 5년 내 세대 당첨", [["n", "없음"], ["y", "있음"]])}
      </div>`;
  }
  let res = "";
  if (sc) {
    const nhTxt = ME.owned === "now" ? "주택 보유 중 → 가점제 대상 아님" : sc.nhYears == null ? "만 30세 전·미혼이라 아직 0점" : `약 ${sc.nhYears.toFixed(1)}년`;
    const dep = num(ME.deposit), months = sc.am ?? 0, pays = num(ME.pays);
    const depArea = dep == null ? null : dep >= (R.deposit_all ?? 1e9) ? "모든 면적" : dep >= (R.deposit_135 ?? 1e9) ? "135㎡ 이하" : dep >= (R.deposit_102 ?? 1e9) ? "102㎡ 이하" : dep >= (R.deposit_85 ?? 1e9) ? "85㎡ 이하" : "부족";
    const ck = (ok, t) => `<div class="kv"><span>${t}</span><b class="${ok ? "ok" : "ng"}">${ok ? "충족" : "미충족"}</b></div>`;
    res = `<div class="res">
      <div class="kv"><span>무주택 기간 <span class="mute">(${esc(nhTxt)})</span></span><b>${sc.noHome} / 32</b></div>
      <div class="kv"><span>부양가족 ${sc.deps}명</span><b>${sc.depScore} / 35</b></div>
      <div class="kv"><span>청약통장 가입 ${Math.floor(months / 12)}년 ${months % 12}개월${sc.spouse ? ` + 배우자 ${sc.spouse}점` : ""}</span><b>${sc.acct} / 17</b></div>
      <h4 style="margin:10px 0 4px;font-size:13px;color:var(--acc)">서울(투기과열지구) 1순위 간이 점검</h4>
      ${ck(months >= (R.rank1_months ?? 24), `통장 가입 ${R.rank1_months ?? 24}개월 이상`)}
      ${ck(ME.head !== "n", "세대주")}
      ${ck(ME.won5 !== "y", "최근 5년 내 세대 당첨 없음")}
      ${ck(ME.owned !== "now", "무주택(가점제 신청 조건)")}
      <div class="kv"><span>민영주택 예치금 <span class="mute">(85㎡ 이하 ${R.deposit_85 ?? "?"}만·102㎡ ${R.deposit_102 ?? "?"}만·135㎡ ${R.deposit_135 ?? "?"}만·전 면적 ${R.deposit_all ?? "?"}만)</span></span><b class="${depArea && depArea !== "부족" ? "ok" : "ng"}">${depArea ?? "잔액 입력"}</b></div>
      <div class="kv"><span>국민주택 납입 ${R.rank1_payments ?? 24}회 이상</span><b class="${pays != null && pays >= (R.rank1_payments ?? 24) ? "ok" : "ng"}">${pays == null ? "횟수 입력" : pays >= (R.rank1_payments ?? 24) ? "충족" : "미충족"}</b></div>
      </div>`;
  }
  el.innerHTML = `<div class="ch" style="cursor:pointer" id="metog"><h3 style="font-weight:600">${sum}</h3><span class="mute">${open ? "접기 ▴" : "입력 ▾"}</span></div>${body}${res}
    <div class="src">간이 계산이며 실제 자격·점수는 다를 수 있습니다. 기준 ${esc(R.as_of || "")}: ${esc(R.src_score || "")} · ${esc(R.src_rank || "")}. 무주택 기간은 만 30세(그 전에 혼인했다면 혼인신고일)부터 계산합니다. 정확한 확인은 <a href="${esc(R.link || "https://www.applyhome.co.kr")}" target="_blank" rel="noopener">청약홈 가점계산기·자격확인</a>에서 하세요. 입력값은 이 기기 브라우저에만 저장됩니다.</div>`;
  $("#metog").onclick = () => { S.set("meOpen", !open); renderMe(); };
  el.querySelectorAll("[data-k]").forEach(i => i.addEventListener("change", () => {
    ME[i.dataset.k] = i.value; S.set("applyMe", ME); S.set("meOpen", true); renderMe();
  }));
}

// ── 예산 계산기 ──
const CALC = [
  ["내 자금", [["cash", "모은 돈", "억"], ["gift", "가족 지원·증여", "억"], ["other", "기타 대출(사내대출 등)", "억"]]],
  ["주택담보대출", [["ltv", "LTV(담보인정비율)", "%"], ["cap", "대출 최대 금액", "억"], ["rate", "금리", "%"], ["years", "만기", "년"]]],
  ["DSR (연소득을 넣으면 적용)", [["income", "연소득(세전)", "만원"], ["dsr", "DSR 한도", "%"], ["stress", "스트레스 금리 가산", "%p"], ["debtpay", "기존 대출 연간 원리금", "만원"]]],
  ["부대비용", [["etc", "기타(등기·법무·이사 등)", "만원", "예: 500"], ["relief", "취득세 감면액(생애최초 등)", "만원"], ["taxover", "취득세율 직접 입력", "%", "비우면 법정 세율"]]],
];
let B = S.get("budget", {});
let POL = null;   // 공개 대출 규제 기본값(data/policy.json). 금리는 직접 입력
// 칸을 비워 두면 기본값을 쓴다(직접 넣으면 그 값이 우선)
function defVal(k) {
  if (!POL) return null;
  return {ltv: B.first !== false ? POL.ltv_first : POL.ltv_general, years: POL.years, dsr: POL.dsr, stress: POL.stress}[k] ?? null;
}
function v(k) { const x = num(B[k]); return x != null ? x : defVal(k); }
function capFor(P) {                     // 대출 최대 금액: 직접 넣으면 고정값, 비우면 집값 구간별 상한
  if (num(B.cap) != null) return {amt: num(B.cap) * 10000, tier: false};
  if (!POL) return null;
  const t = POL.cap_tiers.find(t => t[0] == null || P <= t[0]);
  return {amt: t[1], tier: true};
}
function placeholderFor(k) {
  if (!POL) return "";
  if (k === "cap") return "집값별";
  if (k === "rate") return "직접 입력";
  const d = defVal(k); return d == null ? "" : "기본 " + d;
}
function acqTaxRate(P) {                 // P: 만원. 1주택 유상취득 기본세율(지방세법 제11조)
  if (v("taxover") != null) return v("taxover") / 100;
  const e = P / 10000;
  if (e <= 6) return 0.01;
  if (e <= 9) return (e * 2 / 3 - 3) / 100;
  return 0.03;
}
function brokerFee(P) {                  // 서울시 주택 매매 중개보수 상한요율(2021.10.19 이후 계약)
  let f;
  if (P < 5000) f = Math.min(P * 0.006, 25);
  else if (P < 20000) f = Math.min(P * 0.005, 80);
  else if (P < 90000) f = P * 0.004;
  else if (P < 120000) f = P * 0.005;
  else if (P < 150000) f = P * 0.006;
  else f = P * 0.007;
  return B.vat !== false ? f * 1.1 : f;
}
function costs(P) {
  const rate = acqTaxRate(P);
  const tax = P * rate, edu = P * rate * 0.1, farm = B.big85 ? P * 0.002 : 0, fee = brokerFee(P), etc = v("etc") || 0, rel = v("relief") || 0;
  return {tax, edu, farm, fee, etc, rel, rate, total: tax + edu + farm + fee + etc - rel};
}
function annuity(pay, ratePct, years) {   // 연간 상환 가능액 → 대출 가능액(원리금균등)
  const r = ratePct / 100 / 12, n = years * 12;
  return r ? pay / 12 * (1 - Math.pow(1 + r, -n)) / r : pay / 12 * n;
}
function loanFor(P) {
  const lim = [];
  if (v("ltv") != null) lim.push(["LTV", P * v("ltv") / 100]);
  const cap = capFor(P); if (cap) lim.push(["대출 최대 금액", cap.amt]);
  if (v("income") != null && v("dsr") != null && v("rate") != null && v("years")) {
    const pay = v("income") * v("dsr") / 100 - (v("debtpay") || 0);
    lim.push(["DSR", Math.max(0, annuity(pay, v("rate") + (v("stress") || 0), v("years")))]);
  }
  if (!lim.length) return {amt: 0, by: "대출 조건 미입력", lim};
  const m = lim.reduce((a, b) => b[1] < a[1] ? b : a);
  return {amt: Math.max(0, Math.min(m[1], P)), by: m[0], lim};
}
// 대출 한도 3가지를 따로 보여 주고, 가장 작은 값이 적용됐음을 표시
function loanRows(P, L) {
  if (!L.lim.length) return `<div class="kv"><span>주택담보대출</span><b>0 <span class="mute">(대출 조건 미입력)</span></b></div>`;
  const desc = {
    "LTV": `LTV ${v("ltv")}% × 집값 ${fmtE(P)} <span class="mute">· 집값에 비례</span>`,
    "대출 최대 금액": capFor(P)?.tier ? `대출 최대 금액 <span class="mute">· 집값 ${fmtE(P)} 구간 상한</span>` : `대출 최대 금액 <span class="mute">· 고정</span>`,
    "DSR": `DSR ${v("dsr")}% · 연소득 ${(v("income") || 0).toLocaleString("ko-KR")}만 <span class="mute">· 집값과 무관</span>`,
  };
  return `<div class="kv"><span><b>주택담보대출</b> <span class="mute">(아래 중 가장 작은 값)</span></span><b>${fmtFull(L.amt)}</b></div>` +
    L.lim.map(([k, val]) => `<div class="kv sub"><span>${k === L.by ? "▶ " : "· "}${desc[k]}</span><b class="${k === L.by ? "" : "mute"}">${fmtE(val)}</b></div>`).join("");
}
// LTV 가 한도일 때: 현금이 얼마 이상이면 DSR·최대 금액이 한도가 되어 대출이 더 안 늘어나는지
function loanNote(P, L) {
  const fixed = L.lim.filter(x => x[0] !== "LTV");
  if (!v("ltv") || !fixed.length) return "";
  const f = fixed.reduce((a, b) => b[1] < a[1] ? b : a);
  if (L.by === "LTV") {
    const Pstar = f[1] / (v("ltv") / 100), cashStar = Pstar + costs(Pstar).total - f[1];
    return `<div class="note" style="margin-top:6px">LTV는 집값의 ${v("ltv")}%라서, 현금이 늘어 더 비싼 집을 살 수 있으면 대출 한도도 같이 커집니다. 내 자금이 약 <b>${fmtE(cashStar)}</b>을 넘으면 그때부터는 ${f[0]}(${fmtE(f[1])})이 한도가 되어 대출이 더 늘지 않습니다.</div>`;
  }
  return `<div class="note" style="margin-top:6px">지금은 ${L.by}(${fmtE(L.amt)})이 한도라서, 현금이 더 늘어도 대출은 늘지 않고 현금만큼 살 수 있는 집값이 올라갑니다.</div>`;
}
function own() { return ((v("cash") || 0) + (v("gift") || 0) + (v("other") || 0)) * 10000; }
function calcResult() {
  const T = own(); if (!T) return null;
  let lo = 0, hi = 500000;   // 50억까지 탐색
  for (let i = 0; i < 50; i++) { const P = (lo + hi) / 2; if (T + loanFor(P).amt >= P + costs(P).total) lo = P; else hi = P; }
  const max = Math.floor(lo / 100) * 100;
  return {max, own: T, loan: loanFor(max), cost: costs(max)};
}
function monthly(L) { if (!L || v("rate") == null || !v("years")) return null; const r = v("rate") / 100 / 12, n = v("years") * 12; return r ? L * r / (1 - Math.pow(1 + r, -n)) : L / n; }
function renderCalc() {
  const form = $("#calcform");
  if (!form.dataset.built) {
    form.innerHTML = CALC.map(([h, fs]) => `<h4>${h}</h4>` + (h === "주택담보대출" ? `<label class="chk" style="margin:2px 0 6px"><input type="checkbox" id="c_first"> 생애최초 주택 구입 <span class="mute">(LTV 70%, 6개월 내 전입 의무)</span></label>` +
        `<div class="note" style="margin:0 0 4px">흐린 글씨 칸은 <b>공식 기본값</b>을 쓰는 중입니다(최대 금액: 집값 15억 이하 6억·25억 이하 4억·초과 2억). 숫자를 넣으면 그 값이 우선이고, 지우면 기본값으로 돌아갑니다. <button class="mini" id="c_reset" type="button">기본값으로</button></div>` : "") +
      fs.map(([k, l, u]) => `<div class="cf"><label for="c_${k}">${l}</label><input id="c_${k}" data-k="${k}" inputmode="decimal"><span class="u">${u}</span></div>`).join("") +
      (h.startsWith("DSR") ? `<div class="note" style="margin:2px 0 4px">스트레스 금리 기본 3%p는 <b>변동금리 기준</b>입니다. 5년 이상 고정(주기형·혼합형)으로 받으면 가산폭이 작아져 한도가 더 커질 수 있으니 은행에서 확인하세요.</div>` : "")).join("") +
      `<div style="margin-top:8px"><label class="chk"><input type="checkbox" id="c_big85"> 전용 85㎡ 초과(농어촌특별세 0.2%)</label></div>` +
      `<div style="margin-top:6px"><label class="chk"><input type="checkbox" id="c_vat"> 중개보수에 부가세 10% 포함</label></div>`;
    form.querySelectorAll("input[data-k]").forEach(i => { i.value = B[i.dataset.k] ?? ""; });
    $("#c_big85").checked = !!B.big85; $("#c_vat").checked = B.vat !== false; $("#c_chk").value = B.chk ?? "";
    $("#c_first").checked = B.first !== false;
    const ph = () => form.querySelectorAll("input[data-k]").forEach(i => { i.placeholder = placeholderFor(i.dataset.k); });
    ph();
    $("#c_reset").onclick = () => { ["ltv", "cap", "years", "dsr", "stress"].forEach(k => { delete B[k]; $("#c_" + k).value = ""; }); S.set("budget", B); ph(); calcOut(); };
    form.addEventListener("input", e => {
      const i = e.target;
      if (i.dataset.k) B[i.dataset.k] = i.value.replace(/[^\d.]/g, "");
      if (i.id === "c_big85") B.big85 = i.checked;
      if (i.id === "c_vat") B.vat = i.checked;
      if (i.id === "c_first") { B.first = i.checked; form.querySelectorAll("input[data-k]").forEach(x => { x.placeholder = placeholderFor(x.dataset.k); }); }
      S.set("budget", B); calcOut();
    });
    $("#c_chk").addEventListener("input", e => { B.chk = e.target.value.replace(/[^\d.]/g, ""); S.set("budget", B); calcOut(); });
    form.dataset.built = 1;
  }
  calcOut();
}
function costRows(c) {
  return `<div class="kv"><span>취득세(${(c.rate * 100).toFixed(2)}%)</span><b>${fmtFull(c.tax)}</b></div>` +
    `<div class="kv"><span>지방교육세</span><b>${fmtFull(c.edu)}</b></div>` +
    (c.farm ? `<div class="kv"><span>농어촌특별세</span><b>${fmtFull(c.farm)}</b></div>` : "") +
    `<div class="kv"><span>중개보수(상한)</span><b>${fmtFull(c.fee)}</b></div>` +
    (c.etc ? `<div class="kv"><span>기타 비용</span><b>${fmtFull(c.etc)}</b></div>` : "") +
    (c.rel ? `<div class="kv"><span>취득세 감면</span><b>−${fmtFull(c.rel)}</b></div>` : "") +
    `<div class="kv"><span><b>부대비용 합계</b></span><b>${fmtFull(c.total)}</b></div>`;
}
function calcOut() {
  const r = calcResult(), el = $("#calcres");
  const pol = POL ? `<div class="src"><b>대출 기본값</b> (기준 ${esc(POL.as_of)}) · LTV: ${esc(POL.sources.ltv)} · 최대 금액: ${esc(POL.sources.cap)} · DSR·스트레스 금리·만기: ${esc(POL.sources.dsr)}</div>` : "";
  const srcs = pol + `<div class="src">취득세: 지방세법 제11조 1주택 유상취득 기본세율(6억 이하 1%, 6~9억 구간식, 9억 초과 3%), 지방교육세는 취득세의 10%로 계산 · 중개보수: 서울특별시 주택 중개보수 등에 관한 조례 상한요율(2021.10.19 이후 계약) · 기준 2026.11 확인. 세법·규제는 바뀔 수 있으니 계약 전 위택스·중개사·은행에서 꼭 확인하세요.</div>`;
  if (!r) { el.innerHTML = `<div class="res"><div class="note">위에 내 자금을 넣으면 살 수 있는 최대 가격을 계산합니다.</div></div>` + srcs; }
  else {
    const m = monthly(r.loan.amt);
    el.innerHTML = `<div class="res"><div class="note">살 수 있는 최대 매매가</div><div class="big">${fmtFull(r.max)}</div>
      <div class="kv"><span>내 자금 합계</span><b>${fmtFull(r.own)}</b></div>
      ${loanRows(r.max, r.loan)}
      ${m ? `<div class="kv"><span>월 상환액(원리금균등, 대략)</span><b>${Math.round(m).toLocaleString("ko-KR")}만</b></div>` : ""}
      ${costRows(r.cost)}${loanNote(r.max, r.loan)}${v("income") != null && v("rate") == null ? `<div class="note short" style="margin-top:6px">금리를 넣어야 DSR(소득 기준) 한도가 계산됩니다. 지금은 LTV·최대 금액만 반영돼 대출이 실제보다 크게 나올 수 있습니다.</div>` : ""}</div>
      <div class="btns"><button class="btn" id="c_go" type="button">이 예산으로 단지 찾기</button></div>` + srcs;
    $("#c_go").onclick = () => { F.pmax = String(+(r.max / 10000).toFixed(1)); F.pmin = String(Math.max(0, +(r.max / 10000 - 3).toFixed(1))); saveF(); setupFind.sync(); DIRTY = true; SCROLL.find = 0; go("#find"); };
  }
  const P = num(B.chk) != null ? num(B.chk) * 10000 : null, ce = $("#chkres");
  if (!P) { ce.innerHTML = ""; return; }
  const c = costs(P), L = loanFor(P), need = P + c.total - L.amt, gap = own() - need;
  ce.innerHTML = `<div class="res">${loanRows(P, L)}${costRows(c)}
    <div class="kv"><span><b>필요한 내 자금</b></span><b>${fmtFull(need)}</b></div>
    <div class="kv"><span>${gap >= 0 ? "여유" : "부족"}</span><b class="${gap >= 0 ? "" : "short"}">${fmtFull(Math.abs(gap))}</b></div></div>`;
}

// ── 백업(내보내기·가져오기) ──
function backupObj() { return {app: "seoul-home", version: 1, exported_at: new Date().toISOString(), data: {fav: FAV, seen: SEEN, filters: F, budget: B, mkScope: S.get("mkScope", null), applyMe: ME}}; }
function setupBackup() {
  const msg = t => { $("#bkmsg").textContent = t; };
  $("#bkexp").onclick = () => {
    const blob = new Blob([JSON.stringify(backupObj(), null, 1)], {type: "application/json"});
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
    a.download = "seoul-home-backup-" + new Date().toISOString().slice(0, 10) + ".json";
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    msg("파일을 내보냈습니다. 카카오톡 안에서 저장이 안 되면 '복사하기'로 메모앱에 붙여 두세요.");
  };
  $("#bkcopy").onclick = async () => { try { await navigator.clipboard.writeText(JSON.stringify(backupObj())); msg("복사했습니다. 메모앱 등에 붙여 두세요."); } catch (e) { msg("복사하지 못했습니다. 내보내기를 이용하세요."); } };
  $("#bkimp").onclick = () => $("#bkfile").click();
  $("#bkfile").onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const o = JSON.parse(await f.text());
      if (o.app !== "seoul-home" || !o.data) throw new Error("형식");
      const d = o.data;
      if (Array.isArray(d.fav)) { FAV = d.fav.filter(x => typeof x === "string"); S.set("fav", FAV); }
      if (d.seen && typeof d.seen === "object") { SEEN = d.seen; S.set("seen", SEEN); }
      if (d.filters && typeof d.filters === "object") { F = Object.assign({}, FDEF, d.filters); saveF(); setupFind.sync(); DIRTY = true; }
      if (d.budget && typeof d.budget === "object") { B = d.budget; S.set("budget", B); $("#calcform").dataset.built = ""; renderCalc(); }
      if (d.mkScope) S.set("mkScope", d.mkScope);
      if (d.applyMe && typeof d.applyMe === "object") { ME = d.applyMe; S.set("applyMe", ME); }
      msg("가져왔습니다.");
    } catch (err) { msg("이 파일은 가져올 수 없습니다(seoul-home 백업 파일인지 확인)."); }
    e.target.value = "";
  };
}

// ── 하단 출처 ──
function renderFooter() {
  const up = META?.updated_at ? META.updated_at.slice(0, 16).replace("T", " ") : "–";
  const srcs = [...new Set([...(CX?.sources || []), ...Object.values(META?.sources || {})])];
  $("#foot").innerHTML = `<b>출처</b><ul>${srcs.map(s => `<li>${esc(s)}</li>`).join("")}</ul>
    데이터 기준: ${esc(up)} (매일 아침 자동 갱신). 계약일 기준 실거래가이며, 신고 기한(계약 후 30일) 때문에 최근 한두 달은 건수가 계속 늘어납니다. 해제된 거래는 통계에서 뺐습니다.<br>
    추정 시세는 같은 단지·면적의 최근 6개월 거래(직거래 제외) 중간값으로, KB시세·감정가와 다를 수 있습니다. 최근 3개월 시세는 같은 방식으로 3개월만 본 값이라 더 빨리 움직이지만, 거래가 적으면 크게 흔들립니다. 구 집값 흐름은 한국부동산원 주간 아파트 매매가격지수입니다.<br>
    역까지 도보 시간은 단지 중심~역 중심 직선거리 × 1.3(실제 길 우회) ÷ 분당 75m로 계산한 추정치라, 출구 위치·길에 따라 몇 분 차이가 날 수 있습니다.
    <div class="disc">개인 참고용 페이지입니다. 투자·매수 판단의 근거로 쓰지 마세요. 예산·즐겨찾기 등 입력값은 이 기기 브라우저에만 저장됩니다.</div>`;
  $("#upd").textContent = META?.updated_at ? "기준 " + META.updated_at.slice(5, 10).replace("-", ".") + " " + META.updated_at.slice(11, 16) : "";
}

// ── 시작 ──
(async function init() {
  setupFind(); setupBackup();
  if (!location.hash) history.replaceState(null, "", "#find");
  route();
  try {
    const [cx, gs, meta, pol] = await Promise.all([getJSON("complexes.json"), getJSON("gu_stats.json"), getJSON("meta_deals.json").catch(() => null), getJSON("policy.json").catch(() => null)]);
    CX = cx; GS = gs; META = meta; POL = pol; prepare(cx);
    // 처음 방문이고 계산기 결과가 있으면 가격 기본값 = 내 예산 범위
    if (!S.get("filters", null)) { const r = calcResult(); if (r && r.max) { F.pmax = String(+(r.max / 10000).toFixed(1)); F.pmin = String(Math.max(0, +(r.max / 10000 - 3).toFixed(1))); setupFind.sync(); } }
    renderFooter();
    VIEW = ""; route();
  } catch (e) {
    $("#list").innerHTML = `<div class="msg">데이터를 불러오지 못했습니다. 잠시 후 새로고침해 주세요.</div>`;
  }
})();
