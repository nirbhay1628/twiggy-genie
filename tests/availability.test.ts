import { test } from "node:test";
import assert from "node:assert/strict";
import { database, seed } from "../services/database.ts";
import { Commerce } from "../services/commerce.ts";
test("night closure is distinguished from budget and allergy filtering without weakening opening rules", () => {
  const db = database(":memory:");
  seed(db);
  let now = new Date("2026-12-27T20:02Z");
  const c = new Commerce(db, () => now);
  const uid = c.authenticate(
    c.createUser({
      diet: "veg",
      allergens: ["dairy"],
      city: "Bengaluru",
      budget: 350,
    }).token,
  );
  try {
    const night = c.search(uid, {});
    assert.equal(night.no_results_reason, "CITY_CLOSED");
    assert.equal(night.availability.total_restaurants, 20);
    assert.equal(night.availability.open_restaurants, 0);
    assert.deepEqual(night.availability.opening_hours, ["10:00-23:00"]);
    assert.equal(
      c.search(uid, { budget: 10000 }).no_results_reason,
      "CITY_CLOSED",
    );
    assert.throws(
      () => c.edit(uid, "D0001", 1),
      (e: any) => e.code === "CLOSED",
    );
    now = new Date("2026-12-28T07:00Z");
    const day = c.search(uid, {});
    assert.ok(day.restaurants.length > 0);
    assert.equal(day.no_results_reason, null);
    assert.ok(
      day.restaurants.every((r: any) =>
        r.dishes.every(
          (d: any) => !d.allergens.includes("dairy") && d.price <= 350,
        ),
      ),
    );
    const cheap = c.search(uid, { budget: 1 });
    assert.equal(cheap.no_results_reason, "NO_SAFE_MATCH");
    assert.ok(cheap.availability.open_restaurants > 0);
  } finally {
    db.close();
  }
});
