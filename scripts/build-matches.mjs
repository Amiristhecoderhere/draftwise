// Builds data/matches.json: recent example wins and losses for every hero and role.
// Finds recent public ranked games (Legend and above) with the OpenDota explorer, then reads
// each player's position, KDA, net worth and items from STRATZ (needs STRATZ_TOKEN).
// Run: STRATZ_TOKEN=... node scripts/build-matches.mjs   (~3 minutes)
import { writeFile, readFile, mkdir } from "node:fs/promises";

const EXPLORER = "https://api.opendota.com/api/explorer?sql=";
const STRATZ = "https://api.stratz.com/graphql";
const TOKEN = process.env.STRATZ_TOKEN;
if (!TOKEN) { console.error("Set STRATZ_TOKEN (free at https://stratz.com/api)."); process.exit(1); }

const MIN_RANK = 50;        // OpenDota rank tier: 50 = Legend 0
const BASE_MATCHES = 1000;  // most recent games fetched for everyone
const PER_SIDE = 5;         // wins and losses kept per hero and role
const WANT_PER_HERO = 4;    // top up heroes with fewer wins or losses than this
const BATCH = 10;           // match ids per STRATZ request
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function sql(q) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(EXPLORER + encodeURIComponent(q));
      const b = await r.json();
      if (r.ok && !b.err) return b.rows;
      throw new Error(b.err || `HTTP ${r.status}`);
    } catch (e) { if (i >= 4) throw e; await sleep(4000 * i); }
  }
}
async function gql(query) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(STRATZ, { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": "STRATZ_API", Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ query }) });
      const text = await r.text();
      const ipWait = text.match(/frees up in (\d+) minute/);
      if (r.status === 403 && ipWait && i < 4) { console.log(`\nSTRATZ IP limit reached; waiting ${Number(ipWait[1]) + 1} min…`); await sleep((Number(ipWait[1]) + 1) * 60000); continue; }
      if (!r.ok) throw new Error(`HTTP ${r.status}: ${text.slice(0, 200)}`);
      const body = JSON.parse(text);
      if (body.errors?.length && !body.data) throw new Error(body.errors[0].message);
      return body.data;
    } catch (e) { if (i >= 4) throw new Error(`STRATZ: ${e.message}`); await sleep(5000 * i); }
  }
}

// 1. recent Legend+ ranked All Pick games, with both lineups and the winner
const [{ m: maxId }] = await sql("SELECT max(match_id) m FROM public_matches");
const candidates = [];
let hi = Number(maxId);
for (let c = 0; c < 6 && candidates.length < 30000; c++) {
  const rows = await sql(`SELECT match_id, radiant_win, radiant_team, dire_team, avg_rank_tier FROM public_matches WHERE match_id > ${hi - 400000} AND match_id <= ${hi} AND lobby_type = 7 AND game_mode = 22 AND avg_rank_tier >= ${MIN_RANK} ORDER BY match_id DESC`);
  candidates.push(...rows.filter((r) => r.radiant_team?.length === 5 && r.dire_team?.length === 5));
  hi -= 400000;
  await sleep(1100);
}
console.log(`${candidates.length} candidate games`);

// 2. choose games: the most recent ones, then extra games for heroes short of wins or losses
const chosen = new Set(candidates.slice(0, BASE_MATCHES).map((r) => r.match_id));
const tally = {}; // heroId -> [wins, losses] among chosen games
const count = (r) => {
  for (const h of r.radiant_team) (tally[h] ||= [0, 0])[r.radiant_win ? 0 : 1]++;
  for (const h of r.dire_team) (tally[h] ||= [0, 0])[r.radiant_win ? 1 : 0]++;
};
candidates.filter((r) => chosen.has(r.match_id)).forEach(count);
for (const r of candidates.slice(BASE_MATCHES)) {
  if (chosen.size >= BASE_MATCHES * 1.6) break;
  const needs = [...r.radiant_team.map((h) => [h, r.radiant_win]), ...r.dire_team.map((h) => [h, !r.radiant_win])]
    .some(([h, won]) => (tally[h]?.[won ? 0 : 1] || 0) < WANT_PER_HERO);
  if (needs) { chosen.add(r.match_id); count(r); }
}
const ids = [...chosen];
console.log(`fetching details for ${ids.length} games`);

// 3. details from STRATZ
const matches = {};
for (let i = 0; i < ids.length; i += BATCH) {
  const batch = ids.slice(i, i + BATCH);
  const d = await gql(`{ matches(ids:[${batch.join(",")}]) { id didRadiantWin durationSeconds startDateTime rank players { heroId isRadiant position kills deaths assists networth level item0Id item1Id item2Id item3Id item4Id item5Id neutral0Id } } }`);
  for (const m of d?.matches || []) {
    if (!m || !m.players?.length) continue;
    matches[m.id] = m;
  }
  process.stdout.write(`\r${Math.min(i + BATCH, ids.length)}/${ids.length} games`);
  await sleep(900);
}

// 4. per hero and role: newest wins and losses
const tier = Object.fromEntries(candidates.map((r) => [r.match_id, r.avg_rank_tier]));
const byHero = {};
const used = new Set();
const sorted = Object.values(matches).sort((a, b) => b.startDateTime - a.startDateTime);
for (const m of sorted) {
  for (const p of m.players) {
    const pos = Number(String(p.position || "").replace("POSITION_", ""));
    if (!(pos >= 1 && pos <= 5)) continue;
    const won = p.isRadiant === m.didRadiantWin;
    const slot = ((byHero[p.heroId] ||= {})[pos] ||= [[], []]);
    const side = slot[won ? 0 : 1];
    if (side.length < PER_SIDE) { side.push(m.id); used.add(m.id); }
  }
}
const out = {};
for (const id of used) {
  const m = matches[id];
  out[id] = {
    rw: m.didRadiantWin ? 1 : 0,
    d: m.durationSeconds,
    t: m.startDateTime,
    r: tier[id] || null,
    p: m.players.map((p) => [
      p.heroId, p.isRadiant ? 1 : 0, Number(String(p.position || "").replace("POSITION_", "")) || 0,
      p.kills, p.deaths, p.assists, p.networth || 0, p.level || 0,
      [p.item0Id, p.item1Id, p.item2Id, p.item3Id, p.item4Id, p.item5Id].map((x) => x || 0), p.neutral0Id || 0,
    ]),
  };
}

// item pictures used in these games, added to meta.json's item list
const metaPath = new URL("../data/meta.json", import.meta.url);
const meta = JSON.parse(await readFile(metaPath, "utf8"));
const missing = new Set();
for (const m of Object.values(out)) for (const p of m.p) for (const it of [...p[8], p[9]]) if (it && !meta.items[it]) missing.add(it);
if (missing.size) {
  const r = await fetch("https://api.opendota.com/api/constants/items");
  const c = await r.json();
  for (const it of Object.values(c)) if (missing.has(it.id)) meta.items[it.id] = { name: it.dname || it.id, img: it.img, cost: it.cost || 0 };
  await writeFile(metaPath, JSON.stringify(meta));
}

await mkdir(new URL("../data/", import.meta.url), { recursive: true });
await writeFile(new URL("../data/matches.json", import.meta.url), JSON.stringify({ generated: new Date().toISOString(), heroes: byHero, matches: out }));
const roles = Object.values(byHero).reduce((s, h) => s + Object.keys(h).length, 0);
console.log(`\nWrote data/matches.json: ${used.size} games, examples for ${Object.keys(byHero).length} heroes / ${roles} hero-roles`);
