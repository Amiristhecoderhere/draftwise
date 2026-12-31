// Builds data/meta.json: per-hero, per-position win rates, item builds and skill builds.
// Sources: STRATZ GraphQL API (needs a free token in STRATZ_TOKEN) and the OpenDota API.
// Run: STRATZ_TOKEN=... node scripts/build-data.mjs   (~3 minutes)
import { writeFile, readFile, mkdir } from "node:fs/promises";

const OD = "https://api.opendota.com/api";
const STRATZ = "https://api.stratz.com/graphql";
const TOKEN = process.env.STRATZ_TOKEN;
if (!TOKEN) { console.error("Set STRATZ_TOKEN (free at https://stratz.com/api)."); process.exit(1); }

const BRACKETS = ["HERALD_GUARDIAN", "CRUSADER_ARCHON", "LEGEND_ANCIENT", "DIVINE_IMMORTAL"];
const POSITIONS = [1, 2, 3, 4, 5];
const MIN_SHARE = 0.07;  // a position must be at least 7% of a hero's games…
const MIN_GAMES = 400;   // …and have at least this many games this week
const TALENT_LEVELS = [10, 15, 20, 25];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function od(path) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(OD + path);
      if (r.ok) return await r.json();
      throw new Error(`HTTP ${r.status}`);
    } catch (e) {
      if (i >= 4) throw new Error(`OpenDota ${path}: ${e.message}`);
      await sleep(3000 * i);
    }
  }
}
async function gql(query) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(STRATZ, {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": "STRATZ_API", Authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ query }),
      });
      const text = await r.text();
      // STRATZ allows one key on at most 2 IP addresses per 15 minutes: wait for a slot instead of failing.
      const ipWait = text.match(/frees up in (\d+) minute/);
      if (r.status === 403 && ipWait && i < 4) {
        const mins = Number(ipWait[1]) + 1;
        console.log(`\nSTRATZ IP limit reached; waiting ${mins} min…`);
        await sleep(mins * 60000);
        continue;
      }
      if (!r.ok) throw new Error(`HTTP ${r.status}: ${text.slice(0, 200)}`);
      const body = JSON.parse(text);
      if (body.errors?.length) throw new Error(body.errors[0].message);
      return body.data;
    } catch (e) {
      if (i >= 8) throw new Error(`STRATZ: ${e.message}`); // ~4 min of retries rides out short outages (503s)
      await sleep(Math.min(60000, 5000 * 2 ** (i - 1)));
    }
  }
}

// ---------- items ----------
const FINISHED_BASICS = new Set(["Blink Dagger", "Aghanim's Blessing", "Gem of True Sight", "Shadow Amulet", "Boots of Speed", "Magic Wand"]);
// consumables and wards say nothing about which items win games
const NOT_BEST = new Set(["Town Portal Scroll", "Observer Ward", "Sentry Ward", "Smoke of Deceit", "Dust of Appearance", "Tango", "Healing Salve", "Clarity", "Enchanted Mango", "Faerie Fire", "Ward Dispenser", "Tome of Knowledge", "Blood Grenade", "Healing Lotus", "Great Healing Lotus", "Greater Healing Lotus"]);
const SKIP_ITEMS = new Set(["Town Portal Scroll", "Observer Ward", "Sentry Ward", "Smoke of Deceit", "Dust of Appearance", "Tango", "Healing Salve", "Clarity", "Enchanted Mango", "Faerie Fire", "Ward Dispenser", "Aghanim's Shard", "Tome of Knowledge", "Blood Grenade", "Bottle", "Healing Lotus", "Great Healing Lotus", "Greater Healing Lotus"]);

// ---------- skill build ----------
// Reconstructs a level-by-level skill order from STRATZ's "level each ability was first learned"
// and "level each ability was maxed" statistics.
function skillBuild(learnable, minLv, maxLv) {
  const mode = (m) => { let best = null, n = -1; for (const [lv, c] of Object.entries(m || {})) if (c > n) { n = c; best = Number(lv); } return best; };
  const median = (m) => {
    const rows = Object.entries(m || {}).map(([lv, c]) => [Number(lv), c]).sort((a, b) => a[0] - b[0]);
    const total = rows.reduce((s, r) => s + r[1], 0); let acc = 0;
    for (const [lv, c] of rows) { acc += c; if (acc >= total / 2) return lv; }
    return 99;
  };
  const first = Object.fromEntries(learnable.map((a) => [a, mode(minLv[a])]));
  const ult = learnable.find((a) => first[a] === 6);
  if (!ult) return null; // unusual hero (e.g. Invoker): no standard grid
  const basics = learnable.filter((a) => a !== ult);
  if (basics.length !== 3) return null;
  const prio = Object.fromEntries(basics.map((a) => [a, median(maxLv[a])]));
  const pts = Object.fromEntries(learnable.map((a) => [a, 0]));
  const seq = [];
  for (let L = 1; L <= 18; L++) {
    if (L === 17) { seq.push(0); continue; }               // no point at 17
    if (L === 10 || L === 15) { seq.push(-1); continue; }   // talent levels
    let pick = null;
    if ((L === 6 || L === 12 || L === 18) && pts[ult] < 3) pick = ult;
    else {
      const cand = basics.filter((a) => pts[a] < 4 && L >= 2 * pts[a] + 1);
      const fresh = cand.filter((a) => pts[a] === 0 && first[a] !== null && first[a] <= L).sort((a, b) => first[a] - first[b]);
      pick = fresh[0] ?? cand.sort((a, b) => prio[a] - prio[b])[0] ?? (pts[ult] < 3 && L >= 6 ? ult : null);
    }
    if (pick) pts[pick]++;
    seq.push(pick || 0);
  }
  return { seq, prio: basics.sort((a, b) => prio[a] - prio[b]) };
}

// ---------- load base data ----------
console.log("Loading OpenDota constants…");
const heroStats = await od("/heroStats");
const itemConst = await od("/constants/items");
const abilConst = await od("/constants/abilities");
const abilIds = await od("/constants/ability_ids");
const heroAbil = await od("/constants/hero_abilities");
const patches = await od("/constants/patch");
const itemById = {};
for (const [key, it] of Object.entries(itemConst)) itemById[it.id] = { key, ...it };
const abilityByName = {};
for (const [id, name] of Object.entries(abilIds)) abilityByName[name] = Number(id);

console.log("Loading STRATZ win rates by position and rank…");
const ids = heroStats.map((h) => h.id);
const statRows = [];
for (const br of [...BRACKETS, null]) {
  const brArg = br ? `, bracketBasicIds:[${br}]` : "";
  const d = await gql(`{ heroStats { stats(heroIds:[${ids.join(",")}], groupByPosition:true${brArg}) { heroId position matchCount winCount } } }`);
  for (const r of d.heroStats.stats) statRows.push({ ...r, br });
  await sleep(600);
}
const stat = {}; // stat[heroId][pos] = { all:[m,w], br:[[m,w]...] }
for (const r of statRows) {
  const p = Number(String(r.position).replace("POSITION_", ""));
  if (!POSITIONS.includes(p)) continue;
  const s = ((stat[r.heroId] ||= {})[p] ||= { all: [0, 0], br: BRACKETS.map(() => [0, 0]) });
  const pair = [Number(r.matchCount), Number(r.winCount)];
  if (r.br) s.br[BRACKETS.indexOf(r.br)] = pair; else s.all = pair;
}

// ---------- per hero builds ----------
const heroes = [];
const bestOut = {}; // heroId -> position -> item win data, written to data/items.json
const usedItems = new Set();
const usedAbilities = new Set();
let n = 0;
for (const h of heroStats) {
  n++;
  process.stdout.write(`\r${n}/${heroStats.length} ${h.localized_name}                `);
  const st = stat[h.id] || {};
  const total = Object.values(st).reduce((s, x) => s + x.all[0], 0) || 1;
  const positions = POSITIONS.filter((p) => st[p] && st[p].all[0] >= MIN_GAMES && st[p].all[0] / total >= MIN_SHARE);
  if (!positions.length) {
    const best = POSITIONS.filter((p) => st[p]).sort((a, b) => st[b].all[0] - st[a].all[0])[0];
    if (best) positions.push(best);
  }
  const fields = positions.map((p) => `
    f${p}: itemFullPurchase(heroId:${h.id}, positionIds:[POSITION_${p}], matchLimit:5) { itemId time matchCount winCount }
    s${p}: itemStartingPurchase(heroId:${h.id}, positionIds:[POSITION_${p}]) { itemId instance matchCount }
    mn${p}: abilityMinLevel(heroId:${h.id}, positionIds:[POSITION_${p}]) { abilityId level matchCount }
    mx${p}: abilityMaxLevel(heroId:${h.id}, positionIds:[POSITION_${p}]) { abilityId level matchCount }
    t${p}: talent(heroId:${h.id}, positionIds:[POSITION_${p}]) { abilityId matchCount }`).join("");
  const d = positions.length ? (await gql(`{ heroStats { ${fields} } }`)).heroStats : {};
  await sleep(700);

  const ha = heroAbil[h.name] || { abilities: [], talents: [] };
  const heroAbilityIds = ha.abilities.filter((a) => a !== "generic_hidden").map((a) => abilityByName[a]).filter(Boolean);
  const talentTiers = TALENT_LEVELS.map((_, i) => ha.talents.filter((t) => t.level === i + 1).map((t) => abilityByName[t.name]).filter(Boolean));

  const byPos = {};
  for (const p of positions) {
    // starting items: copies are separate "instances"; quantity = copies bought by at least 40% of players
    const inst = {};
    for (const r of d[`s${p}`] || []) {
      if (!itemById[r.itemId]) continue;
      const k = (inst[r.itemId] ||= {});
      k[r.instance] = (k[r.instance] || 0) + r.matchCount;
    }
    // the item samples can be a little larger than the weekly game count, so normalise to the larger of the two
    const games = Math.max(st[p].all[0] || 1, ...Object.values(inst).map((k) => k[0] || 0));
    const startList = Object.entries(inst).map(([id, k]) => ({ id: Number(id), pct: (k[0] || 0) / games, qty: Object.values(k).filter((c) => c / games >= 0.4).length }))
      .filter((x) => x.pct >= 0.3).sort((a, b) => b.pct - a.pct).slice(0, 7)
      .map((x) => [x.id, Math.max(1, x.qty), Math.round(Math.min(1, x.pct) * 100)]);
    // full purchases: total buys and average minute per item
    const agg = {};
    for (const r of d[`f${p}`] || []) {
      const a = (agg[r.itemId] ||= { c: 0, t: 0 });
      a.c += r.matchCount; a.t += r.time * r.matchCount;
    }
    let bought = Object.entries(agg).map(([id, a]) => ({ id: Number(id), pct: Math.min(1, a.c / games), t: a.t / a.c }))
      .filter((x) => { const it = itemById[x.id]; return it && !SKIP_ITEMS.has(it.dname) && (it.created || FINISHED_BASICS.has(it.dname)) && x.pct >= 0.05; });
    // hide components (Buckler, Soul Booster…) when a finished item containing them is bought about as often
    const pctByKey = Object.fromEntries(bought.map((x) => [itemById[x.id].key, x.pct]));
    const partOf = {};
    for (const x of bought) for (const c of itemById[x.id].components || []) (partOf[c] ||= []).push(x.pct);
    bought = bought.filter((x) => !(partOf[itemById[x.id].key] || []).some((parent) => parent >= 0.6 * pctByKey[itemById[x.id].key]));
    const items = bought.sort((a, b) => b.pct - a.pct).slice(0, 18).map((x) => [x.id, Math.round(x.pct * 100), Math.round(x.t)]);
    // best items: buys and wins per item, split at the item's median finishing minute (on time vs late).
    // Whoever finishes any item wins more often than average (they lasted long enough, or were ahead), so each item is
    // compared with the hero's other items finished at the same minute: "expected" wins = buys at each minute × the
    // win rate of all of this hero's item buys at that minute.
    const byItem = {};
    for (const r of d[`f${p}`] || []) {
      const it = itemById[r.itemId];
      if (!it || NOT_BEST.has(it.dname) || !(it.created || FINISHED_BASICS.has(it.dname) || it.cost >= 1000)) continue;
      (byItem[r.itemId] ||= []).push(r);
    }
    const atMin = {}; let allM = 0, allW = 0;
    for (const rows of Object.values(byItem)) for (const r of rows) {
      const a = (atMin[r.time] ||= [0, 0]); a[0] += r.matchCount; a[1] += r.winCount || 0; allM += r.matchCount; allW += r.winCount || 0;
    }
    const minuteWr = (t) => { const [m, w] = atMin[t] || [0, 0]; return (w + 100 * (allW / (allM || 1))) / (m + 100); }; // thin minutes lean on the overall rate
    const best = [];
    for (const [id, rows] of Object.entries(byItem)) {
      const m = rows.reduce((a, r) => a + r.matchCount, 0), w = rows.reduce((a, r) => a + (r.winCount || 0), 0);
      if (m / games < 0.03 || m < 60) continue;
      rows.sort((a, b) => a.time - b.time);
      let acc = 0, med = rows.at(-1).time;
      for (const r of rows) { acc += r.matchCount; if (acc >= m / 2) { med = r.time; break; } }
      const on = rows.filter((r) => r.time <= med);
      const mOn = on.reduce((a, r) => a + r.matchCount, 0), wOn = on.reduce((a, r) => a + (r.winCount || 0), 0);
      const avg = rows.reduce((a, r) => a + r.time * r.matchCount, 0) / m;
      const exp = rows.reduce((a, r) => a + r.matchCount * minuteWr(r.time), 0);
      best.push([Number(id), Math.round(Math.min(1, m / games) * 100), Math.round(avg), m, w, med, mOn, wOn, Math.round(exp * 10) / 10]);
      usedItems.add(Number(id));
    }
    best.sort((a, b) => b[3] - a[3]);
    // skills
    const minLv = {}, maxLv = {};
    for (const r of d[`mn${p}`] || []) ((minLv[r.abilityId] ||= {})[r.level] = r.matchCount);
    for (const r of d[`mx${p}`] || []) ((maxLv[r.abilityId] ||= {})[r.level] = r.matchCount);
    const counts = heroAbilityIds.map((a) => Object.values(minLv[a] || {}).reduce((s, c) => s + c, 0));
    const top = Math.max(1, ...counts);
    const learnable = heroAbilityIds.filter((a, i) => counts[i] >= top * 0.3);
    const sb = skillBuild(learnable, minLv, maxLv);
    // talents: share picking each side of a tier
    const tc = {}; for (const r of d[`t${p}`] || []) tc[r.abilityId] = r.matchCount;
    const talents = talentTiers.map((pair) => {
      if (pair.length !== 2) return null;
      const [a, b] = pair; const ca = tc[a] || 0, cb = tc[b] || 0;
      return [a, b, ca + cb ? Math.round((ca / (ca + cb)) * 100) : 50];
    });

    [...startList.map((x) => x[0]), ...items.map((x) => x[0])].forEach((id) => usedItems.add(id));
    learnable.forEach((id) => usedAbilities.add(id));
    talents.forEach((t) => t && (usedAbilities.add(t[0]), usedAbilities.add(t[1])));
    if (best.length) (bestOut[h.id] ||= {})[p] = best.slice(0, 24);
    byPos[p] = { all: st[p].all, br: st[p].br, start: startList, items, skills: sb?.seq || null, prio: sb?.prio || learnable, talents };
  }
  heroes.push({
    id: h.id,
    name: h.localized_name,
    slug: h.name.replace("npc_dota_hero_", ""),
    img: h.img,
    attr: h.primary_attr,
    attack: h.attack_type,
    roles: h.roles,
    pro: [h.pro_pick || 0, h.pro_win || 0, h.pro_ban || 0],
    trend: (h.pub_win_trend || []).map((w, i) => [h.pub_pick_trend?.[i] || 0, w]),
    games: total,
    pos: positions,
    p: byPos,
  });
}

// ---------- dictionaries ----------
const counters = JSON.parse(await readFile(new URL("../data/counters.json", import.meta.url), "utf8"));
// counter items, plus the ones the "Playing against" section suggests by damage type
const counterNames = new Set([...counters.threats.flatMap((t) => [...t.core, ...t.off, ...t.sup]),
  "Black King Bar", "Eternal Shroud", "Pipe of Insight", "Glimmer Cape", "Butterfly", "Assault Cuirass", "Blade Mail", "Shiva's Guard", "Ghost Scepter", "Force Staff"]);
for (const it of Object.values(itemById)) if (counterNames.has(it.dname)) usedItems.add(it.id);
const items = {};
for (const id of usedItems) {
  const it = itemById[id];
  if (it) items[id] = { name: it.dname || it.key, img: it.img, cost: it.cost || 0 };
}
const abilities = {};
for (const id of usedAbilities) {
  const name = abilIds[id]; const a = name && abilConst[name];
  if (a) abilities[id] = { name: a.dname || name, img: a.img || null };
}

await mkdir(new URL("../data/", import.meta.url), { recursive: true });
const out = {
  generated: new Date().toISOString(),
  patch: patches.at(-1)?.name || "",
  brackets: ["Herald–Guardian", "Crusader–Archon", "Legend–Ancient", "Divine–Immortal"],
  heroes: heroes.sort((a, b) => a.name.localeCompare(b.name)),
  items,
  abilities,
};
await writeFile(new URL("../data/meta.json", import.meta.url), JSON.stringify(out));
// item win rates live in their own file, loaded only by the Best items page
await writeFile(new URL("../data/items.json", import.meta.url), JSON.stringify({ generated: out.generated, heroes: bestOut }));
console.log(`\nWrote data/meta.json: ${heroes.length} heroes, patch ${out.patch}`);
