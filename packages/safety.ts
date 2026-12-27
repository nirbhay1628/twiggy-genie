import type { Dish, Profile, Restaurant } from "./contracts.ts";
import { requireThat } from "./contracts.ts";
const aliases: Record<string, string> = {
  peanuts: "peanut",
  eggs: "egg",
  "tree nut": "tree_nut",
  "tree nuts": "tree_nut",
  tree_nuts: "tree_nut",
  "tree-nut": "tree_nut",
};
export function normalize(a: string) {
  const s = a.trim().toLowerCase().replace(/\s+/g, " ");
  return aliases[s] ?? s;
}
export function compatible(d: Dish, p: Pick<Profile, "diet" | "allergens">) {
  if (!["veg", "egg", "nonveg"].includes(d.veg_type)) return false;
  if (
    (p.diet === "veg" && d.veg_type !== "veg") ||
    (p.diet === "eggetarian" && d.veg_type === "nonveg") ||
    (p.diet === "jain" && d.jain_friendly !== true)
  )
    return false;
  if (!["veg", "jain", "eggetarian", "nonveg"].includes(p.diet)) return false;
  if (
    !Array.isArray(d.allergens) ||
    d.allergens.some((a) => typeof a !== "string" || !a.trim())
  )
    return false;
  const excluded = new Set(p.allergens.map(normalize));
  if (
    [...excluded].some(
      (a) =>
        ![
          "peanut",
          "tree_nut",
          "dairy",
          "egg",
          "gluten",
          "soy",
          "shellfish",
        ].includes(a),
    )
  )
    return false;
  return !d.allergens.some((a) => excluded.has(normalize(a)));
}
export function open(r: Restaurant, now: Date) {
  if (!r.is_open) return false;
  const match = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/.exec(r.open_hours);
  if (!match) return false;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const t =
    Number(parts.find((p) => p.type === "hour")?.value) * 60 +
    Number(parts.find((p) => p.type === "minute")?.value);
  const start = Number(match[1]) * 60 + Number(match[2]),
    end = Number(match[3]) * 60 + Number(match[4]);
  return start < end ? t >= start && t < end : t >= start || t < end;
}
export function distance(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
) {
  const rad = (n: number) => (n * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) *
      Math.cos(rad(b.lat)) *
      Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
}
export function eta(r: Restaurant, p: Profile, prep: number) {
  requireThat(
    Number.isFinite(p.lat) && Number.isFinite(p.lng),
    "LOCATION_REQUIRED",
    "Provide delivery coordinates.",
  );
  return Math.ceil(prep + (distance(r, p) / 20) * 60 + 5);
}
export const locations: Record<string, [number, number]> = {
  Bengaluru: [12.9716, 77.5946],
  Mumbai: [19.076, 72.8777],
  Delhi: [28.6139, 77.209],
  Hyderabad: [17.385, 78.4867],
  Chennai: [13.0827, 80.2707],
  Pune: [18.5204, 73.8567],
};
