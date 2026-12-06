{
const API = "https://api.opendota.com/api";
const CDN = "https://cdn.cloudflare.steamstatic.com";
const STEAM64_BASE = 76561197960265728n;
const MIN_PICK_RATE = 0.004; // hide heroes in under 0.4% of matches
const POS = [
  { n: 1, name: "Carry", sub: "Pos 1 · safe lane" },
  { n: 2, name: "Mid", sub: "Pos 2 · mid lane" },
  { n: 3, name: "Offlane", sub: "Pos 3 · off lane" },
  { n: 4, name: "Soft support", sub: "Pos 4 · roamer" },
  { n: 5, name: "Hard support", sub: "Pos 5 · safe lane" },
];
const RANKS = ["Herald", "Guardian", "Crusader", "Archon", "Legend", "Ancient", "Divine", "Immortal"];
const PHASES = [
  { key: "start", title: "Starting items", min: 0, n: 6 },
  { key: "early", title: "Early game", min: 250, n: 6 },
  { key: "mid", title: "Core items", min: 900, n: 6 },
  { key: "late", title: "Late game", min: 1500, n: 6 },
];

const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = (x, d = 1) => (x * 100).toFixed(d) + "%";
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem("dw_" + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem("dw_" + k, JSON.stringify(v)); } catch {} },
};

let META = null;
let byId = {};
let totals = []; // matches per bracket
const state = { pos: store.get("pos", 1), rank: store.get("rank", 5), q: "" };

/* ---------- meta helpers ---------- */
function heroIn(h, b) {
  const [pick, win] = h.br[b - 1];
  return { pick, win, wr: pick ? win / pick : 0, pr: totals[b - 1] ? pick / totals[b - 1] : 0 };
}
function metaList(pos, b) {
  return META.heroes
    .filter((h) => h.pos.includes(pos))
    .map((h) => ({ h, ...heroIn(h, b) }))
    .filter((x) => x.pr >= MIN_PICK_RATE)
    .sort((a, b2) => b2.wr - a.wr);
}
const img = (path) => (path ? CDN + path.replace(/\?$/, "") : "");

/* ---------- meta view ---------- */
function renderTabs() {
  $("#posTabs").innerHTML = POS.map((p) =>
    `<button class="tab" role="tab" data-pos="${p.n}" aria-selected="${p.n === state.pos}">${esc(p.name)}<small>${esc(p.sub)}</small></button>`
  ).join("");
}
function renderMeta() {
  if (!META) return;
  const p = POS[state.pos - 1];
  $("#listTitle").textContent = `${p.name} · ${RANKS[state.rank - 1]}`;
  const q = state.q.trim().toLowerCase();
  const list = metaList(state.pos, state.rank);
  const shown = list.map((x, i) => ({ ...x, rank: i + 1 })).filter((x) => !q || x.h.name.toLowerCase().includes(q));
  $("#heroList").innerHTML = shown.length
    ? shown.map(({ h, wr, pr, pick, rank }) => {
        const w = Math.max(0, Math.min(1, (wr - 0.4) / 0.2)); // bar spans 40%–60%
        return `<li><button class="row" data-hero="${h.id}">
          <span class="rk">${rank}</span>
          <img class="portrait" src="${esc(img(h.img))}" alt="" loading="lazy">
          <span class="hname">${esc(h.name)}<small>${esc(h.roles.slice(0, 3).join(" · "))}</small></span>
          <span class="metric"><span>Win rate (bar: 40% to 60%)</span><span class="bar ${wr < 0.5 ? "lo" : ""}"><i style="width:${(w * 100).toFixed(1)}%"></i></span></span>
          <span class="wr">${pct(wr)}<small>picked ${pct(pr)}</small></span>
        </button></li>`;
      }).join("")
    : `<li class="empty">No heroes match "${esc(state.q)}" in this position.</li>`;
}

/* ---------- hero sheet ---------- */
function openHero(id, note = "") {
  const h = byId[id];
  if (!h) return;
  const b = state.rank;
  const s = heroIn(h, b);
  const [pp, pw, pb] = h.pro;
  const seen = new Set();
  const phases = PHASES.map((ph) => {
    const list = (h.items[ph.key] || [])
      .map(([iid, c]) => ({ it: META.items[iid], c, iid }))
      .filter((x) => x.it && x.it.cost >= ph.min && !/recipe/i.test(x.it.name) && !seen.has(x.iid) && (ph.min < 900 || x.it.fin !== 0))
      .slice(0, ph.n);
    if (ph.key !== "start") list.forEach((x) => seen.add(x.iid));
    const max = list[0]?.c || 1;
    return list.length ? `<div class="phase"><h3>${ph.title}</h3><div class="items">${list.map((x) =>
      `<div class="item"><img src="${esc(img(x.it.img))}" alt="" loading="lazy"><span>${esc(x.it.name)}</span><span class="pop" title="Popularity"><i style="width:${((x.c / max) * 100).toFixed(0)}%"></i></span></div>`
    ).join("")}</div></div>` : "";
  }).join("");
  $("#sheetBody").innerHTML = `
    <div class="sheet-hero"><img src="${esc(img(h.img))}" alt=""><div><h2>${esc(h.name)}</h2>
    <div class="chips">${h.pos.map((n) => `<span class="chip">Pos ${n} ${esc(POS[n - 1].name)}</span>`).join("")}</div></div></div>
    ${note ? `<p>${note}</p>` : ""}
    <div class="stats">
      <div class="stat"><b>${pct(s.wr)}</b><span>win rate, ${RANKS[b - 1]}</span></div>
      <div class="stat"><b>${pct(s.pr)}</b><span>pick rate, ${RANKS[b - 1]}</span></div>
      <div class="stat"><b>${pp >= 10 ? pct(pw / pp, 0) : "–"}</b><span>${pp >= 10 ? `pro win rate (${pp} games)` : `pro games: ${pp} picks, ${pb} bans`}</span></div>
    </div>
    ${phases || "<p>No item data yet for this hero.</p>"}
    <p class="note">Bars show how often each item is bought compared with the most popular item in that phase.</p>`;
  $("#sheet").hidden = false;
  $("#sheetClose").focus();
}
function closeSheet() { $("#sheet").hidden = true; }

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
const adj = (win, games) => (win + 5) / (games + 10); // shrink small samples toward 50%
function similarity(a, b) {
  const ra = new Set(a.roles), rb = new Set(b.roles);
  const inter = [...ra].filter((r) => rb.has(r));
  const union = new Set([...ra, ...rb]).size || 1;
  return { score: inter.length / union + (a.attr === b.attr ? 0.3 : 0) + (a.attack === b.attack ? 0.2 : 0), shared: inter };
}
function guessPos(h, lane) {
  const sup = h.pos.includes(4) || h.pos.includes(5);
  const core = h.pos.some((p) => p <= 3);
  if (lane === 2) return 2;
  if (lane === 1) return core && (!sup || h.pos.includes(1)) ? 1 : 5;
  if (lane === 3) return core && (!sup || h.pos.includes(3)) ? 3 : 4;
  return h.pos[0];
}

async function analyse(e) {
  e.preventDefault();
  const id = parseId($("#pid").value);
  const out = $("#poolOut");
  if (!id) { out.innerHTML = `<div class="err">That doesn't look like a Friend ID. It's a number, usually 8 to 10 digits, shown on your Dota 2 profile.</div>`; return; }
  if (!META) { out.innerHTML = `<div class="err">Meta data is still loading. Try again in a moment.</div>`; return; }
  const days = $("#window").value;
  const ranked = $("#rankedOnly").checked;
  store.set("pid", $("#pid").value.trim());
  const filt = `?date=${days}${ranked ? "&lobby_type=7" : ""}`;
  const btn = e.submitter || $("#poolForm .btn");
  btn.disabled = true;
  out.innerHTML = `<p class="loading">Fetching your matches from OpenDota…</p>`;
  try {
    const [player, heroes, matches] = await Promise.all([
      api(`/players/${id}`),
      api(`/players/${id}/heroes${filt}`),
      api(`/players/${id}/matches${filt}&project=hero_id&project=lane_role`),
    ]);
    renderPool(player, heroes, matches, days, ranked);
  } catch (err) {
    out.innerHTML = `<div class="err">${esc(err.message)}</div>`;
  } finally { btn.disabled = false; }
}

function renderPool(player, heroes, matches, days, ranked) {
  const out = $("#poolOut");
  const prof = player?.profile;
  if (!prof) { out.innerHTML = `<div class="err">No player found with that ID. Check the number on your Dota 2 profile.</div>`; return; }
  const played = heroes.filter((x) => x.games > 0 && byId[x.hero_id]);
  const total = played.reduce((s, x) => s + x.games, 0);
  if (!total) {
    out.innerHTML = `<div class="err"><b>${esc(prof.personaname)}</b> has no public ${ranked ? "ranked " : ""}matches in this period. Turn on "Expose Public Match Data" in Dota 2 (Settings → Options → Social), play a game, then try again. You can also untick "Ranked only" or choose a longer period.</div>`;
    return;
  }
  const bracket = player.rank_tier ? Math.min(8, Math.floor(player.rank_tier / 10)) : state.rank;
  const rankLabel = player.rank_tier ? `${RANKS[bracket - 1]} ${player.rank_tier % 10 || ""}`.trim() : "Unranked (using " + RANKS[bracket - 1] + " meta)";

  // positions played
  const posCount = [0, 0, 0, 0, 0];
  for (const m of matches) { const h = byId[m.hero_id]; if (h) posCount[guessPos(h, m.lane_role) - 1]++; }
  const posTotal = posCount.reduce((a, b) => a + b, 0) || 1;
  const mains = posCount.map((c, i) => ({ n: i + 1, share: c / posTotal })).sort((a, b) => b.share - a.share).filter((p, i) => i === 0 || p.share >= 0.2).slice(0, 2);

  const rows = played.map((x) => {
    const h = byId[x.hero_id];
    return { h, games: x.games, win: x.win, wr: x.win / x.games, a: adj(x.win, x.games), meta: heroIn(h, bracket) };
  });
  const best = rows.filter((r) => r.games >= 5 && r.a >= 0.5).sort((a, b) => b.a - a.a).slice(0, 6);
  const weak = rows.filter((r) => r.games >= 8 && r.wr < 0.46).sort((a, b) => a.a - b.a).slice(0, 5);
  const anchors = (best.length ? best : rows.sort((a, b) => b.games - a.games)).slice(0, 5);
  const playedSet = new Map(rows.map((r) => [r.h.id, r.games]));

  const suggestions = mains.map((p) => {
    const picks = metaList(p.n, bracket)
      .filter((x) => (playedSet.get(x.h.id) || 0) < 3)
      .map((x) => {
        let sim = { score: 0, shared: [] }, like = null;
        for (const a of anchors) { const s = similarity(x.h, a.h); if (s.score > sim.score) { sim = s; like = a.h; } }
        return { ...x, like, shared: sim.shared, score: x.wr + sim.score * 0.02 };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 4);
    return { p, picks };
  });

  const metaTag = (m) => m.pr < MIN_PICK_RATE ? "rarely picked" : m.wr >= 0.52 ? "strong in the meta" : m.wr >= 0.49 ? "fine in the meta" : "weak in the meta";
  const li = (h, title, sub, num, numSub, note) =>
    `<li><button data-hero="${h.id}" data-note="${esc(note || "")}"><img src="${esc(img(h.img))}" alt="" loading="lazy"><span><b>${esc(title)}</b><small>${sub}</small></span><span class="num">${num}<small>${numSub}</small></span></button></li>`;

  const mainNames = mains.map((p) => POS[p.n - 1].name).join(" and ");
  const top = best[0], drop = weak[0];
  const verdict = [
    `You mostly play <b>${esc(mainNames)}</b>.`,
    top ? `Your best hero is <b>${esc(top.h.name)}</b> (${pct(top.wr, 0)} over ${top.games} games), ${metaTag(top.meta)} at your rank.` : "",
    drop ? `<b>${esc(drop.h.name)}</b> is costing you games (${pct(drop.wr, 0)} over ${drop.games}).` : "",
    suggestions[0]?.picks[0] ? `Try <b>${esc(suggestions[0].picks[0].h.name)}</b> next.` : "",
  ].filter(Boolean).join(" ");

  out.innerHTML = `
    <div class="summary">
      <img src="${esc(prof.avatarfull || "")}" alt="">
      <div>
        <h2>${esc(prof.personaname)}</h2>
        <p>${esc(rankLabel)} · ${total} ${ranked ? "ranked " : ""}games in the last ${days === "365" ? "12" : days === "180" ? "6" : "3"} months · ${played.length} heroes</p>
        <p class="verdict">${verdict}</p>
        <div class="posbars">${posCount.map((c, i) => `<div class="posbar"><span>${esc(POS[i].name)}</span><span class="bar"><i style="width:${((c / posTotal) * 100).toFixed(0)}%"></i></span><span>${pct(c / posTotal, 0)}</span></div>`).join("")}</div>
      </div>
    </div>
    <div class="cols">
      <div class="card"><h2>Keep playing</h2><p>Your most reliable heroes (at least 5 games), with how they're doing in the ${esc(RANKS[bracket - 1])} meta.</p>
        <ul class="mini">${best.length ? best.map((r) => li(r.h, r.h.name, `<span class="chip ${r.meta.wr >= 0.5 ? "good" : "bad"}">${metaTag(r.meta)}</span>`, pct(r.wr, 0), `${r.games} games`)).join("") : `<li class="empty">No hero has 5+ games with a winning record yet.</li>`}</ul></div>
      <div class="card"><h2>Consider dropping</h2><p>Heroes with 8+ games and under 46% wins. Replace them, or check the build: you may be buying differently from winning players.</p>
        <ul class="mini">${weak.length ? weak.map((r) => li(r.h, r.h.name, `Meta win rate ${pct(r.meta.wr)} · ${metaTag(r.meta)}`, pct(r.wr, 0), `${r.games} games`, `You win ${pct(r.wr, 0)} of your games on this hero. Compare your usual items with these.`)).join("") : `<li class="empty">Nothing to drop. No hero with 8+ games is below 46%.</li>`}</ul></div>
      <div class="card suggest"><h2>Try next</h2><p>Strong ${esc(RANKS[bracket - 1])} meta heroes in your main positions that you've barely played, closest to your best heroes first.</p>
        ${suggestions.map((s) => `<h3>${esc(POS[s.p.n - 1].name)}</h3><ul class="mini">${s.picks.map((x) => li(x.h, x.h.name, x.like && x.shared.length ? `Like your ${esc(x.like.name)}: ${esc(x.shared.slice(0, 2).join(", "))}` : esc(x.h.roles.slice(0, 2).join(", ")), pct(x.wr), "meta win rate", x.like ? `Suggested because it plays like your ${esc(x.like.name)}.` : "")).join("")}</ul>`).join("")}
      </div>
    </div>
    <p class="note">Positions are estimated from the lane you played and the hero. Your win rates are adjusted toward 50% when you have few games.</p>`;
}

/* ---------- draft helper ---------- */
const draft = { pos: state.pos, enemy: [], ally: [], side: "enemy", q: "" };
let MU = null, muIx = {}, muBase = [], muLoading = null, COUNTERS = null;
function loadMU() {
  if (muLoading) return muLoading;
  fetch("data/counters.json").then((r) => r.json()).then((d) => { COUNTERS = d.threats; renderDraft(); }).catch(() => {});
  muLoading = fetch("data/matchups.json")
    .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then((d) => {
      MU = d;
      d.ids.forEach((id, i) => (muIx[id] = i));
      muBase = d.g.map((row, i) => { const g = row.reduce((a, b) => a + b, 0); return g ? d.w[i].reduce((a, b) => a + b, 0) / g : 0.5; });
      $("#muStamp").textContent = `Matchups from ${d.matches.toLocaleString()} ranked games · updated ${new Date(d.generated).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`;
      renderDraft();
    })
    .catch(() => { muLoading = null; $("#muStamp").textContent = "Couldn't load matchup data. Refresh the page to try again."; });
  return muLoading;
}
// How much better hero a does against b than their overall win rates predict, scaled down for small samples.
function edge(a, b) {
  const i = muIx[a], j = muIx[b];
  if (i === undefined || j === undefined) return 0;
  const g = MU.g[i][j];
  if (!g) return 0;
  const raw = MU.w[i][j] / g - (muBase[i] - muBase[j] + 0.5);
  return raw * (g / (g + 300));
}
function renderDraftTabs() {
  $("#draftPos").innerHTML = POS.map((p) =>
    `<button class="tab" role="tab" data-dpos="${p.n}" aria-selected="${p.n === draft.pos}">${esc(p.name)}<small>${esc(p.sub)}</small></button>`
  ).join("");
}
function renderSlots() {
  const slot = (id, side) => {
    const h = id && byId[id];
    return h
      ? `<button class="slot filled" data-remove="${side}:${h.id}" aria-label="Remove ${esc(h.name)}"><img src="${esc(img(h.img))}" alt=""><span>${esc(h.name)}</span></button>`
      : `<div class="slot" aria-hidden="true"></div>`;
  };
  $("#enemySlots").innerHTML = [0, 1, 2, 3, 4].map((i) => slot(draft.enemy[i], "enemy")).join("");
  $("#allySlots").innerHTML = [0, 1, 2, 3].map((i) => slot(draft.ally[i], "ally")).join("") + `<div class="slot" style="border-color:var(--red)" title="You"></div>`;
}
function renderPicker() {
  if (!META) return;
  const q = draft.q.trim().toLowerCase();
  const taken = new Set([...draft.enemy, ...draft.ally]);
  const list = META.heroes.filter((h) => !q || h.name.toLowerCase().includes(q) || (h.name.match(/\b\w/g) || []).join("").toLowerCase() === q);
  $("#pickGrid").innerHTML = list.length
    ? list.map((h) => `<button class="pick${taken.has(h.id) ? " taken" : ""}" data-pick="${h.id}"${taken.has(h.id) ? ' aria-disabled="true"' : ""}><img src="${esc(img(h.img))}" alt="" loading="lazy">${esc(h.name)}</button>`).join("")
    : `<p class="empty" style="grid-column:1/-1">No hero called "${esc(draft.q)}".</p>`;
}
function renderDraft() {
  renderSlots();
  renderPicker();
  const out = $("#draftOut");
  if (!META) return;
  const p = POS[draft.pos - 1];
  const b = state.rank;
  if (!MU) { out.innerHTML = `<p class="loading">Loading matchup data…</p>`; return; }
  const taken = new Set([...draft.enemy, ...draft.ally]);
  const cands = metaList(draft.pos, b).filter((x) => !taken.has(x.h.id)).map((x) => {
    const edges = draft.enemy.map((e) => ({ e, v: edge(x.h.id, e) }));
    const total = edges.reduce((s2, x2) => s2 + x2.v, 0);
    return { ...x, edges, total, score: x.wr + total };
  }).sort((a, c) => c.score - a.score);
  const row = (x) => {
    const chips = x.edges.slice().sort((a, c) => Math.abs(c.v) - Math.abs(a.v)).map(({ e, v }) =>
      `<span class="edge ${v >= 0.005 ? "good" : v <= -0.005 ? "bad" : ""}">${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(1)} vs ${esc(byId[e].name)}</span>`).join("");
    return `<li><button data-hero="${x.h.id}"><img src="${esc(img(x.h.img))}" alt="" loading="lazy"><span><b>${esc(x.h.name)}</b>${chips ? `<span class="edges">${chips}</span>` : `<small>${esc(x.h.roles.slice(0, 3).join(" · "))}</small>`}</span><span class="num">${pct(x.score)}<small>${draft.enemy.length ? "expected" : "win rate"}</small></span></button></li>`;
  };
  const best = cands.slice(0, 8);
  const worst = draft.enemy.length ? cands.slice().sort((a, c) => a.total - c.total).slice(0, 3) : [];
  out.innerHTML = `
    <h2>Best ${esc(p.name)} picks</h2>
    <p class="note">${draft.enemy.length
      ? `Against ${draft.enemy.map((e) => esc(byId[e].name)).join(", ")} at ${esc(RANKS[b - 1])}. Expected win rate is the hero's win rate at your rank plus its matchup edge against each enemy, in percentage points.`
      : `Add enemy heroes to see counter-picks. Until then, these are the strongest ${esc(p.name.toLowerCase())} heroes at ${esc(RANKS[b - 1])}.`}</p>
    <ul class="mini">${best.map(row).join("") || `<li class="empty">No heroes left for this position.</li>`}</ul>
    ${worst.length ? `<h3>Avoid</h3><ul class="mini">${worst.map(row).join("")}</ul>` : ""}
    ${counterItems()}`;
}
// Items worth buying against the enemy lineup, for the chosen position.
function counterItems() {
  if (!COUNTERS || !draft.enemy.length) return "";
  const role = draft.pos <= 2 ? "core" : draft.pos === 3 ? "off" : "sup";
  const itemByName = {};
  for (const it of Object.values(META.items)) itemByName[it.name] = it;
  const hits = COUNTERS
    .map((t) => ({ t, foes: draft.enemy.map((e) => byId[e]).filter((h) => t.heroes.includes(h.name)) }))
    .filter((x) => x.foes.length && x.t[role].length)
    .sort((a, b) => b.foes.length - a.foes.length)
    .slice(0, 5);
  if (!hits.length) return `<h3>Items for this matchup</h3><p class="note">Nothing in their lineup needs a special item yet. Stick to the standard build.</p>`;
  const rows = hits.map(({ t, foes }) => `<li class="threat">
      <div class="titems">${t[role].slice(0, 3).map((n) => { const it = itemByName[n];
        return `<span class="titem" title="${esc(n)}">${it ? `<img src="${esc(img(it.img))}" alt="" loading="lazy">` : ""}<span>${esc(n)}</span></span>`; }).join("")}</div>
      <div><b>${esc(t.label)}</b>: ${foes.map((h) => esc(h.name)).join(", ")}<small>${esc(t[role + "Why"] || t.why)}</small></div>
    </li>`).join("");
  return `<h3>Items for this matchup</h3>
    <p class="note">What a ${esc(POS[draft.pos - 1].name.toLowerCase())} should consider buying against this lineup, most important first.</p>
    <ul class="threats">${rows}</ul>`;
}
function addPick(id) {
  const list = draft[draft.side];
  const max = draft.side === "enemy" ? 5 : 4;
  if (draft.enemy.includes(id) || draft.ally.includes(id) || list.length >= max) return;
  list.push(id);
  if (draft.side === "enemy" && draft.enemy.length === 5 && draft.ally.length < 4) setSide("ally");
  draft.q = ""; $("#pickSearch").value = "";
  renderDraft();
}
function setSide(side) {
  draft.side = side;
  document.querySelectorAll(".seg button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.side === side)));
}

/* ---------- routing and events ---------- */
function route() {
  const v = ["meta", "pool", "draft", "about"].includes(location.hash.slice(1)) ? location.hash.slice(1) : "meta";
  document.querySelectorAll(".view").forEach((s) => (s.hidden = s.id !== "view-" + v));
  document.querySelectorAll("nav a").forEach((a) => (a.dataset.view === v ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  closeSheet();
  if (v === "draft") { loadMU(); renderDraft(); }
}

$("#rank").innerHTML = RANKS.map((r, i) => `<option value="${i + 1}"${i + 1 === state.rank ? " selected" : ""}>${r}</option>`).join("");
renderTabs();
$("#posTabs").addEventListener("click", (e) => {
  const t = e.target.closest("[data-pos]"); if (!t) return;
  state.pos = Number(t.dataset.pos); store.set("pos", state.pos); renderTabs(); renderMeta();
});
$("#rank").addEventListener("change", (e) => { state.rank = Number(e.target.value); store.set("rank", state.rank); renderMeta(); });
$("#search").addEventListener("input", (e) => { state.q = e.target.value; renderMeta(); });
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-hero]"); if (t) openHero(Number(t.dataset.hero), t.dataset.note || "");
});
$("#sheet").addEventListener("click", (e) => { if (e.target.id === "sheet") closeSheet(); });
$("#sheetClose").addEventListener("click", closeSheet);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheet(); });
$("#poolForm").addEventListener("submit", analyse);
$("#draftRank").innerHTML = $("#rank").innerHTML;
renderDraftTabs();
$("#draftPos").addEventListener("click", (e) => {
  const t = e.target.closest("[data-dpos]"); if (!t) return;
  draft.pos = Number(t.dataset.dpos); renderDraftTabs(); renderDraft();
});
$("#draftRank").addEventListener("change", (e) => { state.rank = Number(e.target.value); $("#rank").value = e.target.value; store.set("rank", state.rank); renderMeta(); renderDraft(); });
$("#rank").addEventListener("change", (e) => { $("#draftRank").value = e.target.value; });
$("#pickGrid").addEventListener("click", (e) => { const t = e.target.closest("[data-pick]"); if (t) addPick(Number(t.dataset.pick)); });
$("#pickSearch").addEventListener("input", (e) => { draft.q = e.target.value; renderPicker(); });
$("#pickSearch").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  const first = $("#pickGrid .pick:not(.taken)"); if (first) addPick(Number(first.dataset.pick));
});
document.querySelector(".seg").addEventListener("click", (e) => { const t = e.target.closest("[data-side]"); if (t) setSide(t.dataset.side); });
document.querySelector(".board").addEventListener("click", (e) => {
  const t = e.target.closest("[data-remove]"); if (!t) return;
  const [side, id] = t.dataset.remove.split(":");
  draft[side] = draft[side].filter((x) => x !== Number(id));
  renderDraft();
});
$("#draftReset").addEventListener("click", () => { draft.enemy = []; draft.ally = []; setSide("enemy"); renderDraft(); });
$("#pid").value = store.get("pid", "");
window.addEventListener("hashchange", route);
route();

fetch("data/meta.json")
  .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
  .then((d) => {
    META = d;
    byId = Object.fromEntries(d.heroes.map((h) => [h.id, h]));
    totals = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => d.heroes.reduce((s, h) => s + h.br[i][0], 0) / 10);
    const when = new Date(d.generated);
    $("#stamp").textContent = `Patch ${d.patch} · ${d.heroes.length} heroes · updated ${when.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`;
    renderMeta();
    if (location.hash === "#draft") renderDraft();
  })
  .catch(() => { $("#stamp").textContent = "Couldn't load meta data. Refresh the page to try again."; });
}
