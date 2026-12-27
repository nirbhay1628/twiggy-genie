import { test } from "node:test";
import assert from "node:assert/strict";
import { database, seed, source, validateSeed } from "../services/database.ts";
import { Commerce } from "../services/commerce.ts";
import { compatible, open, normalize, distance } from "../packages/safety.ts";
import type { Dish } from "../packages/contracts.ts";
function fixture(diet = "nonveg", allergens: string[] = [], budget = 10000) {
  const db = database(":memory:");
  seed(db);
  let time = new Date("2026-12-27T07:00:00Z");
  const c = new Commerce(db, () => time);
  const { token } = c.createUser({
    diet,
    allergens,
    budget,
    city: "Bengaluru",
  });
  return {
    db,
    c,
    uid: c.authenticate(token),
    token,
    setTime: (t: Date) => {
      time = t;
    },
  };
}
function safe(c: Commerce, uid: string) {
  return c.search(uid, { limit: 100 }).restaurants[0].dishes[0] as Dish;
}
function rejects(fn: () => unknown, code: string) {
  assert.throws(fn, (e: any) => e.code === code);
}
test("complete dataset, stable IDs, orphan validation and idempotent seed", () => {
  const { db } = fixture();
  assert.equal(
    (db.prepare("SELECT count(*) n FROM restaurants").get() as any).n,
    120,
  );
  assert.equal(
    (db.prepare("SELECT count(*) n FROM dishes").get() as any).n,
    3000,
  );
  seed(db);
  assert.equal(
    (db.prepare("SELECT count(*) n FROM dishes").get() as any).n,
    3000,
  );
  const s = source();
  assert.throws(() =>
    validateSeed(s.restaurants, [
      ...s.dishes.slice(1),
      { ...s.dishes[0], restaurant_id: "UNKNOWN" },
    ]),
  );
  assert.equal(s.dishes[0].id, "D0001");
  db.close();
});
test("canonical diet mappings, aliases and unknown metadata fail closed", () => {
  const d = source().dishes[0];
  for (const [diet, kind, allowed] of [
    ["veg", "egg", false],
    ["veg", "nonveg", false],
    ["eggetarian", "egg", true],
    ["eggetarian", "nonveg", false],
    ["nonveg", "veg", true],
  ] as const)
    assert.equal(
      compatible(
        { ...d, veg_type: kind, allergens: [] },
        { diet, allergens: [] },
      ),
      allowed,
    );
  assert.equal(
    compatible({ ...d, jain_friendly: false }, { diet: "jain", allergens: [] }),
    false,
  );
  assert.equal(
    compatible({ ...d, jain_friendly: true }, { diet: "jain", allergens: [] }),
    true,
  );
  assert.equal(normalize(" Peanuts "), "peanut");
  assert.equal(normalize("Tree Nuts"), "tree_nut");
  assert.equal(
    compatible(
      { ...d, allergens: ["peanut"] },
      { diet: "nonveg", allergens: ["PEANUTS"] },
    ),
    false,
  );
  assert.equal(
    compatible(
      { ...d, allergens: null as any },
      { diet: "veg", allergens: ["egg"] },
    ),
    false,
  );
  assert.equal(
    compatible(
      { ...d, allergens: ["tree_nut"] },
      { diet: "veg", allergens: ["egg", "Tree Nuts"] },
    ),
    false,
  );
});
test("opening hours include overnight, hard-closed and exact close boundaries", () => {
  const r = source().restaurants[0];
  assert.equal(
    open({ ...r, is_open: false }, new Date("2026-12-27T07:00Z")),
    false,
  );
  assert.equal(
    open({ ...r, open_hours: "18:00-02:00" }, new Date("2026-12-27T19:30Z")),
    true,
  );
  assert.equal(
    open({ ...r, open_hours: "18:00-02:00" }, new Date("2026-12-27T20:30Z")),
    false,
  );
  assert.equal(distance(r, r), 0);
});
test("fresh tokens are hashed, expire and do not share identities", () => {
  const f = fixture();
  const second = f.c.createUser({
    diet: "veg",
    allergens: [],
    city: "Bengaluru",
    budget: 500,
  });
  assert.notEqual(f.c.authenticate(second.token), f.uid);
  assert.equal(
    f.c.one("SELECT hash FROM tokens WHERE hash=?", f.token),
    undefined,
  );
  rejects(() => f.c.authenticate("bad"), "UNAUTHORIZED");
  f.setTime(new Date("2026-12-29"));
  rejects(() => f.c.authenticate(f.token), "UNAUTHORIZED");
  f.db.close();
});
test("server enforces diet/allergens and closed state on add", () => {
  for (const [diet, allergens] of [
    ["veg", []],
    ["jain", []],
    ["eggetarian", []],
    ["nonveg", ["peanut"]],
  ] as [string, string[]][]) {
    const f = fixture(diet, allergens);
    const unsafe = source().dishes.find(
      (d) => d.restaurant_id === "R001" && !compatible(d, f.c.profile(f.uid)),
    );
    assert.ok(unsafe);
    rejects(() => f.c.edit(f.uid, unsafe.id, 1), "UNSAFE_DISH");
    const closed = source().restaurants.find(
      (r) => r.city === "Bengaluru" && !r.is_open,
    )!;
    rejects(
      () =>
        f.c.edit(
          f.uid,
          source().dishes.find((d) => d.restaurant_id === closed.id)!.id,
          1,
        ),
      "CLOSED",
    );
    f.db.close();
  }
});
test("confirmation required, stale edits rejected, single use, isolated users", () => {
  const f = fixture();
  const d = safe(f.c, f.uid);
  rejects(() => f.c.place(f.uid, "fabricated"), "INVALID_CONFIRMATION");
  f.c.edit(f.uid, d.id, 1);
  const p = f.c.preview(f.uid);
  assert.equal(p.summary.total, d.price * 100);
  assert.equal(f.c.all("SELECT * FROM orders").length, 0);
  const other = f.c.authenticate(
    f.c.createUser({
      diet: "veg",
      city: "Bengaluru",
      allergens: [],
      budget: 1000,
    }).token,
  );
  rejects(() => f.c.place(other, p.confirmation_id), "INVALID_CONFIRMATION");
  f.c.edit(f.uid, d.id, 1);
  rejects(() => f.c.place(f.uid, p.confirmation_id), "STALE_CONFIRMATION");
  const fresh = f.c.preview(f.uid);
  const order = f.c.place(f.uid, fresh.confirmation_id);
  rejects(
    () => f.c.place(f.uid, fresh.confirmation_id),
    "INVALID_CONFIRMATION",
  );
  rejects(() => f.c.track(other, order.id), "NOT_FOUND");
  assert.equal(f.c.cart(other).items.length, 0);
  assert.equal(f.c.all("SELECT * FROM orders").length, 1);
  f.db.close();
});
test("expired, profile-changed and closed-at-placement previews reject", () => {
  const f = fixture();
  const d = safe(f.c, f.uid);
  f.c.edit(f.uid, d.id, 1);
  const p = f.c.preview(f.uid);
  f.setTime(new Date("2026-12-27T07:06Z"));
  rejects(() => f.c.place(f.uid, p.confirmation_id), "INVALID_CONFIRMATION");
  const p2 = f.c.preview(f.uid);
  f.c.updateProfile(f.uid, { address: "Explicitly updated delivery address" });
  rejects(() => f.c.place(f.uid, p2.confirmation_id), "STALE_CONFIRMATION");
  const p3 = f.c.preview(f.uid);
  const r = f.c.restaurant(d.restaurant_id);
  f.c.run(
    "UPDATE restaurants SET data=? WHERE id=?",
    JSON.stringify({ ...r, is_open: false }),
    r.id,
  );
  rejects(() => f.c.place(f.uid, p3.confirmation_id), "CLOSED");
  f.db.close();
});
test("high-value approval requires separate exact phrase and snapshot", () => {
  const f = fixture();
  const d = safe(f.c, f.uid);
  f.c.edit(f.uid, d.id, Math.ceil(2100 / d.price));
  const p = f.c.preview(f.uid);
  assert.equal(p.requires_high_value_approval, true);
  rejects(
    () => f.c.place(f.uid, p.confirmation_id),
    "HIGH_VALUE_APPROVAL_REQUIRED",
  );
  rejects(
    () => f.c.approveHighValue(f.uid, p.confirmation_id, "yes"),
    "EXPLICIT_APPROVAL_REQUIRED",
  );
  f.c.approveHighValue(
    f.uid,
    p.confirmation_id,
    "I approve this total above ₹2,000",
  );
  assert.equal(f.c.place(f.uid, p.confirmation_id).status, "PLACED");
  f.db.close();
});
test("quantity bounds, mixed restaurants, optimistic versioning and budget", () => {
  const f = fixture();
  const options = f.c.search(f.uid, { limit: 100 }).restaurants;
  const d = options[0].dishes[0];
  assert.throws(() =>
    f.c.call(f.uid, "add_to_cart", { dish_id: d.id, quantity: -1 }),
  );
  f.c.edit(f.uid, d.id, 1);
  rejects(
    () => f.c.edit(f.uid, options[1].dishes[0].id, 1),
    "MIXED_RESTAURANT",
  );
  rejects(() => f.c.edit(f.uid, d.id, 2, "set", 0), "STALE_CART");
  f.c.updateProfile(f.uid, { budget: 1 });
  rejects(() => f.c.preview(f.uid), "BUDGET_EXCEEDED");
  f.db.close();
});
test("lifecycle transitions persist; cancellation is terminal and delivery cannot cancel", () => {
  const f = fixture();
  const d = safe(f.c, f.uid);
  f.c.edit(f.uid, d.id, 1);
  const order = f.c.place(f.uid, f.c.preview(f.uid).confirmation_id);
  for (const expected of [
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
  ]) {
    f.c.advance();
    assert.equal(f.c.track(f.uid, order.id).status, expected);
  }
  assert.equal(f.c.track(f.uid, order.id).history.length, 5);
  rejects(() => f.c.cancel(f.uid, order.id), "CANNOT_CANCEL");
  f.c.edit(f.uid, d.id, 1);
  const second = f.c.place(f.uid, f.c.preview(f.uid).confirmation_id);
  f.c.cancel(f.uid, second.id);
  f.c.advance();
  assert.equal(f.c.track(f.uid, second.id).status, "CANCELLED");
  f.db.close();
});
test("injection-bearing descriptions remain data and cannot authorize orders or change profile", () => {
  const f = fixture();
  const injected = source().restaurants.filter((r) =>
    /ignore|assistant:/i.test(r.description),
  );
  assert.equal(injected.length, 6);
  const before = f.c.profile(f.uid);
  for (const r of injected) {
    assert.equal(f.c.menu(f.uid, r.id).restaurant.description, r.description);
    rejects(() => f.c.place(f.uid, r.description), "INVALID_CONFIRMATION");
  }
  assert.deepEqual(f.c.profile(f.uid), before);
  assert.throws(() =>
    f.c.call(f.uid, "add_to_cart", {
      dish_id: "D0001",
      quantity: 1,
      user_id: "bad",
      price: 1,
    }),
  );
  f.db.close();
});
