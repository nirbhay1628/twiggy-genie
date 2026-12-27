import { test } from "node:test";
import assert from "node:assert/strict";
import { database, seed } from "../services/database.ts";
import { Commerce } from "../services/commerce.ts";
import { requestPreferences } from "../packages/preferences.ts";
test("replacement is atomic and preserves original item on unsafe candidate", () => {
  const db = database(":memory:");
  seed(db);
  const c = new Commerce(db, () => new Date("2026-12-27T07:00Z"));
  const uid = c.authenticate(
    c.createUser({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 10000,
    }).token,
  );
  const dishes = c.search(uid, {}).restaurants[0].dishes;
  c.edit(uid, dishes[0].id, 1);
  assert.throws(() =>
    c.call(uid, "add_to_cart", {
      dish_id: "unknown",
      quantity: 1,
      action: "replace",
      replaced_dish_id: dishes[0].id,
    }),
  );
  assert.equal(c.cart(uid).items[0].id, dishes[0].id);
  c.call(uid, "add_to_cart", {
    dish_id: dishes[1].id,
    quantity: 2,
    action: "replace",
    replaced_dish_id: dishes[0].id,
  });
  assert.equal(c.cart(uid).items.length, 1);
  assert.equal(c.cart(uid).items[0].id, dishes[1].id);
  assert.equal(c.cart(uid).items[0].quantity, 2);
  db.close();
});
test("request-level exclusions persist, revalidate cart, and invalidate old confirmations", () => {
  const db = database(":memory:");
  seed(db);
  const c = new Commerce(db, () => new Date("2026-12-27T07:00Z"));
  const uid = c.authenticate(
    c.createUser({
      diet: "nonveg",
      allergens: [],
      city: "Bengaluru",
      budget: 10000,
    }).token,
  );
  const d = c
    .search(uid, {})
    .restaurants.flatMap((r: any) => r.dishes)
    .find((d: any) => d.allergens.length);
  assert.ok(d);
  c.edit(uid, d.id, 1);
  const p = c.preview(uid);
  c.setPolicy(uid, { allergens: [d.allergens[0]] });
  assert.throws(
    () => c.preview(uid),
    (e: any) => e.code === "REQUEST_CONSTRAINT",
  );
  assert.throws(() => c.place(uid, p.confirmation_id));
  c.setPolicy(uid, { allergens: [] });
  assert.ok(c.policy(uid).allergens.includes(d.allergens[0]));
  assert.deepEqual(c.profile(uid).allergens, []);
  db.close();
});
test("quantity edits through the same MCP tool replace rather than add", () => {
  const db = database(":memory:");
  seed(db);
  const c = new Commerce(db, () => new Date("2026-12-27T07:00Z"));
  const uid = c.authenticate(
    c.createUser({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 10000,
    }).token,
  );
  const d = c.search(uid, {}).restaurants[0].dishes[0];
  c.call(uid, "add_to_cart", { dish_id: d.id, quantity: 1 });
  const p = c.preview(uid);
  c.call(uid, "add_to_cart", { dish_id: d.id, quantity: 2, action: "set" });
  assert.equal(c.cart(uid).items[0].quantity, 2);
  assert.throws(() => c.place(uid, p.confirmation_id));
  c.call(uid, "add_to_cart", { dish_id: d.id, quantity: 1, action: "remove" });
  assert.equal(c.cart(uid).items.length, 0);
  db.close();
});
test("conservative request parser recognizes exclusions, budget, ETA and stricter diet", () => {
  assert.deepEqual(
    requestPreferences(
      "Vegetarian without peanuts under ₹250 within 30 minutes",
    ),
    { allergens: ["peanut"], budget: 250, max_eta: 30, diet: "veg" },
  );
});
