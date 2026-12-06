// Builds data/meta.json from the free OpenDota API.
// Run: node scripts/build-data.mjs   (takes ~6 minutes: it waits between calls to respect the free rate limit)
import { writeFile, mkdir } from "node:fs/promises";

const API = "https://api.opendota.com/api";
const DELAY_MS = 1100; // free tier allows ~60 calls/minute
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(path, tries = 4) {
  for (let i = 1; i <= tries; i++) {
    try {
      const res = await fetch(API + path);
      if (res.ok) return await res.json();
      if (res.status === 429) await sleep(15000 * i);
      else throw new Error(`HTTP ${res.status}`);
    } catch (e) {
      if (i === tries) throw new Error(`${path}: ${e.message}`);
      await sleep(3000 * i);
    }
  }
}

const top = (obj, n) =>
  Object.entries(obj || {})
    .map(([id, c]) => [Number(id), c])
    .sort((a, b) => b[1] - a[1])
    .slice(0, n);

// Items that tell us whether a hero is usually played as a support or a core.
const SUPPORT_ITEMS = new Set(["Tranquil Boots", "Arcane Boots", "Wind Lace", "Glimmer Cape", "Force Staff", "Aether Lens", "Urn of Shadows", "Spirit Vessel", "Solar Crest", "Mekansm", "Guardian Greaves", "Holy Locket", "Ghost Scepter", "Rod of Atos", "Pavise", "Boots of Bearing", "Pipe of Insight", "Eul's Scepter of Divinity", "Lotus Orb", "Orb of Venom", "Blood Grenade", "Infused Raindrops", "Magic Stick", "Wraith Pact", "Vladmir's Offering", "Drum of Endurance"]);
const CORE_ITEMS = new Set(["Power Treads", "Phase Boots", "Battle Fury", "Maelstrom", "Mjollnir", "Manta Style", "Black King Bar", "Desolator", "Skull Basher", "Abyssal Blade", "Butterfly", "Daedalus", "Satanic", "Radiance", "Echo Sabre", "Harpoon", "Diffusal Blade", "Disperser", "Sange and Yasha", "Yasha and Kaya", "Kaya and Sange", "Armlet of Mordiggian", "Mask of Madness", "Hand of Midas", "Bloodstone", "Shiva's Guard", "Assault Cuirass", "Heart of Tarrasque", "Eye of Skadi", "Mage Slayer", "Orchid Malevolence", "Bloodthorn", "Silver Edge", "Shadow Blade", "Wraith Band", "Bracer", "Null Talisman", "Bottle", "Soul Ring", "Revenant's Brooch", "Witch Blade", "Parasma", "Falcon Blade", "Overwhelming Blink", "Swift Blink", "Arcane Blink"]);

// Share of support items among the support+core items bought early and mid game (0 = core, 1 = support).
function supportScore(hero, itemName) {
  let s = 0, c = 0;
  for (const phase of ["early", "mid"]) {
    for (const [id, n] of hero.items[phase] || []) {
      const name = itemName(id);
      if (SUPPORT_ITEMS.has(name)) s += n;
      else if (CORE_ITEMS.has(name)) c += n;
    }
  }
  if (s + c < 20) return hero.roles.includes("Support") && !hero.roles.includes("Carry") ? 0.8 : hero.roles.includes("Support") ? 0.5 : 0.2;
  return s / (s + c);
}

function positions(sup, roles, lanes) {
  const total = lanes[1] + lanes[2] + lanes[3];
  const isSup = sup >= 0.4;
  const isCore = sup <= 0.6;
  const pos = new Set();
  if (total >= 30) {
    const s = { 1: lanes[1] / total, 2: lanes[2] / total, 3: lanes[3] / total };
    if (s[2] >= 0.2) pos.add(2);
    if (isCore && s[1] >= 0.25) pos.add(1);
    if (isCore && s[3] >= 0.25) pos.add(3);
    if (isSup && s[1] >= 0.25) pos.add(5);
    if (isSup && s[3] >= 0.25) pos.add(4);
    if (!pos.size) {
      const best = [1, 2, 3].sort((a, b) => s[b] - s[a])[0];
      pos.add(best === 2 ? 2 : best === 1 ? (isSup ? 5 : 1) : isSup ? 4 : 3);
    }
  } else {
    if (isCore && roles.includes("Carry")) pos.add(1);
    if (isSup) { pos.add(4); pos.add(5); }
    if (isCore && (roles.includes("Initiator") || roles.includes("Durable"))) pos.add(3);
    if (!pos.size) pos.add(2);
  }
  return [...pos].sort();
}

// Items bought straight from the shop that are finished items, not components.
const FINISHED_BASICS = new Set(["Blink Dagger", "Aghanim's Blessing", "Gem of True Sight", "Shadow Amulet", "Boots of Speed"]);

const OUT_FILE = new URL("../data/meta.json", import.meta.url);

// `node scripts/build-data.mjs --reclassify` recomputes positions from the saved data without downloading.
if (process.argv.includes("--reclassify")) {
  const { readFile } = await import("node:fs/promises");
  const data = JSON.parse(await readFile(OUT_FILE, "utf8"));
  for (const h of data.heroes) {
    h.sup = Math.round(supportScore(h, (id) => data.items[id]?.name) * 100) / 100;
    h.pos = positions(h.sup, h.roles, h.lanes);
  }
  await writeFile(OUT_FILE, JSON.stringify(data));
  console.log("Reclassified positions for", data.heroes.length, "heroes");
  process.exit(0);
}

const heroStats = await get("/heroStats");
await sleep(DELAY_MS);
const itemConst = await get("/constants/items");
await sleep(DELAY_MS);
const patches = await get("/constants/patch");
const itemById = {};
for (const [key, it] of Object.entries(itemConst)) itemById[it.id] = { key, ...it };

const heroes = [];
const usedItems = new Set();
let n = 0;
for (const h of heroStats) {
  n++;
  process.stdout.write(`\r${n}/${heroStats.length} ${h.localized_name}            `);
  await sleep(DELAY_MS);
  const laneRows = await get(`/scenarios/laneRoles?hero_id=${h.id}`);
  await sleep(DELAY_MS);
  const pop = await get(`/heroes/${h.id}/itemPopularity`);

  const lanes = { 1: 0, 2: 0, 3: 0 };
  for (const r of laneRows) if (lanes[r.lane_role] !== undefined) lanes[r.lane_role] += Number(r.games);

  const items = {
    start: top(pop.start_game_items, 10),
    early: top(pop.early_game_items, 10),
    mid: top(pop.mid_game_items, 12),
    late: top(pop.late_game_items, 12),
  };
  Object.values(items).flat().forEach(([id]) => usedItems.add(id));

  const sup = Math.round(supportScore({ items, roles: h.roles }, (id) => itemById[id]?.dname) * 100) / 100;
  heroes.push({
    id: h.id,
    name: h.localized_name,
    img: h.img,
    icon: h.icon,
    attr: h.primary_attr,
    attack: h.attack_type,
    roles: h.roles,
    br: [1, 2, 3, 4, 5, 6, 7, 8].map((b) => [h[`${b}_pick`] || 0, h[`${b}_win`] || 0]),
    pro: [h.pro_pick || 0, h.pro_win || 0, h.pro_ban || 0],
    lanes,
    sup,
    pos: positions(sup, h.roles, lanes),
    items,
  });
}

// Counter items suggested by the draft helper (data/counters.json) need names and pictures too.
const { readFile } = await import("node:fs/promises");
const counters = JSON.parse(await readFile(new URL("../data/counters.json", import.meta.url), "utf8"));
const counterNames = new Set(counters.threats.flatMap((t) => [...t.core, ...t.off, ...t.sup]));
for (const it of Object.values(itemById)) if (counterNames.has(it.dname)) usedItems.add(it.id);

const items = {};
for (const id of usedItems) {
  const it = itemById[id];
  if (it) items[id] = { name: it.dname || it.key, img: it.img, cost: it.cost || 0, fin: it.created || FINISHED_BASICS.has(it.dname) ? 1 : 0 };
}

await mkdir(new URL("../data/", import.meta.url), { recursive: true });
const out = {
  generated: new Date().toISOString(),
  patch: patches.at(-1)?.name || "",
  heroes: heroes.sort((a, b) => a.name.localeCompare(b.name)),
  items,
};
await writeFile(OUT_FILE, JSON.stringify(out));
console.log(`\nWrote data/meta.json: ${heroes.length} heroes, patch ${out.patch}`);
