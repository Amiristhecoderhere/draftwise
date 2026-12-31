// Builds data/lanes.json: how each hero's lane goes against each enemy hero, per role (STRATZ lane outcomes:
// won, drawn or lost the lane, and stomps). Keeps each hero-role's overall lane record and its easiest and
// hardest lane opponents in data/lanes.json, and the record against every enemy in data/lanevs.json (for the
// "Playing against" section). Needs STRATZ_TOKEN and data/meta.json. Run: STRATZ_TOKEN=... node scripts/build-lanes.mjs
import { writeFile, readFile } from "node:fs/promises";

const STRATZ = "https://api.stratz.com/graphql";
const TOKEN = process.env.STRATZ_TOKEN;
if (!TOKEN) { console.error("Set STRATZ_TOKEN (free at https://stratz.com/api)."); process.exit(1); }
const MIN_GAMES = 40; // lane games against an enemy before it can be listed
const K = 30;         // small samples are pulled toward the hero's overall lane result, as if they had this many extra games
const KEEP = 6;       // easiest and hardest opponents kept per hero-role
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
const heroes = {}, vs = {};
let n = 0, skipped = 0;
for (const h of meta.heroes) {
  n++;
  const fields = h.pos.map((p) => `p${p}: laneOutcome(heroId:${h.id}, isWith:false, positionIds:[POSITION_${p}]) { heroId2 winCount lossCount drawCount matchCount stompWinCount stompLossCount }`).join(" ");
  let d;
  try { d = await gql(`{ heroStats { ${fields} } }`); }
  catch (e) { console.log(`\n${h.name} skipped: ${e.message}`); skipped++; continue; } // one failure shouldn't stop the update
  for (const p of h.pos) {
    const rows = (d.heroStats?.[`p${p}`] || []).filter((r) => r.heroId2 !== h.id);
    const t = rows.reduce((a, r) => [a[0] + r.matchCount, a[1] + r.winCount, a[2] + r.lossCount, a[3] + r.drawCount, a[4] + (r.stompWinCount || 0), a[5] + (r.stompLossCount || 0)], [0, 0, 0, 0, 0, 0]);
    if (!t[0]) continue;
    const base = (t[1] + t[3] / 2) / t[0]; // a draw counts as half a win
    const scored = rows.filter((r) => r.matchCount >= MIN_GAMES).map((r) => ({
      r, s: (r.winCount + r.drawCount / 2 + K * base) / (r.matchCount + K) - base,
    }));
    const row = ({ r }) => [r.heroId2, r.matchCount, r.winCount, r.lossCount, r.drawCount, r.stompWinCount || 0, r.stompLossCount || 0];
    const easy = scored.filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, KEEP).map(row);
    const hard = scored.filter((x) => x.s < 0).sort((a, b) => a.s - b.s).slice(0, KEEP).map(row);
    (heroes[h.id] ||= {})[p] = { t, easy, hard };
    // every enemy met in lane at least 20 times, flat: enemyId, games, won, lost, stomped
    (vs[h.id] ||= {})[p] = rows.filter((r) => r.matchCount >= 20).flatMap((r) => [r.heroId2, r.matchCount, r.winCount, r.lossCount, r.stompLossCount || 0]);
  }
  process.stdout.write(`\r${n}/${meta.heroes.length} heroes`);
  await sleep(300);
}
if (Object.keys(heroes).length < 50) throw new Error(`Only ${Object.keys(heroes).length} heroes had lane data; not overwriting data/lanes.json`);
await writeFile(new URL("../data/lanes.json", import.meta.url), JSON.stringify({ generated: new Date().toISOString(), heroes }));
await writeFile(new URL("../data/lanevs.json", import.meta.url), JSON.stringify({ generated: new Date().toISOString(), heroes: vs }));
console.log(`\nWrote data/lanes.json: ${Object.keys(heroes).length} heroes${skipped ? `, ${skipped} skipped` : ""}`);
