// Builds data/matches.json: recent example wins and losses for every hero and role.
// STRATZ "guides" are recent high-rank games (mostly Divine/Immortal) it has fully analysed, listed under
// the winning hero. Each also has 5 losing players with full details, so collecting the guide games of
// every hero and position gives both wins and losses for everyone. Needs STRATZ_TOKEN.
// Run: STRATZ_TOKEN=... node scripts/build-matches.mjs   (~5 minutes)
import { writeFile, readFile, mkdir } from "node:fs/promises";

const STRATZ = "https://api.stratz.com/graphql";
const TOKEN = process.env.STRATZ_TOKEN;
if (!TOKEN) { console.error("Set STRATZ_TOKEN (free at https://stratz.com/api)."); process.exit(1); }
const PER_SIDE = 5; // wins and losses kept per hero and role
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function gql(query) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(STRATZ, { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": "STRATZ_API", Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ query }) });
      const text = await r.text();
      const ipWait = text.match(/frees up in (\d+) minute/);
      if (r.status === 403 && ipWait && i < 4) { console.log(`\nSTRATZ IP limit reached; waiting ${Number(ipWait[1]) + 1} min…`); await sleep((Number(ipWait[1]) + 1) * 60000); continue; }
      if (!r.ok) throw new Error(`HTTP ${r.status}: ${text.slice(0, 200)}`);
      const body = JSON.parse(text);
      if (body.errors?.length) { const err = new Error(body.errors[0].message); err.fatal = true; throw err; }
      return body.data;
    } catch (e) { if (e.fatal || i >= 8) throw new Error(`STRATZ: ${e.message}`); await sleep(Math.min(60000, 5000 * 2 ** (i - 1))); }
  }
}

const meta = JSON.parse(await readFile(new URL("../data/meta.json", import.meta.url), "utf8"));
const MATCH_FIELDS = "id didRadiantWin durationSeconds startDateTime rank players { heroId isRadiant position kills deaths assists networth level item0Id item1Id item2Id item3Id item4Id item5Id neutral0Id }";
const matches = {};
let n = 0, skipped = 0;
for (const h of meta.heroes) {
  n++;
  // STRATZ caps query complexity, so at most two positions per request
  for (const group of [[1, 2], [3, 4], [5]]) {
    const fields = group.map((p) => `p${p}: guide(heroId:${h.id}, positionId:POSITION_${p}, take:10) { guides { match { ${MATCH_FIELDS} } } }`).join(" ");
    let d;
    try { d = await gql(`{ heroStats { ${fields} } }`); }
    catch (e) { console.log(`\n${h.name} positions ${group.join(",")} skipped: ${e.message}`); skipped++; continue; } // one bad game on STRATZ's side shouldn't stop the whole update
    for (const list of Object.values(d.heroStats || {})) for (const g of list || []) for (const x of g.guides || []) {
      const m = x.match;
      if (m?.players?.length === 10) matches[m.id] = m;
    }
    await sleep(250);
  }
  process.stdout.write(`\r${n}/${meta.heroes.length} heroes · ${Object.keys(matches).length} games`);
}
if (Object.keys(matches).length < 100) throw new Error(`Only ${Object.keys(matches).length} games found; not overwriting data/matches.json`);

// 4. per hero and role: newest wins and losses
const shown = Object.fromEntries(meta.heroes.map((h) => [h.id, new Set(Object.keys(h.p).map(Number))]));
const byHero = {};
const used = new Set();
const sorted = Object.values(matches).sort((a, b) => b.startDateTime - a.startDateTime);
for (const m of sorted) {
  for (const p of m.players) {
    const pos = Number(String(p.position || "").replace("POSITION_", ""));
    if (!(pos >= 1 && pos <= 5)) continue;
    if (!shown[p.heroId]?.has(pos)) continue; // only roles the site lists for this hero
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
    r: m.rank || null,
    p: m.players.map((p) => [
      p.heroId, p.isRadiant ? 1 : 0, Number(String(p.position || "").replace("POSITION_", "")) || 0,
      p.kills, p.deaths, p.assists, p.networth || 0, p.level || 0,
      [p.item0Id, p.item1Id, p.item2Id, p.item3Id, p.item4Id, p.item5Id].map((x) => x || 0), p.neutral0Id || 0,
    ]),
  };
}

// item pictures used in these games, added to meta.json's item list
const metaPath = new URL("../data/meta.json", import.meta.url);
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
