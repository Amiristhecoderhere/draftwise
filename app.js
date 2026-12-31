{
const API = "https://api.opendota.com/api";
const CDN = "https://cdn.cloudflare.steamstatic.com";
const STEAM64_BASE = 76561197960265728n;
const MIN_GAMES = 150; // hide hero-role combos with fewer games in the chosen bracket
// Meta score = win rate adjusted for sample size + a popularity bonus.
// The win rate is pulled toward 50% as if every hero had SCORE_K extra games at 50%, so small samples count for less;
// then +SCORE_POP points for each doubling of games compared with the role's typical (median) hero.
const SCORE_K = 1500, SCORE_POP = 1.0;
const SORTS = { score: "Meta score", wr: "Win rate", pr: "Pick rate" };
const ICON = {
  1: '<path d="M14.5 3.5 20.5 3.5 20.5 9.5 9 21 3 15z"/><path d="m6 12 6 6"/>',
  2: '<path d="M12 3 21 12 12 21 3 12z"/><circle cx="12" cy="12" r="2.5"/>',
  3: '<path d="M12 3 20 6v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
  4: '<path d="M13 3 5 13h6l-1 8 8-10h-6z"/>',
  5: '<path d="M12 21s-8-4.5-8-11a5 5 0 0 1 8-4 5 5 0 0 1 8 4c0 6.5-8 11-8 11z"/>',
};
const POS = [
  { n: 1, name: "Carry", sub: "Safe lane core" },
  { n: 2, name: "Mid", sub: "Mid lane core" },
  { n: 3, name: "Offlane", sub: "Off lane core" },
  { n: 4, name: "Soft support", sub: "Roaming support" },
  { n: 5, name: "Hard support", sub: "Safe lane support" },
];
const RANKS = ["Herald", "Guardian", "Crusader", "Archon", "Legend", "Ancient", "Divine", "Immortal"];
const posIcon = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[n]}</svg>`;
const chev = '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';

const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = (x, d = 1) => (x * 100).toFixed(d) + "%";
const fmtN = (n) => n >= 10000 ? Math.round(n / 1000) + "k" : n >= 1000 ? (n / 1000).toFixed(1) + "k" : String(n);
const img = (path) => (path ? CDN + String(path).replace(/\?$/, "") : "");
const slugOf = (name) => name.toLowerCase().replace(/'/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const heroUrl = (h, p) => `#hero-${h.slug}${p ? "-pos" + p : ""}`;
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem("dw2_" + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem("dw2_" + k, JSON.stringify(v)); } catch {} },
};

let META = null, byId = {}, bySlug = {}, posTotals = {}, BR = [];
const state = { pos: store.get("pos", 1), br: store.get("br", 2), q: "", sort: store.get("sort", "score"), minPick: store.get("minPick", 1) };
if (!SORTS[state.sort]) state.sort = "score";

/* ---------- data helpers ---------- */
function ps(h, p, b = state.br) {
  const s = h.p[p];
  if (!s) return null;
  const [m, w] = b === 4 ? s.all : s.br[b];
  const tot = posTotals[p]?.[b] || 1;
  return { m, w, wr: m ? w / m : 0, pr: m / (tot / 2) };
}
const mainPos = (h) => h.pos.slice().sort((a, b) => h.p[b].all[0] - h.p[a].all[0])[0];
function metaList(p, b = state.br) {
  const list = META.heroes.filter((h) => h.p[p]).map((h) => ({ h, ...ps(h, p, b) })).filter((x) => x.m >= MIN_GAMES);
  const ms = list.map((x) => x.m).sort((a, c) => a - c);
  const med = ms[Math.floor(ms.length / 2)] || 1;
  return list.map((x) => ({
    ...x,
    score: ((x.w + SCORE_K / 2) / (x.m + SCORE_K) - 0.5) * 100 + SCORE_POP * Math.log2(x.m / med),
    niche: x.pr * 100 < state.minPick,
  })).sort((a, c) => c.score - a.score);
}
const brLabel = (b) => (b === 4 ? "all ranks" : BR[b]);
function spark(trend) {
  const pts = (trend || []).filter(([pk]) => pk > 0).map(([pk, w]) => w / pk);
  if (pts.length < 2) return "";
  const lo = Math.min(...pts) - 0.004, hi = Math.max(...pts) + 0.004, W = 92, H = 32;
  const xy = pts.map((v, i) => [(i / (pts.length - 1)) * (W - 4) + 2, H - 3 - ((v - lo) / (hi - lo)) * (H - 6)]);
  const d = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");
  const col = pts.at(-1) >= pts[0] ? "var(--win)" : "var(--loss)";
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" role="img" aria-label="7-day win rate trend"><path class="area" d="${d}L${W - 2} ${H}L2 ${H}Z" fill="${col}"/><path d="${d}" stroke="${col}"/></svg>`;
}
function animateBars(root) {
  requestAnimationFrame(() => requestAnimationFrame(() => root.querySelectorAll(".bar i[data-w]").forEach((i) => (i.style.width = i.dataset.w + "%"))));
}
function countUp(root) {
  root.querySelectorAll("[data-count]").forEach((el) => {
    const end = Number(el.dataset.count), dec = Number(el.dataset.dec || 0), suf = el.dataset.suf || "";
    if (reduced) { el.textContent = (dec ? end.toFixed(dec) : fmtN(end)) + suf; return; }
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / 700), v = end * (1 - (1 - k) ** 3);
      el.textContent = (dec ? v.toFixed(dec) : fmtN(Math.round(v))) + suf;
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}
const itemTip = (it, extra = "") => esc(`${it.name}|${it.cost ? it.cost + " gold" : ""}|${extra}`);
function itemIcon(id, { qty, pctV, min } = {}) {
  const it = META.items[id];
  if (!it) return "";
  const extra = [pctV != null ? `bought in ${pctV}% of games` : "", min != null ? `average ${min} min` : ""].filter(Boolean).join(" · ");
  return `<span class="it" data-item="${esc(id)}" data-tip="${itemTip(it, extra)}">${min != null ? `<span class="min">${min}'</span>` : ""}<img src="${esc(img(it.img))}" alt="${esc(it.name)}" loading="lazy">${qty > 1 ? `<span class="qty">×${qty}</span>` : ""}${pctV != null ? `<span class="pct">${pctV}%</span>` : ""}</span>`;
}

/* ---------- meta view ---------- */
function renderPosTabs(el, sel, attr) {
  el.innerHTML = POS.map((p) => `<button class="pos" role="tab" ${attr}="${p.n}" aria-selected="${p.n === sel}">${posIcon(p.n)}<span><b>${esc(p.name)}</b><small>${esc(p.sub)}</small></span></button>`).join("");
}
function renderBr() {
  $("#brSeg").innerHTML = [...BR, "All ranks"].map((l, i) => `<button type="button" role="radio" data-br="${i}" aria-checked="${i === state.br}">${esc(l)}</button>`).join("");
}
function renderMeta() {
  if (!META) return;
  renderPosTabs($("#posTabs"), state.pos, "data-pos");
  renderBr();
  const list = metaList(state.pos).sort((a, c) => c[state.sort] - a[state.sort]);
  const q = state.q.trim().toLowerCase();
  const sc = list.map((x) => x.score), lo = Math.min(...sc), hi = Math.max(...sc);
  for (const x of list) x.meta = Math.round(((x.score - lo) / (hi - lo || 1)) * 100); // 0–100 within this role and rank
  const ranked = list.filter((x) => !x.niche).map((x, i) => ({ ...x, rank: i + 1 }));
  const niche = list.filter((x) => x.niche && x.wr >= 0.5).sort((a, c) => c.wr - a.wr).map((x) => ({ ...x, rank: "·" }));
  const match = (x) => x.h.name.toLowerCase().includes(q);
  const shown = q ? ranked.filter(match) : ranked;
  const top = q ? [] : shown.slice(0, 3);
  const rest = q ? shown : shown.slice(3);
  const nicheShown = q ? niche.filter(match) : niche;
  $("#podium").innerHTML = top.map((x, i) => `<a class="card3" href="${heroUrl(x.h, state.pos)}" style="--i:${i}">
      <img src="${esc(img(x.h.img))}" alt=""><span class="rank">${x.rank}</span>
      <div class="body"><h3>${esc(x.h.name)}</h3><div class="meta"><span>Score ${x.meta} · ${fmtN(x.m)} games · ${pct(x.pr)} picked</span><span class="wr">${pct(x.wr)}</span></div></div></a>`).join("");
  const row = (x, i) => {
    return `<li><a class="row${x.niche ? " niche" : ""}" href="${heroUrl(x.h, state.pos)}" style="--i:${i}">
      <span class="rk">${x.rank}</span>
      <img class="portrait" src="${esc(img(x.h.img))}" alt="" loading="lazy">
      <span class="hname"><b>${esc(x.h.name)}</b><small><span class="attr ${esc(x.h.attr)}"></span>${esc(x.h.roles.slice(0, 2).join(" · "))}</small></span>
      <span class="barwrap"><span>Meta score <b>${x.meta}</b></span><span class="bar ${x.meta < 35 ? "lo" : ""}"><i data-w="${x.meta}"></i></span></span>
      ${spark(x.h.trend)}
      <span class="num"><b class="${x.wr >= 0.5 ? "up" : "down"}">${pct(x.wr)}</b><small>${fmtN(x.m)} games · picked ${pct(x.pr)}</small></span>
      ${chev}</a></li>`;
  };
  const nicheHtml = nicheShown.length ? `<li class="nichehead"><h3>Rarely picked, but winning</h3><p>Picked in under ${state.minPick}% of ${esc(POS[state.pos - 1].name.toLowerCase())} games. These win rates mostly come from the few players who specialise in the hero, so they're not ranked with the meta picks above. Change the minimum pick rate above to include them.</p></li>${nicheShown.map((x, i) => row(x, rest.length + i)).join("")}` : "";
  $("#heroList").innerHTML = rest.length || nicheHtml ? rest.map(row).join("") + nicheHtml
    : (top.length ? "" : `<li class="empty">No ${esc(POS[state.pos - 1].name.toLowerCase())} heroes match "${esc(state.q)}".</li>`);
  $("#metaNote").textContent = `Heroes played as ${POS[state.pos - 1].name.toLowerCase()} at ${brLabel(state.br)} in the last week, ranked by ${SORTS[state.sort].toLowerCase()}. Meta score mixes win rate (adjusted so small samples count for less) with how often the hero is picked, scaled 0–100 within this role and rank. ${state.minPick > 0 ? `Heroes picked in under ${state.minPick}% of games are listed separately at the bottom; ` : ""}heroes with fewer than ${MIN_GAMES} games are hidden. The sparkline is the hero's 7-day win rate across all roles.`;
  animateBars($("#heroList"));
}

/* ---------- hero page ---------- */
function renderHero(slug, p) {
  const h = bySlug[slug];
  const el = $("#view-hero");
  if (!h) { el.innerHTML = `<div class="wrap prose"><h1>Hero not found</h1><p><a href="#meta">Back to the meta</a></p></div>`; return; }
  if (!h.pos.includes(p)) p = mainPos(h);
  const s = h.p[p], st = ps(h, p);
  const share = s.all[0] / (h.games || 1);
  const [pp, pw, pb] = h.pro;
  document.title = `${h.name} ${POS[p - 1].name} build · Draftwise`;

  const phases = [["Early game", 0, 12], ["Core", 12, 30], ["Late game", 30, 999]].map(([title, a, b]) => {
    const list = s.items.filter(([, , t]) => t >= a && t < b).sort((x, y) => y[1] - x[1]).slice(0, 6).sort((x, y) => x[2] - y[2]);
    return `<div class="phase"><h3>${title}<span>${b < 999 ? `${a}–${b} min` : `${a}+ min`}</span></h3><div class="icons">${list.map(([id, pc, t]) => itemIcon(id, { pctV: pc, min: t })).join("") || '<span class="note">No common items</span>'}</div></div>`;
  }).join("");

  const ab = (id) => META.abilities[id] || { name: "Unknown", img: null };
  const abTip = (a) => `data-abil="${esc(a)}" data-tip="${esc(ab(a).name)}||"`;
  const abChip = (a) => `<span class="abchip" ${abTip(a)}>${ab(a).img ? `<img src="${esc(img(ab(a).img))}" alt="">` : ""} ${esc(ab(a).name)}</span>`;
  let skills;
  if (s.skills) {
    const ult = s.skills[5];
    const rows = [...s.prio.filter((a) => a !== ult), ult].filter(Boolean);
    const head = `<span></span>${Array.from({ length: 18 }, (_, i) => `<span class="lv">${i + 1}</span>`).join("")}`;
    const body = rows.map((a) => `<span class="ab" ${abTip(a)}>${ab(a).img ? `<img src="${esc(img(ab(a).img))}" alt="">` : ""}${esc(ab(a).name)}</span>${s.skills.map((x, i) => `<span class="c${x === a ? " on" : ""}" style="--i:${i}">${x === a ? i + 1 : ""}</span>`).join("")}`).join("")
      + `<span class="ab">Talent</span>${s.skills.map((x) => `<span class="c${x === -1 ? " tal" : ""}" ${x === -1 ? 'title="Talent"' : ""}></span>`).join("")}`;
    skills = `<div class="skills"><div class="sgrid">${head}${body}</div></div>
      <p class="prio">Max order: ${s.prio.filter((a) => a !== ult).map(abChip).join(" <span>›</span> ")}</p>`;
  } else {
    skills = `<p class="note">This hero doesn't follow a standard skill order. Most players level abilities in this priority:</p><p class="prio">${s.prio.map(abChip).join(" <span>›</span> ")}</p>`;
  }
  const talents = s.talents.map((t, i) => t ? { t, lv: [10, 15, 20, 25][i] } : null).filter(Boolean).reverse().map(({ t: [a, b, pa], lv }) =>
    { const known = pa > 0 && pa < 100; // 0 or 100 means one talent is missing from the data
      return `<div class="trow"><div class="tal${known && pa >= 50 ? " chosen" : ""}">${esc(ab(a).name)}${known ? `<small>${pa}%</small>` : ""}</div><span class="lvl">${lv}</span><div class="tal r${known && pa < 50 ? " chosen" : ""}">${esc(ab(b).name)}${known ? `<small>${100 - pa}%</small>` : ""}</div></div>`; }).join("");

  el.innerHTML = `
    <div class="banner"><div class="bg" style="background-image:url('${esc(img(h.img))}')"></div>
      <div class="wrap">
        <img class="art" src="${esc(img(h.img))}" alt="">
        <div>
          <a class="back" href="#meta">← Back to meta</a>
          <h1>${esc(h.name)}</h1>
          <div class="chips"><span class="chip"><span class="attr ${esc(h.attr)}"></span>${esc({ str: "Strength", agi: "Agility", int: "Intelligence", all: "Universal" }[h.attr] || h.attr)}</span><span class="chip">${esc(h.attack)}</span>${h.roles.map((r) => `<span class="chip">${esc(r)}</span>`).join("")}</div>
          <div class="roletabs" role="tablist" aria-label="Role">${h.pos.map((q) => { const x = ps(h, q); return `<a class="roletab" role="tab" href="${heroUrl(h, q)}" aria-selected="${q === p}"><b>${esc(POS[q - 1].name)}</b><small>${pct(h.p[q].all[0] / (h.games || 1), 0)} of games · ${x && x.m ? pct(x.wr) : "–"} win</small></a>`; }).join("")}</div>
        </div>
      </div>
    </div>
    <div class="wrap">
      <div class="tiles">
        <div class="tile"><b class="${st.wr >= 0.5 ? "up" : "down"}" data-count="${(st.wr * 100).toFixed(2)}" data-dec="1" data-suf="%">0%</b><span>win rate as ${esc(POS[p - 1].name.toLowerCase())}, ${esc(brLabel(state.br))}</span></div>
        <div class="tile"><b data-count="${st.m}">0</b><span>games this week in this role</span></div>
        <div class="tile"><b data-count="${(share * 100).toFixed(1)}" data-dec="0" data-suf="%">0%</b><span>of ${esc(h.name)}'s games are in this role</span></div>
        <div class="tile"><b>${pp >= 10 ? pct(pw / pp, 0) : "–"}</b><span>${pp >= 10 ? `pro win rate · ${pp} picks, ${pb} bans` : `pro games: ${pp} picks, ${pb} bans`}</span></div>
      </div>
      <section class="panel play" id="heroPlay"><h2>How to play ${esc(h.name)} as ${esc(POS[p - 1].name.toLowerCase())}</h2><div class="skeleton"></div></section>
      <section class="panel versus" id="heroVs"><h2>Playing against…</h2><div class="skeleton"></div></section>
      <div class="hgrid">
        <div>
          <section class="panel"><h2>Item build</h2><p class="note">Finished items most bought as ${esc(POS[p - 1].name.toLowerCase())}, with the average minute they're completed. Hover or tap an item or spell to see what it does. <a href="${itemsUrl(h, p)}">Which items win most →</a></p><div class="timeline">${phases}</div></section>
          <section class="panel"><h2>Starting items</h2><p class="note">Bought by at least 30% of players in this role.</p><div class="icons">${s.start.map(([id, q, pc]) => itemIcon(id, { qty: q, pctV: pc })).join("") || '<span class="note">No data</span>'}</div></section>
          <section class="panel"><h2>Skill build</h2><p class="note">The usual order for ${esc(POS[p - 1].name.toLowerCase())}, levels 1–18.</p>${skills}</section>
        </div>
        <div>
          <section class="panel"><h2>Talents</h2><p class="note">Share of ${esc(POS[p - 1].name.toLowerCase())} players taking each side.</p><div class="talents">${talents || '<span class="note">No data</span>'}</div></section>
          <section class="panel" id="heroMU"><h2>Matchups</h2><p class="loading">Loading matchups…</p></section>
          <section class="panel" id="heroCounter"></section>
        </div>
      </div>
      <section class="panel exm" id="heroMatches"><h2>Example matches</h2><div class="skeleton"></div></section>
    </div>`;
  countUp(el);
  Promise.all([loadMU(), loadCounters()]).then(() => renderHeroExtras(h, p));
  Promise.all([loadMU(), loadLanes(), loadItems()]).then(() => renderPlay(h, p));
  vsState.enemy = null; vsState.q = "";
  Promise.all([loadMU(), loadLanes(), loadLaneVs(), loadCounters(), loadTips()]).then(() => renderVs(h, p));
  exSide = 0;
  loadMatches().then(() => renderMatches(h, p));
}

/* ---------- example matches ---------- */
let MATCHES = null, mLoading = null, exSide = 0;
function loadMatches() {
  mLoading ||= fetch("data/matches.json").then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).then((d) => { MATCHES = d; }).catch(() => { mLoading = null; });
  return mLoading;
}
const dur = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
function ago(t) {
  const h = Math.max(1, Math.round((Date.now() / 1000 - t) / 3600));
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}
const tierName = (r) => (r ? `${RANKS[Math.min(8, Math.floor(r / 10)) - 1] || ""} ${r % 10 || ""}`.trim() : "Ranked");
function renderMatches(h, p) {
  if (!location.hash.startsWith(`#hero-${h.slug}`)) return; // the user moved on before the data arrived
  const el = $("#heroMatches");
  if (!el) return;
  const ex = MATCHES?.heroes?.[h.id]?.[p];
  if (!ex || (!ex[0].length && !ex[1].length)) {
    el.innerHTML = `<h2>Example matches</h2><p class="note">No recent high-rank games with ${esc(h.name)} as ${esc(POS[p - 1].name.toLowerCase())} in today's sample. Check another role.</p>`;
    return;
  }
  if (!ex[exSide].length) exSide = 1 - exSide;
  const card = (id) => {
    const m = MATCHES.matches[id];
    const me = m.p.find((x) => x[0] === h.id);
    const won = me[1] === m.rw;
    const mine = m.p.filter((x) => x[1] === me[1] && x !== me).sort((a, b) => a[2] - b[2]);
    const foes = m.p.filter((x) => x[1] !== me[1]).sort((a, b) => a[2] - b[2]);
    const face = (x) => byId[x[0]] ? `<img src="${esc(img(byId[x[0]].img))}" alt="${esc(byId[x[0]].name)}" title="${esc(byId[x[0]].name)}" loading="lazy">` : "";
    const items = (x) => x[8].map((it) => it ? itemIcon(it) : `<span class="it empty-slot"></span>`).join("") + (x[9] && META.items[x[9]] ? `<span class="nt">${itemIcon(x[9])}</span>` : "");
    const board = (team, label, isWin) => `<div class="team"><h4 class="${isWin ? "up" : "down"}">${label}${isWin ? " · won" : " · lost"}</h4>${team.map((x) => `<div class="sbrow${x === me ? " me" : ""}">${face(x)}<span class="sbname">${esc(byId[x[0]]?.name || "")}<small>${x[2] ? POS[x[2] - 1].name : ""}</small></span><span class="kda">${x[3]}/${x[4]}/${x[5]}</span><span class="nw">${fmtN(x[6])}</span><span class="sbitems">${items(x)}</span></div>`).join("")}</div>`;
    const radiant = m.p.filter((x) => x[1] === 1).sort((a, b) => a[2] - b[2]), dire = m.p.filter((x) => x[1] === 0).sort((a, b) => a[2] - b[2]);
    return `<details class="match ${won ? "won" : "lost"}"><summary>
        <span class="res">${won ? "Won" : "Lost"}<small>${dur(m.d)}</small></span>
        <span class="kda big">${me[3]}/${me[4]}/${me[5]}<small>K/D/A · ${fmtN(me[6])} net worth</small></span>
        <span class="mitems">${items(me)}</span>
        <span class="lineup"><span class="faces">${face(me)}${mine.map(face).join("")}</span><span class="vsx">vs</span><span class="faces">${foes.map(face).join("")}</span></span>
        <span class="when">${esc(tierName(m.r))}<small>${ago(m.t)}</small></span>
      </summary>
      <div class="sb">${board(radiant, "Radiant", m.rw === 1)}${board(dire, "Dire", m.rw === 0)}
        <p class="links">Full match: <a href="https://stratz.com/matches/${id}" target="_blank" rel="noopener">STRATZ</a> · <a href="https://www.opendota.com/matches/${id}" target="_blank" rel="noopener">OpenDota</a> · <a href="https://www.dotabuff.com/matches/${id}" target="_blank" rel="noopener">Dotabuff</a></p></div>
    </details>`;
  };
  el.innerHTML = `<div class="exhead"><div><h2>Example matches</h2><p class="note">Recent high-rank games with ${esc(h.name)} as ${esc(POS[p - 1].name.toLowerCase())}. Click a game for the full scoreboard.</p></div>
    <div class="seg" role="radiogroup" aria-label="Show"><button type="button" role="radio" data-ex="0" aria-checked="${exSide === 0}">Wins (${ex[0].length})</button><button type="button" role="radio" data-ex="1" aria-checked="${exSide === 1}">Losses (${ex[1].length})</button></div></div>
    <div class="mlistx">${ex[exSide].map(card).join("") || `<p class="note">No ${exSide ? "losses" : "wins"} in today's sample.</p>`}</div>`;
  el.querySelector(".seg").onclick = (e) => { const t = e.target.closest("[data-ex]"); if (t) { exSide = Number(t.dataset.ex); renderMatches(h, p); } };
}
function renderHeroExtras(h, p) {
  const mu = $("#heroMU"), ct = $("#heroCounter");
  if (!mu || !MU || !location.hash.startsWith(`#hero-${h.slug}`)) return;
  const rows = META.heroes.filter((o) => o.id !== h.id).map((o) => ({ o, v: edge(h.id, o.id) }));
  rows.sort((a, b) => b.v - a.v);
  const li = ({ o, v }) => `<li><a href="${heroUrl(o)}" data-vs="${o.id}" title="How to play against ${esc(o.name)}"><img src="${esc(img(o.img))}" alt="" loading="lazy"><span><b>${esc(o.name)}</b></span><span class="v ${v >= 0 ? "up" : "down"}">${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(1)}</span></a></li>`;
  mu.innerHTML = `<h2>Matchups</h2><p class="note">Win rate edge in percentage points, from ${MU.matches.toLocaleString()} ranked games.</p>
    <div class="cols2"><div><h3 class="up">Good against</h3><ul class="mlist">${rows.slice(0, 5).map(li).join("")}</ul></div>
    <div><h3 class="down">Struggles against</h3><ul class="mlist">${rows.slice(-5).reverse().map(li).join("")}</ul></div></div>
    <div class="cta"><button class="btn ghost" type="button" data-counter="${h.id}">Counter ${esc(h.name)} in the draft helper</button></div>`;
  const threats = (COUNTERS || []).filter((t) => t.heroes.includes(h.name));
  ct.hidden = !threats.length;
  ct.innerHTML = threats.length ? `<h2>Playing against ${esc(h.name)}?</h2><p class="note">Standard counter items, for cores and supports.</p><ul class="threats">${threats.map((t) => {
    const names = [...new Set([...t.core, ...t.sup])].slice(0, 4);
    const ids = names.map((n) => Object.keys(META.items).find((k) => META.items[k].name === n)).filter(Boolean);
    return `<li class="threat"><div class="icons">${ids.map((id) => itemIcon(id)).join("")}</div><div><b>${esc(t.label)}</b><small>${esc(t.why)}</small></div></li>`;
  }).join("")}</ul>` : "";
}

/* ---------- matchups + counters ---------- */
let MU = null, muIx = {}, muBase = [], muLoading = null, COUNTERS = null, ctLoading = null;
function loadMU() {
  if (muLoading) return muLoading;
  muLoading = fetch("data/matchups.json").then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).then((d) => {
    MU = d;
    d.ids.forEach((id, i) => (muIx[id] = i));
    muBase = d.g.map((row, i) => { const g = row.reduce((a, b) => a + b, 0); return g ? d.w[i].reduce((a, b) => a + b, 0) / g : 0.5; });
    $("#muStamp").textContent = `Matchups from ${d.matches.toLocaleString()} ranked games · updated ${new Date(d.generated).toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
  }).catch(() => { muLoading = null; $("#muStamp").textContent = "Couldn't load matchup data. Refresh to try again."; });
  return muLoading;
}
function loadCounters() {
  ctLoading ||= fetch("data/counters.json").then((r) => r.json()).then((d) => { COUNTERS = d.threats; }).catch(() => { ctLoading = null; });
  return ctLoading;
}
function edge(a, b) {
  const i = muIx[a], j = muIx[b];
  if (i === undefined || j === undefined) return 0;
  const g = MU.g[i][j];
  if (!g) return 0;
  return (MU.w[i][j] / g - (muBase[i] - muBase[j] + 0.5)) * (g / (g + 300));
}

/* ---------- draft helper ---------- */
const draft = { pos: state.pos, enemy: [], ally: [], side: "enemy", q: "" };
function renderSlots() {
  const slot = (id, side) => {
    const h = id && byId[id];
    return h ? `<button class="slot filled" data-remove="${side}:${h.id}" aria-label="Remove ${esc(h.name)}"><img src="${esc(img(h.img))}" alt=""><span>${esc(h.name)}</span></button>` : `<div class="slot" aria-hidden="true"></div>`;
  };
  $("#enemySlots").innerHTML = [0, 1, 2, 3, 4].map((i) => slot(draft.enemy[i], "enemy")).join("");
  $("#allySlots").innerHTML = [0, 1, 2, 3].map((i) => slot(draft.ally[i], "ally")).join("") + `<div class="slot me" title="You"></div>`;
}
function renderPicker() {
  const q = draft.q.trim().toLowerCase();
  const taken = new Set([...draft.enemy, ...draft.ally]);
  const list = META.heroes.filter((h) => !q || h.name.toLowerCase().includes(q) || (h.name.match(/\b\w/g) || []).join("").toLowerCase() === q);
  $("#pickGrid").innerHTML = list.length ? list.map((h) => `<button class="pick${taken.has(h.id) ? " taken" : ""}" data-pick="${h.id}"${taken.has(h.id) ? ' aria-disabled="true"' : ""}><img src="${esc(img(h.img))}" alt="" loading="lazy">${esc(h.name)}</button>`).join("")
    : `<p class="empty" style="grid-column:1/-1">No hero called "${esc(draft.q)}".</p>`;
}
function renderDraft() {
  if (!META) return;
  renderPosTabs($("#draftPos"), draft.pos, "data-dpos");
  renderSlots();
  renderPicker();
  const out = $("#draftOut");
  if (!MU) { out.innerHTML = `<div class="skeleton"></div>`; return; }
  const p = POS[draft.pos - 1];
  const taken = new Set([...draft.enemy, ...draft.ally]);
  const cands = metaList(draft.pos).filter((x) => !taken.has(x.h.id)).map((x) => {
    const edges = draft.enemy.map((e) => ({ e, v: edge(x.h.id, e) }));
    const total = edges.reduce((s, y) => s + y.v, 0);
    return { ...x, edges, total, score: x.wr + total };
  }).sort((a, c) => c.score - a.score);
  const row = (x) => {
    const chips = x.edges.slice().sort((a, c) => Math.abs(c.v) - Math.abs(a.v)).map(({ e, v }) => `<span class="edge ${v >= 0.005 ? "good" : v <= -0.005 ? "bad" : ""}">${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(1)} vs ${esc(byId[e].name)}</span>`).join("");
    return `<li><a href="${heroUrl(x.h, draft.pos)}"><img src="${esc(img(x.h.img))}" alt="" loading="lazy"><span><b>${esc(x.h.name)}</b>${chips ? `<span class="edges">${chips}</span>` : `<small>${esc(x.h.roles.slice(0, 3).join(" · "))}</small>`}</span><span class="v ${x.score >= 0.5 ? "up" : "down"}">${pct(x.score)}</span></a></li>`;
  };
  const worst = draft.enemy.length ? cands.slice().sort((a, c) => a.total - c.total).slice(0, 3) : [];
  out.innerHTML = `<h2>Best ${esc(p.name.toLowerCase())} picks</h2>
    <p class="note">${draft.enemy.length ? `Against ${draft.enemy.map((e) => esc(byId[e].name)).join(", ")} at ${esc(brLabel(state.br))}. Score = role win rate + matchup edge against each enemy. Use it to compare heroes, not as an exact prediction.` : `Add enemy heroes to see counter-picks. Until then, these are the strongest ${esc(p.name.toLowerCase())} heroes at ${esc(brLabel(state.br))}.`}</p>
    <ul class="mlist">${cands.slice(0, 8).map(row).join("") || `<li class="empty">No heroes left for this role.</li>`}</ul>
    ${worst.length ? `<h3>Avoid</h3><ul class="mlist">${worst.map(row).join("")}</ul>` : ""}
    ${counterItems()}`;
}
function counterItems() {
  if (!COUNTERS || !draft.enemy.length) return "";
  const role = draft.pos <= 2 ? "core" : draft.pos === 3 ? "off" : "sup";
  const idByName = {};
  for (const [id, it] of Object.entries(META.items)) idByName[it.name] = id;
  const hits = COUNTERS.map((t) => ({ t, foes: draft.enemy.map((e) => byId[e]).filter((h) => t.heroes.includes(h.name)) }))
    .filter((x) => x.foes.length && x.t[role].length).sort((a, b) => b.foes.length - a.foes.length).slice(0, 5);
  if (!hits.length) return `<h3>Items for this matchup</h3><p class="note">Nothing in their lineup needs a special item yet. Stick to the standard build.</p>`;
  return `<h3>Items for this matchup</h3><ul class="threats">${hits.map(({ t, foes }) => `<li class="threat"><div class="icons">${t[role].slice(0, 3).map((n) => idByName[n] ? itemIcon(idByName[n]) : "").join("")}</div><div><b>${esc(t.label)}</b>: ${foes.map((h) => esc(h.name)).join(", ")}<small>${esc(t[role + "Why"] || t.why)}</small></div></li>`).join("")}</ul>`;
}
function addPick(id) {
  const list = draft[draft.side], max = draft.side === "enemy" ? 5 : 4;
  if (draft.enemy.includes(id) || draft.ally.includes(id) || list.length >= max) return;
  list.push(id);
  if (draft.side === "enemy" && draft.enemy.length === 5 && draft.ally.length < 4) setSide("ally");
  draft.q = ""; $("#pickSearch").value = "";
  renderDraft();
}
function setSide(side) {
  draft.side = side;
  document.querySelectorAll("#sideSeg button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.side === side)));
}

/* ---------- hero pool ---------- */
function parseId(raw) {
  const digits = (String(raw).match(/\d{5,20}/) || [])[0];
  if (!digits) return null;
  let n = BigInt(digits);
  if (n > STEAM64_BASE) n -= STEAM64_BASE;
  return n > 0n && n < 4294967296n ? n.toString() : null;
}
async function api(path) {
  const r = await fetch(API + path);
  if (r.status === 429) throw new Error("OpenDota is busy (rate limit). Wait a minute and try again.");
  if (!r.ok) throw new Error(`OpenDota returned an error (${r.status}). Try again shortly.`);
  return r.json();
}
const adj = (win, games) => (win + 5) / (games + 10);
function similarity(a, b) {
  const ra = new Set(a.roles), rb = new Set(b.roles);
  const inter = [...ra].filter((r) => rb.has(r));
  return { score: inter.length / (new Set([...ra, ...rb]).size || 1) + (a.attr === b.attr ? 0.3 : 0) + (a.attack === b.attack ? 0.2 : 0), shared: inter };
}
function guessPos(h, lane) {
  const sup = h.pos.includes(4) || h.pos.includes(5), core = h.pos.some((p) => p <= 3);
  if (lane === 2) return 2;
  if (lane === 1) return core && (!sup || h.pos.includes(1)) ? 1 : 5;
  if (lane === 3) return core && (!sup || h.pos.includes(3)) ? 3 : 4;
  return mainPos(h);
}
async function analyse(e) {
  e.preventDefault();
  const id = parseId($("#pid").value), out = $("#poolOut");
  if (!id) { out.innerHTML = `<div class="err">That doesn't look like a Friend ID. It's a number, usually 8 to 10 digits, shown on your Dota 2 profile.</div>`; return; }
  if (!META) { out.innerHTML = `<div class="err">Meta data is still loading. Try again in a moment.</div>`; return; }
  const days = $("#window").value, ranked = $("#rankedOnly").checked;
  store.set("pid", $("#pid").value.trim());
  const filt = `?date=${days}${ranked ? "&lobby_type=7" : ""}`;
  const btn = $("#poolForm .btn");
  btn.disabled = true;
  out.innerHTML = `<div class="skeleton"></div><br><div class="skeleton"></div>`;
  try {
    const [player, heroes, matches] = await Promise.all([api(`/players/${id}`), api(`/players/${id}/heroes${filt}`), api(`/players/${id}/matches${filt}&project=hero_id&project=lane_role`)]);
    renderPool(player, heroes, matches, days, ranked);
  } catch (err) { out.innerHTML = `<div class="err">${esc(err.message)}</div>`; }
  finally { btn.disabled = false; }
}
function renderPool(player, heroes, matches, days, ranked) {
  const out = $("#poolOut"), prof = player?.profile;
  if (!prof) { out.innerHTML = `<div class="err">No player found with that ID. Check the number on your Dota 2 profile.</div>`; return; }
  const played = heroes.filter((x) => x.games > 0 && byId[x.hero_id]);
  const total = played.reduce((s, x) => s + x.games, 0);
  if (!total) { out.innerHTML = `<div class="err"><b>${esc(prof.personaname)}</b> has no public ${ranked ? "ranked " : ""}matches in this period. Turn on "Expose Public Match Data" in Dota 2 (Settings → Options → Social), play a game, then try again. You can also untick "Ranked only" or pick a longer period.</div>`; return; }
  const tier = player.rank_tier ? Math.min(8, Math.floor(player.rank_tier / 10)) : 0;
  const b = tier ? Math.floor((tier - 1) / 2) : state.br === 4 ? 2 : state.br;
  const rankLabel = tier ? `${RANKS[tier - 1]} ${player.rank_tier % 10 || ""}`.trim() : `Unranked (using ${BR[b]} data)`;
  const posCount = [0, 0, 0, 0, 0];
  for (const m of matches) { const h = byId[m.hero_id]; if (h) posCount[guessPos(h, m.lane_role) - 1]++; }
  const posTotal = posCount.reduce((a, c) => a + c, 0) || 1;
  const mains = posCount.map((c, i) => ({ n: i + 1, share: c / posTotal })).sort((a, c) => c.share - a.share).filter((p, i) => i === 0 || p.share >= 0.2).slice(0, 2);
  const rows = played.map((x) => { const h = byId[x.hero_id], mp = mainPos(h); return { h, mp, games: x.games, win: x.win, wr: x.win / x.games, a: adj(x.win, x.games), meta: ps(h, mp, b) }; });
  const best = rows.filter((r) => r.games >= 5 && r.a >= 0.5).sort((a, c) => c.a - a.a).slice(0, 6);
  const weak = rows.filter((r) => r.games >= 8 && r.wr < 0.46).sort((a, c) => a.a - c.a).slice(0, 5);
  const anchors = (best.length ? best : rows.slice().sort((a, c) => c.games - a.games)).slice(0, 5);
  const playedMap = new Map(rows.map((r) => [r.h.id, r.games]));
  const suggestions = mains.map((p) => ({ p, picks: metaList(p.n, b).filter((x) => !x.niche && (playedMap.get(x.h.id) || 0) < 3).map((x) => {
    let sim = { score: 0, shared: [] }, like = null;
    for (const a of anchors) { const s = similarity(x.h, a.h); if (s.score > sim.score) { sim = s; like = a.h; } }
    return { ...x, like, shared: sim.shared, score: x.wr + sim.score * 0.02 };
  }).sort((a, c) => c.score - a.score).slice(0, 4) }));
  const metaTag = (m) => !m || m.m < MIN_GAMES ? "rarely played" : m.wr >= 0.52 ? "strong in the meta" : m.wr >= 0.49 ? "fine in the meta" : "weak in the meta";
  const li = (h, p, sub, v, vsub, cls = "") => `<li><a href="${heroUrl(h, p)}"><img src="${esc(img(h.img))}" alt="" loading="lazy"><span><b>${esc(h.name)}</b><small>${sub}</small></span><span class="v ${cls}">${v}<small>${vsub}</small></span></a></li>`;
  const top = best[0], drop = weak[0];
  const verdict = [
    `You mostly play <b>${esc(mains.map((p) => POS[p.n - 1].name).join(" and "))}</b>.`,
    top ? `Your best hero is <b>${esc(top.h.name)}</b> (${pct(top.wr, 0)} over ${top.games} games), ${metaTag(top.meta)} at your rank.` : "",
    drop ? `<b>${esc(drop.h.name)}</b> is costing you games (${pct(drop.wr, 0)} over ${drop.games}).` : "",
    suggestions[0]?.picks[0] ? `Try <b>${esc(suggestions[0].picks[0].h.name)}</b> next.` : "",
  ].filter(Boolean).join(" ");
  out.innerHTML = `
    <div class="panel summary"><img class="av" src="${esc(prof.avatarfull || "")}" alt="">
      <div><h2>${esc(prof.personaname)}</h2><p>${esc(rankLabel)} · ${total} ${ranked ? "ranked " : ""}games in the last ${days === "365" ? "12" : days === "180" ? "6" : "3"} months · ${played.length} heroes</p>
        <p class="verdict">${verdict}</p>
        <div class="posbars">${posCount.map((c, i) => `<div class="posbar"><span>${esc(POS[i].name)}</span><span class="bar"><i data-w="${((c / posTotal) * 100).toFixed(0)}"></i></span><span>${pct(c / posTotal, 0)}</span></div>`).join("")}</div></div></div>
    <div class="cols">
      <section class="panel"><h2>Keep playing</h2><p class="note">Your most reliable heroes (5+ games), and how they're doing in the ${esc(BR[b])} meta.</p>
        <ul class="mlist">${best.length ? best.map((r) => li(r.h, r.mp, metaTag(r.meta), pct(r.wr, 0), `${r.games} games`, "up")).join("") : `<li class="empty">No hero has 5+ games with a winning record yet.</li>`}</ul></section>
      <section class="panel"><h2>Consider dropping</h2><p class="note">8+ games and under 46% wins. Replace them, or compare your items with the build on their page.</p>
        <ul class="mlist">${weak.length ? weak.map((r) => li(r.h, r.mp, `Meta win rate ${r.meta ? pct(r.meta.wr) : "–"} · ${metaTag(r.meta)}`, pct(r.wr, 0), `${r.games} games`, "down")).join("") : `<li class="empty">Nothing to drop. No hero with 8+ games is under 46%.</li>`}</ul></section>
      <section class="panel"><h2>Try next</h2><p class="note">Strong ${esc(BR[b])} heroes in your main roles that you've barely played, closest to your best heroes first.</p>
        ${suggestions.map((s) => `<h3>${esc(POS[s.p.n - 1].name)}</h3><ul class="mlist">${s.picks.map((x) => li(x.h, s.p.n, x.like && x.shared.length ? `Like your ${esc(x.like.name)}: ${esc(x.shared.slice(0, 2).join(", "))}` : esc(x.h.roles.slice(0, 2).join(", ")), pct(x.wr), "win rate", "up")).join("")}</ul>`).join("")}</section>
    </div>
    <p class="note">Roles are estimated from the lane you played and the hero. Your win rates are pulled toward 50% when you have few games.</p>`;
  animateBars(out);
}

/* ---------- search palette ---------- */
let palSel = 0, palList = [];
function openPalette() {
  if (!META) return;
  $("#palette").hidden = false;
  $("#paletteInput").value = "";
  renderPalette();
  $("#paletteInput").focus();
}
function closePalette() { $("#palette").hidden = true; }
function renderPalette() {
  const q = $("#paletteInput").value.trim().toLowerCase();
  palList = META.heroes.filter((h) => !q || h.name.toLowerCase().includes(q) || (h.name.match(/\b\w/g) || []).join("").toLowerCase() === q)
    .sort((a, b) => (q && b.name.toLowerCase().startsWith(q)) - (q && a.name.toLowerCase().startsWith(q))).slice(0, 40);
  palSel = Math.min(palSel, Math.max(0, palList.length - 1));
  $("#paletteList").innerHTML = palList.length ? palList.map((h, i) => { const p = mainPos(h), x = ps(h, p); return `<li role="option" data-i="${i}" aria-selected="${i === palSel}"><img src="${esc(img(h.img))}" alt=""><span><b>${esc(h.name)}</b><br><small>${h.pos.map((q2) => esc(POS[q2 - 1].name)).join(" · ")}</small></span><small>${x && x.m ? pct(x.wr) + " win" : ""}</small></li>`; }).join("")
    : `<li class="empty">No hero found.</li>`;
  $("#paletteList [aria-selected=true]")?.scrollIntoView({ block: "nearest" });
}
function pickPalette(i) { const h = palList[i]; if (h) { closePalette(); location.hash = heroUrl(h); } }

/* ---------- how to play ---------- */
// Worked out from data: win rate by game length (matchups.json), lane results (lanes.json), item timings (items.json).
let LANES = null, lLoading = null;
const loadLanes = () => (lLoading ||= fetch("data/lanes.json").then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).then((d) => { LANES = d; }).catch(() => { lLoading = null; }));
function powerCurve(h) {
  const i = muIx[h.id];
  if (!MU?.dur || i === undefined) return null;
  const edges = MU.durBins, bins = MU.dur[i] || [];
  const label = (k) => (k === 0 ? `under ${edges[0]}` : k === edges.length ? `${edges.at(-1)}+` : `${edges[k - 1]}–${edges[k]}`);
  const pts = bins.map(([g, w], k) => ({ k, g, wr: g ? w / g : null, label: label(k) })).filter((x) => x.g >= 200);
  if (pts.length < 4) return null;
  const avg = (xs) => { const g = xs.reduce((a, x) => a + x.g, 0); return g ? xs.reduce((a, x) => a + x.wr * x.g, 0) / g : null; };
  const early = avg(pts.filter((x) => x.k <= 2)), late = avg(pts.filter((x) => x.k >= 5));
  const best = pts.reduce((a, x) => (x.wr > a.wr ? x : a));
  return { pts, early, late, best };
}
function curveSvg(c) {
  const W = 420, H = 170, L = 36, R = 10, T = 12, B = 30;
  const wrs = c.pts.map((x) => x.wr);
  const lo = Math.min(0.46, ...wrs) - 0.01, hi = Math.max(0.54, ...wrs) + 0.01;
  const n = c.pts.length;
  const X = (j) => L + (j / (n - 1)) * (W - L - R), Y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const ticks = [];
  const step = hi - lo > 0.14 ? 0.05 : 0.02; // at most about 7 labels
  for (let k = Math.ceil(lo / step); k * step <= hi + 1e-9; k++) ticks.push(Math.round(k * step * 100) / 100);
  const d = c.pts.map((x, j) => `${j ? "L" : "M"}${X(j).toFixed(1)} ${Y(x.wr).toFixed(1)}`).join("");
  return `<svg class="curve" viewBox="0 0 ${W} ${H}" role="img" aria-label="Win rate by game length">
    ${ticks.map((v) => `<line class="${Math.abs(v - 0.5) < 1e-9 ? "mid" : "grid"}" x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="ytick" x="${L - 6}" y="${(Y(v) + 4).toFixed(1)}">${Math.round(v * 100)}%</text>`).join("")}
    <path class="line" d="${d}"/>
    ${c.pts.map((x, j) => `<text class="xtick" x="${X(j).toFixed(1)}" y="${H - 10}">${esc(x.label.replace(" min", ""))}</text>
      <circle class="dot${x === c.best ? " best" : ""}" cx="${X(j).toFixed(1)}" cy="${Y(x.wr).toFixed(1)}" r="${x === c.best ? 5.5 : 4}"/>
      <rect class="hit" x="${(X(j) - (W - L - R) / (n - 1) / 2).toFixed(1)}" y="${T}" width="${((W - L - R) / (n - 1)).toFixed(1)}" height="${H - T - B}" data-tip="${esc(`${x.label} min||${pct(x.wr)} win rate · ${fmtN(x.g)} games`)}"/>`).join("")}
  </svg>`;
}
function renderPlay(h, p) {
  const el = $("#heroPlay");
  if (!el || !location.hash.startsWith(`#hero-${h.slug}`)) return; // the user moved on before the data arrived
  const role = POS[p - 1].name.toLowerCase();
  const plan = [];
  // power curve
  const c = powerCurve(h);
  let curveHtml = `<p class="note">Not enough games to draw a power curve.</p>`;
  if (c) {
    const diff = c.late != null && c.early != null ? c.late - c.early : 0;
    const kind = diff <= -0.03 ? "early" : diff >= 0.03 ? "late" : "even";
    const words = {
      early: [`Strongest early: ${pct(c.early)} in games under 30 min, ${pct(c.late)} past 45.`, "Use your early power: fight, take towers and Roshan, and try to end before 35 minutes. Long games favour the enemy."],
      late: [`Scales into the late game: ${pct(c.early)} in games under 30 min, ${pct(c.late)} past 45.`, "Don't force fights early. Farm safely and hit your item timings; your win rate climbs the longer the game goes."],
      even: [`Even across game lengths: ${pct(c.early)} under 30 min, ${pct(c.late)} past 45. Best at ${c.best.label} min (${pct(c.best.wr)}).`, `No strong timing window: play to the lineup. Best results come in ${c.best.label} minute games.`],
    }[kind];
    plan.push(words[1]);
    curveHtml = `<p class="sum">${esc(words[0])}</p>${curveSvg(c)}<p class="note">Win rate by game length, minutes. All of ${esc(h.name)}'s roles, ${fmtN(c.pts.reduce((a, x) => a + x.g, 0))} ranked games. Hover a point for details.</p>`;
  }
  // lane
  const ln = LANES?.heroes[h.id]?.[p];
  let laneHtml = `<p class="note">No lane data for this role yet.</p>`;
  if (ln) {
    const [m, w, l, dr, sw, sl] = ln.t;
    const share = (x) => pct(x / m, 0);
    const score = (w + dr / 2) / m;
    const sup = p >= 4, mid = p === 2;
    plan.push(score >= 0.53 ? (sup ? `Your lane usually goes well (${share(w)} won, ${share(l)} lost): harass, pull and look for early kills with your core.` : `You usually win your lane (${share(w)} won, ${share(l)} lost): play aggressively, deny and pressure the enemy ${mid ? "mid" : "laners"}.`)
      : score <= 0.47 ? (sup ? `Your lane is often lost (${share(w)} won, ${share(l)} lost): play safe, keep your core alive and fed with regen, and stack or pull rather than trade.` : `A tough laner (${share(w)} won, ${share(l)} lost): play for safe last hits, keep regen, and ask ${mid ? "your supports to rotate" : "your support or mid"} for help.`)
      : `Lanes are usually even (${share(w)} won, ${share(l)} lost): win them with good last-hitting and trading, not all-in fights.`);
    const foe = ([id, n, lw, ll, ld, lsw, lsl], easy) => {
      const o = byId[id]; if (!o) return "";
      return `<li><a href="${heroUrl(o)}"><img src="${esc(img(o.img))}" alt="" loading="lazy"><span><b>${esc(o.name)}</b><small>won ${pct(lw / n, 0)} · lost ${pct(ll / n, 0)}${easy && lsw / n >= 0.1 ? ` · stomps ${pct(lsw / n, 0)}` : ""}${!easy && lsl / n >= 0.1 ? ` · stomped ${pct(lsl / n, 0)}` : ""}</small></span></a></li>`;
    };
    if (ln.hard[0] && byId[ln.hard[0][0]]) plan.push(`Hardest lane: ${byId[ln.hard[0][0]].name}${ln.hard[1] && byId[ln.hard[1][0]] ? ` and ${byId[ln.hard[1][0]].name}` : ""}. If you see them, expect a hard lane and plan for it in the draft.`);
    laneHtml = `<div class="lanebar" role="img" aria-label="Lanes won ${share(w)}, drawn ${share(dr)}, lost ${share(l)}"><i class="w" style="flex:${w}"></i><i class="d" style="flex:${dr}"></i><i class="l" style="flex:${l}"></i></div>
      <p class="lanekey"><span><i class="w"></i>Won ${share(w)}</span><span><i class="d"></i>Even ${share(dr)}</span><span><i class="l"></i>Lost ${share(l)}</span>${sw / m >= 0.05 || sl / m >= 0.05 ? `<span class="dim">stomps ${share(sw)} won · ${share(sl)} lost</span>` : ""}</p>
      <div class="cols2"><div><h3 class="up">Easy lanes against</h3><ul class="mlist">${ln.easy.map((x) => foe(x, true)).join("") || '<li class="note">None stand out</li>'}</ul></div>
      <div><h3 class="down">Hard lanes against</h3><ul class="mlist">${ln.hard.map((x) => foe(x, false)).join("") || '<li class="note">None stand out</li>'}</ul></div></div>
      <p class="note">${esc(POS[p - 1].name)} lanes this week (${fmtN(m)} games), as rated by STRATZ at the end of the laning stage.</p>`;
  }
  // item timings: items that win clearly more when finished by their typical minute
  const { list } = bestItems(h, p);
  const rush = list.filter((x) => x.pc >= 8 && x.med <= 32 && x.mOn >= 100 && x.mLate >= 100 && x.on - x.late >= 0.03).sort((a, b) => (b.on - b.late) - (a.on - a.late)).slice(0, 4);
  if (rush[0]) plan.push(`Rush ${META.items[rush[0].id].name}: ${pct(rush[0].on)} win rate when it's done by minute ${rush[0].med}, ${pct(rush[0].late)} after.`);
  const timeHtml = rush.length ? `<ul class="rush">${rush.map((x) => `<li>${itemIcon(x.id)}<span><b>${esc(META.items[x.id].name)}</b><small>by ${x.med} min: <b>${pct(x.on)}</b> · later: ${pct(x.late)}</small></span></li>`).join("")}</ul>
      <p class="note">Items whose win rate drops the most when finished late. <a href="${itemsUrl(h, p)}">All item win rates →</a></p>`
    : `<p class="note">No common item here wins much more when rushed: follow the build at your own pace. <a href="${itemsUrl(h, p)}">All item win rates →</a></p>`;
  // matchups to watch
  if (MU) {
    const worst = META.heroes.filter((o) => o.id !== h.id).map((o) => ({ o, v: edge(h.id, o.id) })).sort((a, b) => a.v - b.v).slice(0, 2).filter((x) => x.v < -0.01);
    if (worst.length) plan.push(`Over a whole game, ${worst.map((x) => x.o.name).join(" and ")} ${worst.length > 1 ? "are the hardest matchups" : "is the hardest matchup"}: see the matchups and counter items below.`);
  }
  el.innerHTML = `<h2>How to play ${esc(h.name)} as ${esc(role)}</h2>
    <p class="note">Worked out from this week's games: when ${esc(h.name)} wins, how its lanes go, and which items to rush.</p>
    ${plan.length ? `<ol class="plan">${plan.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>` : ""}
    <div class="playgrid">
      <div class="pcard"><h3>When ${esc(h.name)} is strongest</h3>${curveHtml}</div>
      <div class="pcard"><h3>The lane</h3>${laneHtml}</div>
      <div class="pcard"><h3>Item timings</h3>${timeHtml}</div>
    </div>`;
}

/* ---------- playing against a specific enemy ---------- */
// Built from: overall matchup edge and power curves (matchups.json), lane record vs that hero (lanevs.json),
// the hand-made counter list (counters.json) and the enemy's spells (tips.json).
let LANEVS = null, lvLoading = null;
const loadLaneVs = () => (lvLoading ||= fetch("data/lanevs.json").then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).then((d) => { LANEVS = d; }).catch(() => { lvLoading = null; }));
const vsState = { enemy: null, q: "" };
const kindOf = (c) => (!c || c.early == null || c.late == null ? null : c.late - c.early <= -0.03 ? "early" : c.late - c.early >= 0.03 ? "late" : "even");
function laneVs(h, p, eId) {
  const flat = LANEVS?.heroes[h.id]?.[p];
  if (!flat) return null;
  for (let k = 0; k < flat.length; k += 5) if (flat[k] === eId) return { m: flat[k + 1], w: flat[k + 2], l: flat[k + 3], sl: flat[k + 4] };
  return null;
}
function enemySpells(e) {
  const ids = new Set();
  for (const q of e.pos) { const s = e.p[q]; (s.prio || []).forEach((a) => ids.add(a)); (s.skills || []).forEach((a) => a > 0 && ids.add(a)); }
  return [...ids].filter((a) => META.abilities[a]?.img).map((a) => {
    const t = TIPS?.abilities[a] || {};
    const info = (t.i || []).join(" ");
    return { id: a, name: META.abilities[a].name, img: META.abilities[a].img, pierce: /immunity: Yes/i.test(info), dmg: (info.match(/(Magical|Physical|Pure) damage/) || [])[1] || null };
  });
}
function vsCurveSvg(a, b, aName, bName) {
  const W = 420, H = 180, L = 36, R = 74, T = 12, B = 30;
  const ks = a.pts.map((x) => x.k).filter((k) => b.pts.some((y) => y.k === k));
  if (ks.length < 4) return "";
  const A = ks.map((k) => a.pts.find((x) => x.k === k)), Bp = ks.map((k) => b.pts.find((x) => x.k === k));
  const all = [...A, ...Bp].map((x) => x.wr);
  const lo = Math.min(0.46, ...all) - 0.01, hi = Math.max(0.54, ...all) + 0.01;
  const X = (j) => L + (j / (ks.length - 1)) * (W - L - R), Y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const step = hi - lo > 0.14 ? 0.05 : 0.02, ticks = [];
  for (let k = Math.ceil(lo / step); k * step <= hi + 1e-9; k++) ticks.push(Math.round(k * step * 100) / 100);
  const path = (pts) => pts.map((x, j) => `${j ? "L" : "M"}${X(j).toFixed(1)} ${Y(x.wr).toFixed(1)}`).join("");
  // end labels, nudged apart when they'd overlap
  let ya = Y(A.at(-1).wr), yb = Y(Bp.at(-1).wr);
  if (Math.abs(ya - yb) < 14) { const mid = (ya + yb) / 2, up = ya <= yb; ya = mid + (up ? -7 : 7); yb = mid + (up ? 7 : -7); }
  const cw = (W - L - R) / (ks.length - 1);
  return `<svg class="curve vsc" viewBox="0 0 ${W} ${H}" role="img" aria-label="Win rate by game length: ${esc(aName)} and ${esc(bName)}">
    ${ticks.map((v) => `<line class="${Math.abs(v - 0.5) < 1e-9 ? "mid" : "grid"}" x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="ytick" x="${L - 6}" y="${(Y(v) + 4).toFixed(1)}">${Math.round(v * 100)}%</text>`).join("")}
    <path class="line me" d="${path(A)}"/><path class="line foe" d="${path(Bp)}"/>
    ${A.map((x, j) => `<circle class="dot me" cx="${X(j).toFixed(1)}" cy="${Y(x.wr).toFixed(1)}" r="4"/>`).join("")}
    ${Bp.map((x, j) => `<circle class="dot foe" cx="${X(j).toFixed(1)}" cy="${Y(x.wr).toFixed(1)}" r="4"/>`).join("")}
    <text class="endlab me" x="${(W - R + 8).toFixed(1)}" y="${(ya + 4).toFixed(1)}">You</text>
    <text class="endlab foe" x="${(W - R + 8).toFixed(1)}" y="${(yb + 4).toFixed(1)}">${esc(bName.length > 9 ? bName.split(" ")[0] : bName)}</text>
    ${ks.map((k, j) => `<text class="xtick" x="${X(j).toFixed(1)}" y="${H - 10}">${esc(A[j].label)}</text>
      <rect class="hit" x="${(X(j) - cw / 2).toFixed(1)}" y="${T}" width="${cw.toFixed(1)}" height="${H - T - B}" data-tip="${esc(`${A[j].label} min||${aName} ${pct(A[j].wr)} · ${bName} ${pct(Bp[j].wr)}`)}"/>`).join("")}
  </svg>`;
}
function renderVs(h, p) {
  const el = $("#heroVs");
  if (!el || !MU || !location.hash.startsWith(`#hero-${h.slug}`)) return;
  const rows = META.heroes.filter((o) => o.id !== h.id && muIx[o.id] !== undefined).map((o) => ({ o, v: edge(h.id, o.id) })).sort((a, b) => a.v - b.v);
  const hardest = rows.slice(0, 6), easiest = rows.slice(-6).reverse();
  if (!vsState.enemy || !byId[vsState.enemy]) vsState.enemy = hardest[0]?.o.id;
  const e = byId[vsState.enemy];
  const chip = ({ o }) => `<button type="button" class="vchip" data-vs="${o.id}" aria-pressed="${o.id === vsState.enemy}"><img src="${esc(img(o.img))}" alt="" loading="lazy">${esc(o.name)}</button>`;
  const q = vsState.q.trim().toLowerCase();
  const found = q ? META.heroes.filter((o) => o.id !== h.id && o.name.toLowerCase().includes(q)).slice(0, 8) : [];
  const role = POS[p - 1].name.toLowerCase(), roleKey = p <= 2 ? "core" : p === 3 ? "off" : "sup";
  let body = "";
  if (e) {
    const tips = [];
    const facts = [];
    // overall
    const v = edge(h.id, e.id), g = MU.g[muIx[h.id]]?.[muIx[e.id]] || 0;
    const verdict = v >= 0.02 ? ["good", "A good matchup"] : v <= -0.02 ? ["bad", "A hard matchup"] : ["even", "An even matchup"];
    facts.push(`<div class="vfact ${verdict[0]}"><b>${verdict[1]}</b><span>${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(1)} points win rate compared with what the two heroes' usual win rates predict · ${fmtN(g)} games</span></div>`);
    // lane
    const lv = laneVs(h, p, e.id), my = LANES?.heroes[h.id]?.[p]?.t;
    if (lv && lv.m >= 20) {
      const usualLost = my ? my[2] / my[0] : null, lost = lv.l / lv.m, won = lv.w / lv.m;
      facts.push(`<div class="vfact ${lost - (usualLost ?? lost) >= 0.06 ? "bad" : won - (my ? my[1] / my[0] : won) >= 0.06 ? "good" : "even"}"><b>In lane</b><span>Won ${pct(won, 0)} · lost ${pct(lost, 0)}${lv.sl / lv.m >= 0.08 ? ` · stomped ${pct(lv.sl / lv.m, 0)}` : ""} when you meet as ${esc(role)} (${fmtN(lv.m)} lanes)${usualLost != null ? `. Your usual: lost ${pct(usualLost, 0)}` : ""}</span></div>`);
      if (usualLost != null && lost - usualLost >= 0.06) tips.push(p >= 4 ? `${e.name} makes your lane harder than usual: keep your core safe, buy extra regen and wards, and don't trade hits you can't win.` : `Expect a harder lane than usual against ${e.name}: take safe last hits, buy extra regen, and call for a rotation early.`);
      else if (my && won - my[1] / my[0] >= 0.06) tips.push(`You win this lane more often than usual: be aggressive early and take control of the lane against ${e.name}.`);
    } else {
      facts.push(`<div class="vfact none"><b>In lane</b><span>You rarely meet ${esc(e.name)} in lane as ${esc(role)}, so there's no lane record.</span></div>`);
    }
    // timing
    const ca = powerCurve(h), cb = powerCurve(e), ka = kindOf(ca), kb = kindOf(cb);
    const tWords = {
      "late|early": `Survive ${e.name}'s early game: they win most in short games, you in long ones. Avoid early fights, defend towers and play for 40 minutes and beyond.`,
      "even|early": `${e.name} is strongest early: don't give them early kills, and the game gets easier the longer it goes.`,
      "early|late": `End it before ${e.name} comes online: they get stronger in long games, you're at your best early. Group up, push and take objectives.`,
      "even|late": `${e.name} scales better than you: use the first 30 minutes to build a lead before they're online.`,
      "early|early": `Both heroes want a short game: whoever wins the early fights usually wins. Don't fall behind in the lane.`,
      "late|late": `Both heroes scale: the late game decides it. Farm efficiently, and don't throw the game away with risky fights.`,
    }[`${ka}|${kb}`];
    if (tWords) tips.push(tWords);
    // their spells
    const spells = enemySpells(e);
    const dmg = { Magical: 0, Physical: 0, Pure: 0 }; spells.forEach((x) => x.dmg && dmg[x.dmg]++);
    const pierce = spells.filter((x) => x.pierce);
    const andList = (xs) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
    if (pierce.length) tips.push(`${andList(pierce.map((x) => x.name))} ${pierce.length > 1 ? "go" : "goes"} through Black King Bar, so Black King Bar alone won't keep you safe: position carefully${pierce.length > 1 ? " around them" : ""}.`);
    const magic = dmg.Magical >= 2 && dmg.Magical > dmg.Physical;
    const physical = e.roles.includes("Carry") && dmg.Magical <= 1; // a carry whose spells are mostly not magic damage
    // items from the counter list (+ damage type)
    const idByName = {}; for (const [id, it] of Object.entries(META.items)) idByName[it.name] = id;
    const threats = (COUNTERS || []).filter((t) => t.heroes.includes(e.name) && t[roleKey]?.length);
    const extra = [];
    if (magic && !threats.some((t) => t.id === "magic")) extra.push({ label: "Mostly magic damage", items: { core: ["Black King Bar", "Eternal Shroud"], off: ["Pipe of Insight", "Eternal Shroud"], sup: ["Glimmer Cape", "Pipe of Insight"] }[roleKey], why: `${dmg.Magical} of ${e.name}'s spells deal magic damage.` });
    if (physical && !threats.some((t) => t.id === "physical")) extra.push({ label: "Right-click damage", items: { core: ["Butterfly", "Assault Cuirass"], off: ["Blade Mail", "Shiva's Guard"], sup: ["Ghost Scepter", "Force Staff"] }[roleKey], why: `${e.name} is a carry that mostly hits with attacks: armor, evasion or Ghost Scepter blunt it.` });
    const itemRows = [...threats.map((t) => ({ label: t.label, items: t[roleKey], why: t[roleKey + "Why"] || t.why })), ...extra]
      .map((x) => ({ ...x, items: x.items.filter((n) => idByName[n]).slice(0, 3) })).filter((x) => x.items.length);
    if (itemRows[0]) tips.push(`Buy ${itemRows[0].items.slice(0, 2).join(" or ")} against ${e.name} (${itemRows[0].label.toLowerCase()}).`);
    body = `
      <div class="vhead"><img src="${esc(img(e.img))}" alt=""><div><h3>${esc(h.name)} vs ${esc(e.name)}</h3><p class="note">You as ${esc(role)} · <a href="${heroUrl(e)}">${esc(e.name)}'s page →</a></p></div></div>
      <div class="vfacts">${facts.join("")}</div>
      ${tips.length ? `<ol class="plan">${tips.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>` : ""}
      <div class="vgrid">
        <div class="pcard"><h3>Who's stronger when</h3>${ca && cb ? vsCurveSvg(ca, cb, h.name, e.name) + `<p class="note">Win rate by game length, minutes, all roles. Hover for exact numbers.</p>` : `<p class="note">Not enough games to compare.</p>`}</div>
        <div class="pcard"><h3>${esc(e.name)}'s spells</h3>${spells.length ? `<ul class="vspells">${spells.map((x) => `<li class="abchip" data-abil="${esc(x.id)}" data-tip="${esc(x.name)}||"><img src="${esc(img(x.img))}" alt=""><span><b>${esc(x.name)}</b><small>${[x.dmg ? `${x.dmg} damage` : "", x.pierce ? "goes through BKB" : ""].filter(Boolean).join(" · ") || "&nbsp;"}</small></span></li>`).join("")}</ul><p class="note">Hover or tap a spell for its full description.</p>` : `<p class="note">No spell data.</p>`}</div>
        <div class="pcard"><h3>What to buy as ${esc(role)}</h3>${itemRows.length ? `<ul class="threats">${itemRows.map((x) => `<li class="threat"><div class="icons">${x.items.map((n) => itemIcon(idByName[n])).join("")}</div><div><b>${esc(x.label)}</b><small>${esc(x.why)}</small></div></li>`).join("")}</ul>` : `<p class="note">${esc(e.name)} doesn't need special items: stick to your normal build.</p>`}</div>
      </div>`;
  }
  el.innerHTML = `<h2>Playing against…</h2>
    <p class="note">Pick an enemy hero to see how ${esc(h.name)} does against them and how to play it.</p>
    <div class="vpick">
      <div class="vrow"><span class="down">Hardest</span>${hardest.map(chip).join("")}</div>
      <div class="vrow"><span class="up">Easiest</span>${easiest.map(chip).join("")}</div>
      <div class="vrow"><label class="filter"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input id="vsSearch" type="search" placeholder="Any other hero…" aria-label="Find an enemy hero" value="${esc(vsState.q)}"></label>${found.map((o) => chip({ o })).join("")}</div>
    </div>
    ${body}`;
  const inp = $("#vsSearch");
  inp.oninput = () => { vsState.q = inp.value; renderVs(h, p); const n = $("#vsSearch"); n.focus(); n.setSelectionRange(n.value.length, n.value.length); };
  inp.onkeydown = (ev) => { if (ev.key === "Enter" && found[0]) { vsState.enemy = found[0].id; vsState.q = ""; renderVs(h, p); } };
  el.onclick = (ev) => { const b = ev.target.closest(".vchip[data-vs]"); if (b) { vsState.enemy = Number(b.dataset.vs); vsState.q = ""; renderVs(h, p); } };
}
// clicking a hero in the Matchups lists opens it in "Playing against"
document.addEventListener("click", (ev) => {
  const a = ev.target.closest("#heroMU a[data-vs]");
  if (!a || ev.metaKey || ev.ctrlKey) return;
  ev.preventDefault();
  vsState.enemy = Number(a.dataset.vs); vsState.q = "";
  const m = location.hash.match(/^#hero-(.+?)(?:-pos([1-5]))?$/); const h = m && bySlug[m[1]];
  if (h) { const p = h.pos.includes(Number(m[2])) ? Number(m[2]) : mainPos(h); renderVs(h, p); $("#heroVs").scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" }); }
});

/* ---------- best items ---------- */
// best: [itemId, % of games bought, average minute, games, wins, typical (median) minute, games on time, wins on time, expected wins]
// expected wins = what the hero's other items finished at the same minutes win; the gain is wins above that, per game.
const ITEM_K = 150; // small samples count for less, as if they had this many extra games at the expected rate
const itemsUrl = (h, p) => `#items${h ? `-${h.slug}${p ? "-pos" + p : ""}` : ""}`;
const istate = { pos: store.get("ipos", 1), q: "", sort: "edge" };
let ITEMS = null, iLoading = null;
const loadItems = () => (iLoading ||= fetch("data/items.json").then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).then((d) => { ITEMS = d; }).catch(() => { iLoading = null; }));
const bestOf = (h, p) => ITEMS?.heroes[h.id]?.[p] || null;
function bestItems(h, p) {
  const s = h.p[p], best = bestOf(h, p);
  if (!s || !best?.length) return { base: 0, list: [] };
  const base = s.all[0] ? s.all[1] / s.all[0] : 0.5;
  const list = best.filter(([id]) => META.items[id]).map(([id, pc, avg, m, w, med, mOn, wOn, exp]) => ({
    id, pc, avg, m, w, med, wr: w / m, exp: exp / m,
    edge: (w - exp) / (m + ITEM_K),
    on: mOn ? wOn / mOn : null, mOn,
    late: m - mOn ? (w - wOn) / (m - mOn) : null, mLate: m - mOn,
  }));
  return { base, list: list.sort((a, b) => b.edge - a.edge) };
}
const sign = (x, d = 1) => (x >= 0 ? "+" : "−") + Math.abs(x * 100).toFixed(d);
function renderItems(slug, p) {
  const head = $("#itemsHead"), body = $("#itemsBody");
  if (!ITEMS) { body.innerHTML = `<div class="skeleton"></div><div class="skeleton"></div>`; loadItems().then(() => { if (ITEMS && location.hash.startsWith("#items")) renderItems(slug, p); }); return; }
  const h = slug && bySlug[slug];
  if (!h) {
    head.hidden = false;
    renderItemsOverview(body);
    return;
  }
  if (!h.pos.includes(p) || !bestOf(h, p)) p = h.pos.find((q) => bestOf(h, q)?.length) || mainPos(h);
  head.hidden = true;
  document.title = `Best items for ${h.name} ${POS[p - 1].name} · Draftwise`;
  const { base, list } = bestItems(h, p);
  const rows = istate.sort === "edge" ? list : [...list].sort((a, b) => b.pc - a.pc);
  const wrCell = (v, n) => v == null || n < 30 ? `<span class="na">–</span>` : `<b>${pct(v)}</b>`;
  body.innerHTML = `
    <div class="ihead">
      <a class="back" href="#items">← All heroes</a>
      <div class="ihero"><img src="${esc(img(h.img))}" alt=""><div><h1>Best items for ${esc(h.name)}</h1>
        <p class="note">${esc(POS[p - 1].name)} · usual win rate in this role <b>${pct(base)}</b> · ${fmtN(h.p[p].all[0])} games this week, all ranks</p></div></div>
      <div class="roletabs" role="tablist" aria-label="Role">${h.pos.filter((q) => bestOf(h, q)?.length).map((q) => `<a class="roletab" role="tab" href="${itemsUrl(h, q)}" aria-selected="${q === p}"><b>${esc(POS[q - 1].name)}</b><small>${pct(h.p[q].all[0] / (h.games || 1), 0)} of games</small></a>`).join("")}</div>
    </div>
    <section class="panel">
      <div class="ibar"><p class="note"><b>Win rate gain</b>: how much more often ${esc(h.name)} wins with this item than with the other items players finish at the same minute. That's fairer than raw win rate, which favours anything bought in long or already-won games. "On time" means finished by the item's typical minute. Hover or tap an item to see what it does.</p>
        <div class="seg" role="radiogroup" aria-label="Sort by" id="iSort"><button type="button" role="radio" data-isort="edge" aria-checked="${istate.sort === "edge"}">Biggest win rate gain</button><button type="button" role="radio" data-isort="pc" aria-checked="${istate.sort === "pc"}">Most bought</button></div></div>
      ${rows.length ? `<div class="itable" role="table" aria-label="Items">
        <div class="ith" role="row"><span role="columnheader">Item</span><span role="columnheader">Win rate gain</span><span role="columnheader">Win rate</span><span role="columnheader">Bought</span><span role="columnheader">On time</span><span role="columnheader">Late</span></div>
        ${rows.map((x, i) => {
          const w = Math.min(50, Math.abs(x.edge) / 0.15 * 50); // half the bar = 15 points
          return `<div class="itr" role="row" style="--i:${i}">
            <span class="icell" role="cell">${itemIcon(x.id)}<span><b>${esc(META.items[x.id].name)}</b><small>avg. ${x.avg} min · ${fmtN(x.m)} games</small></span></span>
            <span class="ecell" role="cell"><span class="ebar"><i class="${x.edge >= 0 ? "gain" : "drop"}" data-w="${w.toFixed(1)}"></i></span><b class="${x.edge >= 0 ? "up" : "down"}">${sign(x.edge)}%</b></span>
            <span role="cell" data-l="Win rate">${wrCell(x.wr, x.m)}</span>
            <span role="cell" data-l="Bought">${x.pc}%</span>
            <span role="cell" data-l="On time (≤${x.med} min)">${wrCell(x.on, x.mOn)}<small>≤ ${x.med} min</small></span>
            <span role="cell" data-l="Late">${wrCell(x.late, x.mLate)}<small>after ${x.med} min</small></span>
          </div>`;
        }).join("")}</div>` : `<p class="note">Not enough item data for this role yet.</p>`}
      <p class="note">Compare "on time" with "late" to see whether rushing an item pays off. Situational items such as Black King Bar or Glimmer Cape can score low because they're bought in harder games, not because they're bad buys. Win rates are from public games this week at all ranks, so treat small differences (a point or two) as noise. <a href="${heroUrl(h, p)}">Full ${esc(h.name)} build and skills →</a></p>
    </section>`;
  body.querySelectorAll(".ebar i[data-w]").forEach((i) => requestAnimationFrame(() => requestAnimationFrame(() => (i.style.width = i.dataset.w + "%"))));
}
function renderItemsOverview(body) {
  const p = istate.pos, q = istate.q.trim().toLowerCase();
  const heroes = metaList(p, 4).filter((x) => bestOf(x.h, p)?.length && (!q || x.h.name.toLowerCase().includes(q)));
  body.innerHTML = `
    <div class="posgrid" id="itemPos" role="tablist" aria-label="Position"></div>
    <div class="toolbar"><p class="note">Top 4 items by win rate gain for each ${esc(POS[p - 1].name.toLowerCase())} hero, most popular heroes first. Click a hero for every item.</p>
      <label class="filter"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input id="itemSearch" type="search" placeholder="Filter heroes" aria-label="Filter heroes" value="${esc(istate.q)}"></label></div>
    <div class="icards">${heroes.map(({ h }, i) => {
      const { base, list } = bestItems(h, p);
      return `<a class="icard" href="${itemsUrl(h, p)}" style="--i:${Math.min(i, 20)}">
        <span class="ich"><img src="${esc(img(h.img))}" alt="" loading="lazy"><span><b>${esc(h.name)}</b><small>${pct(base)} usual win rate</small></span></span>
        <span class="icitems">${list.slice(0, 4).map((x) => `<span class="ici">${itemIcon(x.id)}<small class="${x.edge >= 0 ? "up" : "down"}">${sign(x.edge)}</small></span>`).join("")}</span></a>`;
    }).join("") || `<p class="empty">No ${esc(POS[p - 1].name.toLowerCase())} heroes match "${esc(istate.q)}".</p>`}</div>`;
  renderPosTabs($("#itemPos"), p, "data-ipos");
  const inp = $("#itemSearch");
  inp.oninput = () => { istate.q = inp.value; renderItemsOverview(body); const n = $("#itemSearch"); n.focus(); n.setSelectionRange(n.value.length, n.value.length); };
}
$("#itemsBody").addEventListener("click", (e) => {
  const t = e.target.closest("[data-ipos]");
  if (t) { istate.pos = Number(t.dataset.ipos); store.set("ipos", istate.pos); renderItemsOverview($("#itemsBody")); return; }
  const srt = e.target.closest("[data-isort]");
  if (srt) { istate.sort = srt.dataset.isort; const m = location.hash.match(/^#items-(.+?)(?:-pos([1-5]))?$/); if (m) renderItems(m[1], Number(m[2])); }
});

/* ---------- tooltip ---------- */
// Item and ability descriptions (data/tips.json) load on the first hover.
let TIPS = null, tipsLoading = null, tipTarget = null;
function loadTips() {
  return tipsLoading ||= fetch("data/tips.json").then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then((d) => { TIPS = d; if (tipTarget && !$("#tip").hidden) fillTip(tipTarget); })
    .catch(() => { tipsLoading = null; });
}
const para = (t) => esc(t).replace(/\n/g, "<br>");
const mcCd = (x) => (x.mc || x.cd) ? `<div class="tmc">${x.mc ? `<span class="mana">${esc(x.mc)} mana</span>` : ""}${x.cd ? `<span class="cd">${esc(x.cd)}s cooldown</span>` : ""}</div>` : "";
function fillTip(t) {
  const tip = $("#tip");
  const [name, cost, extra] = t.dataset.tip.split("|");
  const it = t.dataset.item && TIPS?.items[t.dataset.item];
  const a = t.dataset.abil && TIPS?.abilities[t.dataset.abil];
  let body = "";
  if (it) {
    if (it.s) body += `<ul class="tstats">${it.s.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
    for (const [type, title, d] of it.ab || []) body += `<div class="tab"><em>${esc(type ? type[0].toUpperCase() + type.slice(1) : "")}${title ? `: ${esc(title)}` : ""}</em><p>${para(d)}</p></div>`;
    body += mcCd(it);
  } else if (a) {
    if (a.i) body += `<p class="tinfo">${a.i.map(esc).join(" · ")}</p>`;
    if (a.d) body += `<p>${para(a.d)}</p>`;
    if (a.a) body += `<dl class="tattr">${a.a.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>`;
    body += mcCd(a);
  } else if ((t.dataset.item || t.dataset.abil) && !TIPS) body += `<p class="tinfo">Loading description…</p>`;
  tip.classList.toggle("wide", !!body);
  tip.innerHTML = `<div class="thead"><b>${esc(name)}</b>${cost ? `<span>${esc(cost)}</span>` : ""}</div>${body}${extra ? `<div class="textra">${esc(extra)}</div>` : ""}`;
  place(t);
}
function place(t) {
  const tip = $("#tip"), r = t.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + "px";
  let top = r.top - h - 8;                                   // above if it fits,
  if (top < 8) top = r.bottom + 8;                           // else below,
  if (top + h > innerHeight - 8) top = Math.max(8, innerHeight - h - 8); // else as much as fits on screen
  tip.style.top = top + "px";
}
// Phones and tablets have no hover: there a tap opens the tooltip, and a second tap (or a tap elsewhere) closes it.
let pointer = "mouse";
addEventListener("pointerdown", (e) => { pointer = e.pointerType || "mouse"; }, { capture: true, passive: true });
function showTip(e) {
  if (e.type === "mouseover" && pointer !== "mouse") return;
  const t = e.target.closest("[data-tip]"), tip = $("#tip");
  if (!t) { tip.hidden = true; tipTarget = null; return; }
  if (t === tipTarget && !tip.hidden) { if (e.type === "click") { tip.hidden = true; tipTarget = null; } return; }
  tipTarget = t;
  if ((t.dataset.item || t.dataset.abil) && !TIPS) loadTips();
  tip.hidden = false;
  fillTip(t);
}

/* ---------- routing ---------- */
let lastView = "", lastHash = "";
function route() {
  const hash = location.hash.slice(1);
  const hm = hash.match(/^hero-(.+?)(?:-pos([1-5]))?$/);
  const im = hash.match(/^items(?:-(.+?)(?:-pos([1-5]))?)?$/);
  const v = hm ? "hero" : im ? "items" : ["meta", "pool", "draft", "about"].includes(hash) ? hash : "meta";
  const apply = () => {
    document.querySelectorAll(".view").forEach((s) => (s.hidden = s.id !== "view-" + v));
    document.querySelectorAll(".nav a").forEach((a) => (a.dataset.view === v ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
    if (v !== "hero") document.title = "Draftwise: Dota 2 meta, builds and draft helper";
    if (!META) return;
    if (v === "hero") renderHero(hm[1], hm[2] ? Number(hm[2]) : null);
    if (v === "meta") renderMeta();
    if (v === "items") renderItems(im[1] || null, im[2] ? Number(im[2]) : null);
    if (v === "draft") { loadMU().then(() => loadCounters()).then(renderDraft); renderDraft(); }
  };
  closePalette(); $("#tip").hidden = true;
  if (document.startViewTransition && !reduced && lastView) document.startViewTransition(apply); else apply();
  if (lastView && (v === "hero" || v !== lastView || (v === "items" && hash !== lastHash))) scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
  lastView = v; lastHash = hash;
}

/* ---------- events ---------- */
$("#posTabs").addEventListener("click", (e) => { const t = e.target.closest("[data-pos]"); if (!t) return; state.pos = Number(t.dataset.pos); store.set("pos", state.pos); renderMeta(); });
$("#brSeg").addEventListener("click", (e) => { const t = e.target.closest("[data-br]"); if (!t) return; state.br = Number(t.dataset.br); store.set("br", state.br); renderMeta(); });
$("#search").addEventListener("input", (e) => { state.q = e.target.value; renderMeta(); });
$("#sortSel").value = state.sort;
$("#sortSel").addEventListener("change", (e) => { state.sort = e.target.value; store.set("sort", state.sort); renderMeta(); });
$("#minPick").value = state.minPick;
$("#minPick").addEventListener("input", (e) => {
  const v = Number(e.target.value);
  if (e.target.value === "" || !(v >= 0 && v <= 50)) return;
  state.minPick = v; store.set("minPick", v); renderMeta();
});
$("#draftPos").addEventListener("click", (e) => { const t = e.target.closest("[data-dpos]"); if (!t) return; draft.pos = Number(t.dataset.dpos); renderDraft(); });
$("#pickGrid").addEventListener("click", (e) => { const t = e.target.closest("[data-pick]"); if (t) addPick(Number(t.dataset.pick)); });
$("#pickSearch").addEventListener("input", (e) => { draft.q = e.target.value; renderPicker(); });
$("#pickSearch").addEventListener("keydown", (e) => { if (e.key !== "Enter") return; e.preventDefault(); const f = $("#pickGrid .pick:not(.taken)"); if (f) addPick(Number(f.dataset.pick)); });
$("#sideSeg").addEventListener("click", (e) => { const t = e.target.closest("[data-side]"); if (t) setSide(t.dataset.side); });
document.querySelector(".board").addEventListener("click", (e) => {
  const t = e.target.closest("[data-remove]"); if (!t) return;
  const [side, id] = t.dataset.remove.split(":");
  draft[side] = draft[side].filter((x) => x !== Number(id)); renderDraft();
});
$("#draftReset").addEventListener("click", () => { draft.enemy = []; draft.ally = []; setSide("enemy"); renderDraft(); });
document.addEventListener("click", (e) => {
  const c = e.target.closest("[data-counter]");
  if (c) { const id = Number(c.dataset.counter); if (!draft.enemy.includes(id) && draft.enemy.length < 5) { draft.ally = draft.ally.filter((x) => x !== id); draft.enemy.push(id); } setSide("enemy"); location.hash = "#draft"; }
});
$("#poolForm").addEventListener("submit", analyse);
$("#pid").value = store.get("pid", "");
$("#openPalette").addEventListener("click", openPalette);
$("#palette").addEventListener("click", (e) => { if (e.target.id === "palette") closePalette(); const li = e.target.closest("[data-i]"); if (li) pickPalette(Number(li.dataset.i)); });
$("#paletteInput").addEventListener("input", () => { palSel = 0; renderPalette(); });
$("#paletteInput").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") { e.preventDefault(); palSel = Math.min(palList.length - 1, palSel + 1); renderPalette(); }
  else if (e.key === "ArrowUp") { e.preventDefault(); palSel = Math.max(0, palSel - 1); renderPalette(); }
  else if (e.key === "Enter") { e.preventDefault(); pickPalette(palSel); }
});
document.addEventListener("keydown", (e) => {
  const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName);
  if (e.key === "Escape") { closePalette(); $("#tip").hidden = true; }
  else if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing)) { e.preventDefault(); openPalette(); }
});
document.addEventListener("mouseover", showTip);
document.addEventListener("focusin", showTip);
document.addEventListener("click", (e) => {
  if (pointer === "mouse") return;
  if (e.target.closest("[data-tip]")?.closest("summary")) e.preventDefault(); // tapping an item in a match row shouldn't also open the scoreboard
  showTip(e);
});
addEventListener("scroll", () => { $("#tip").hidden = true; }, { passive: true });
addEventListener("hashchange", route);
route();

fetch("data/meta.json").then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).then((d) => {
  META = d;
  BR = d.brackets;
  for (const h of d.heroes) { h.slug = slugOf(h.name); byId[h.id] = h; bySlug[h.slug] = h; }
  for (const p of [1, 2, 3, 4, 5]) posTotals[p] = [0, 1, 2, 3, 4].map((b) => d.heroes.reduce((s, h) => s + (h.p[p] ? (b === 4 ? h.p[p].all[0] : h.p[p].br[b][0]) : 0), 0));
  if (state.br > 4) state.br = 2;
  $("#stamp").textContent = `Patch ${d.patch} · updated ${new Date(d.generated).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`;
  lastView = ""; route();
}).catch(() => { $("#stamp").textContent = "Couldn't load meta data. Refresh the page to try again."; });
}
