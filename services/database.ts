import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { Dish, Restaurant } from "../packages/contracts.ts";
export function database(
  path = process.env.DATABASE_PATH ?? ".runtime/twiggy.db",
) {
  if (path !== ":memory:")
    mkdirSync(dirname(resolve(path)), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(
    "PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;",
  );
  for (const name of ["001.sql", "002.sql"])
    db.exec(
      readFileSync(
        new URL(`../data/migrations/${name}`, import.meta.url),
        "utf8",
      ),
    );
  return db;
}
export function source() {
  return {
    restaurants: JSON.parse(
      readFileSync(
        new URL("../data/seed/restaurants.json", import.meta.url),
        "utf8",
      ),
    ) as Restaurant[],
    dishes: JSON.parse(
      readFileSync(
        new URL("../data/seed/dishes.json", import.meta.url),
        "utf8",
      ),
    ) as Dish[],
  };
}
export function validateSeed(r: Restaurant[], d: Dish[]) {
  const errors: string[] = [];
  const rs = new Set(r.map((x) => x.id)),
    ds = new Set(d.map((x) => x.id));
  if (r.length !== 120 || rs.size !== 120)
    errors.push("Expected 120 unique restaurants");
  if (d.length !== 3000 || ds.size !== 3000)
    errors.push("Expected 3000 unique dishes");
  for (let i = 1; i <= 120; i++)
    if (!rs.has(`R${String(i).padStart(3, "0")}`))
      errors.push(`Missing restaurant ${i}`);
  for (let i = 1; i <= 3000; i++)
    if (!ds.has(`D${String(i).padStart(4, "0")}`))
      errors.push(`Missing dish ${i}`);
  for (const x of d) {
    if (!rs.has(x.restaurant_id)) errors.push(`Orphan ${x.id}`);
    if (
      !Array.isArray(x.allergens) ||
      x.allergens.some((a) => typeof a !== "string")
    )
      errors.push(`Invalid allergens ${x.id}`);
    if (
      !["veg", "egg", "nonveg"].includes(x.veg_type) ||
      typeof x.jain_friendly !== "boolean" ||
      !Number.isFinite(x.price) ||
      x.price <= 0 ||
      !Number.isInteger(x.spice_level) ||
      x.spice_level < 0 ||
      x.spice_level > 5 ||
      !Number.isFinite(x.prep_minutes) ||
      x.prep_minutes < 0
    )
      errors.push(`Invalid dish ${x.id}`);
  }
  for (const x of r) {
    if (d.filter((y) => y.restaurant_id === x.id).length !== 25)
      errors.push(`Expected 25 dishes for ${x.id}`);
    if (
      !Number.isFinite(x.lat) ||
      !Number.isFinite(x.lng) ||
      typeof x.is_open !== "boolean"
    )
      errors.push(`Invalid restaurant ${x.id}`);
  }
  if (errors.length) throw new Error(errors.join("\n"));
}
export function seed(db: DatabaseSync) {
  const { restaurants: r, dishes: d } = source();
  validateSeed(r, d);
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const x of r)
      db.prepare(
        "INSERT INTO restaurants(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
      ).run(x.id, JSON.stringify(x));
    for (const x of d)
      db.prepare(
        "INSERT INTO dishes(id,restaurant_id,data) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,restaurant_id=excluded.restaurant_id",
      ).run(x.id, x.restaurant_id, JSON.stringify(x));
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return { restaurants: r.length, dishes: d.length };
}
