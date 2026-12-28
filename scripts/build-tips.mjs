// Builds data/tips.json: in-game descriptions for every item and ability the site shows, for its hover tooltips.
// Text comes from OpenDota's game constants. Run after the other builds (it reads data/meta.json):
//   node scripts/build-tips.mjs   (a few seconds)
import { readFile, writeFile } from "node:fs/promises";

const get = async (what) => {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(`https://api.opendota.com/api/constants/${what}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      if (i >= 5) throw new Error(`OpenDota ${what}: ${e.message}`);
      await new Promise((res) => setTimeout(res, Math.min(60000, 5000 * 2 ** (i - 1))));
    }
  }
};
const meta = JSON.parse(await readFile(new URL("../data/meta.json", import.meta.url), "utf8"));
const [itemC, abilC, abilIds] = await Promise.all([get("items"), get("abilities"), get("ability_ids")]);

const clean = (s) => String(s ?? "").replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
const vals = (v) => (Array.isArray(v) ? v.join(" / ") : String(v ?? ""));
const num = (v) => (Array.isArray(v) ? (v.some(Number) ? v.join(" / ") : "") : v && v !== "0" ? String(v) : "");
const list = (v) => (Array.isArray(v) ? v.join(", ") : v || "");

// items: stat bonuses, each active/passive with its text, mana cost and cooldown
const byItemId = {};
for (const it of Object.values(itemC)) byItemId[it.id] = it;
const items = {};
for (const id of Object.keys(meta.items)) {
  const it = byItemId[id];
  if (!it) continue;
  const stats = (it.attrib || []).filter((a) => a.display).map((a) => a.display.replace("{value}", vals(a.value)).replace(/\s+/g, " ").trim());
  const abil = (it.abilities || []).map((a) => [a.type || "", a.title || "", clean(a.description)]);
  const t = {};
  if (stats.length) t.s = stats;
  if (abil.length) t.ab = abil;
  if (num(it.mc)) t.mc = num(it.mc);
  if (num(it.cd)) t.cd = num(it.cd);
  if (Object.keys(t).length) items[id] = t;
}

// abilities: description, targeting and damage info, per-level values, mana cost and cooldown (talents have only a name)
const abilities = {};
for (const id of Object.keys(meta.abilities)) {
  const a = abilC[abilIds[id]];
  if (!a) continue;
  const t = {};
  if (a.desc) t.d = clean(a.desc); // a few newer abilities have numbers but no text yet
  const info = [list(a.behavior), a.dmg_type ? `${a.dmg_type} damage` : "", a.bkbpierce ? `Pierces spell immunity: ${a.bkbpierce}` : ""].filter(Boolean);
  if (info.length) t.i = info;
  const attrs = (a.attrib || []).filter((x) => !x.generated && x.header && vals(x.value).replace(/[0 /.%]/g, "") !== "")
    .map((x) => [x.header.replace(/:$/, "").toLowerCase().replace(/^./, (c) => c.toUpperCase()), vals(x.value)]);
  if (attrs.length) t.a = attrs;
  if (num(a.mc)) t.mc = num(a.mc);
  if (num(a.cd)) t.cd = num(a.cd);
  if (Object.keys(t).length && (t.d || t.a || t.mc || t.cd)) abilities[id] = t;
}

await writeFile(new URL("../data/tips.json", import.meta.url), JSON.stringify({ generated: new Date().toISOString(), items, abilities }));
console.log(`Wrote data/tips.json: ${Object.keys(items).length} items, ${Object.keys(abilities).length} abilities`);
