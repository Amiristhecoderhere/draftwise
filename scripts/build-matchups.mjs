// Builds data/matchups.json: how every hero does against every other hero in recent public ranked games.
// Uses the OpenDota explorer (public_matches table). Run: node scripts/build-matchups.mjs   (~1 minute)
import { writeFile, mkdir } from "node:fs/promises";

const API = "https://api.opendota.com/api/explorer?sql=";
const TARGET_MATCHES = 1_000_000; // ranked All Pick games to count
const CHUNK = 400_000; // match ids per query (about 28k ranked games)
const MAX_CHUNKS = 60;
const MIN_MATCHES = 300_000; // enough for stable matchups if OpenDota stops answering early
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function sql(query, tries = 6) {
  for (let i = 1; i <= tries; i++) {
    try {
      const res = await fetch(API + encodeURIComponent(query));
      const body = await res.json();
      if (res.ok && !body.err) return body.rows;
      throw new Error(body.err || `HTTP ${res.status}`);
    } catch (e) {
      if (i === tries) throw e;
      await sleep(Math.min(60000, 5000 * 2 ** (i - 1))); // longer waits ride out OpenDota's rate limit (429)
    }
  }
}

const [{ m: maxId }] = await sql("SELECT max(match_id) m FROM public_matches");
const games = new Map(); // "a,b" -> [games, wins of a against b]
const heroIds = new Set();
let matches = 0;
let hi = Number(maxId);

for (let c = 0; c < MAX_CHUNKS && matches < TARGET_MATCHES; c++) {
  const lo = hi - CHUNK;
  let rows;
  try {
    rows = await sql(
      `SELECT radiant_win, radiant_team, dire_team FROM public_matches WHERE match_id > ${lo} AND match_id <= ${hi} AND lobby_type = 7 AND game_mode = 22`
    );
  } catch (e) {
    // still rate limited after the retries: keep what we have if the sample is already large
    if (matches < MIN_MATCHES) throw e;
    console.log(`\nStopping early (${e.message}); using ${matches.toLocaleString()} games`);
    break;
  }
  for (const { radiant_win: rw, radiant_team: rad, dire_team: dire } of rows) {
    if (!Array.isArray(rad) || !Array.isArray(dire) || rad.length !== 5 || dire.length !== 5) continue;
    matches++;
    for (const a of rad) {
      heroIds.add(a);
      for (const b of dire) {
        heroIds.add(b);
        const ab = games.get(`${a},${b}`) || [0, 0];
        const ba = games.get(`${b},${a}`) || [0, 0];
        ab[0]++; ba[0]++;
        if (rw) ab[1]++; else ba[1]++;
        games.set(`${a},${b}`, ab);
        games.set(`${b},${a}`, ba);
      }
    }
  }
  process.stdout.write(`\r${matches.toLocaleString()} ranked games counted`);
  hi = lo;
  await sleep(1100);
}

const ids = [...heroIds].sort((x, y) => x - y);
const g = ids.map((a) => ids.map((b) => (games.get(`${a},${b}`) || [0])[0]));
const w = ids.map((a) => ids.map((b) => (games.get(`${a},${b}`) || [0, 0])[1]));

await mkdir(new URL("../data/", import.meta.url), { recursive: true });
await writeFile(
  new URL("../data/matchups.json", import.meta.url),
  JSON.stringify({ generated: new Date().toISOString(), matches, ids, g, w })
);
console.log(`\nWrote data/matchups.json: ${matches} games, ${ids.length} heroes`);
