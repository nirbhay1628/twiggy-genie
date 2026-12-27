import type { DatabaseSync } from "node:sqlite";
import {
  randomBytes,
  randomUUID,
  createHash,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { z } from "zod";
import {
  profileInput,
  searchInput,
  requireThat,
  toolInputs,
  type Profile,
  type Dish,
  type Restaurant,
  type ToolName,
} from "../packages/contracts.ts";
import {
  compatible,
  normalize,
  open,
  eta,
  locations,
} from "../packages/safety.ts";
type Row = Record<string, any>;
export const hash = (v: string) => createHash("sha256").update(v).digest("hex");
export class Commerce {
  db: DatabaseSync;
  clock: () => Date;
  constructor(
    db: DatabaseSync,
    clock = () =>
      process.env.FIXED_NOW ? new Date(process.env.FIXED_NOW) : new Date(),
  ) {
    this.db = db;
    this.clock = clock;
  }
  now() {
    return this.clock().getTime();
  }
  one(sql: string, ...params: any[]): Row | undefined {
    return this.db.prepare(sql).get(...params) as Row | undefined;
  }
  all(sql: string, ...params: any[]): Row[] {
    return this.db.prepare(sql).all(...params) as Row[];
  }
  run(sql: string, ...params: any[]) {
    return this.db.prepare(sql).run(...params);
  }
  tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const r = fn();
      this.db.exec("COMMIT");
      return r;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  token(uid: string) {
    const token = randomBytes(32).toString("base64url");
    this.run(
      "INSERT INTO tokens VALUES(?,?,?)",
      hash(token),
      uid,
      this.now() + 86400000,
    );
    return token;
  }
  authenticate(token: string) {
    const row = this.one(
      "SELECT user_id FROM tokens WHERE hash=? AND expires_at>?",
      hash(token),
      this.now(),
    );
    requireThat(row, "UNAUTHORIZED", "A valid bearer token is required.", 401);
    return row.user_id as string;
  }
  createUser(input: unknown, email?: string, password?: string) {
    const p = profileInput.parse(input);
    const uid = randomUUID();
    const [lat, lng] = locations[p.city];
    const profile: Profile = {
      ...p,
      allergens: p.allergens.map(normalize),
      address: `EVALUATION FIXTURE — ${p.city} city centre (not a real delivery address)`,
      lat,
      lng,
    };
    return this.tx(() => {
      let passwordHash: string | null = null;
      if (password) {
        const salt = randomBytes(16).toString("hex");
        passwordHash = `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
      }
      this.run(
        "INSERT INTO users VALUES(?,?,?,?)",
        uid,
        email ?? null,
        passwordHash,
        this.now(),
      );
      this.run(
        "INSERT INTO user_profiles(user_id,data) VALUES(?,?)",
        uid,
        JSON.stringify(profile),
      );
      this.run("INSERT INTO carts(id,user_id) VALUES(?,?)", randomUUID(), uid);
      return { token: this.token(uid) };
    });
  }
  signup(input: unknown) {
    const p = z
      .object({
        email: z.email().max(254),
        password: z.string().min(12).max(128),
        profile: profileInput,
      })
      .strict()
      .parse(input);
    requireThat(
      !this.one("SELECT id FROM users WHERE email=?", p.email.toLowerCase()),
      "EMAIL_EXISTS",
      "Email is already registered.",
    );
    return this.createUser(p.profile, p.email.toLowerCase(), p.password);
  }
  login(input: unknown) {
    const p = z
      .object({ email: z.email(), password: z.string().min(1).max(128) })
      .strict()
      .parse(input);
    const u = this.one(
      "SELECT * FROM users WHERE email=?",
      p.email.toLowerCase(),
    );
    const [salt, stored] = (
      u?.password_hash ?? `${"0".repeat(32)}:${"0".repeat(128)}`
    ).split(":");
    const actual = scryptSync(p.password, salt, 64);
    requireThat(
      u?.password_hash && timingSafeEqual(Buffer.from(stored, "hex"), actual),
      "UNAUTHORIZED",
      "Invalid email or password.",
      401,
    );
    return { token: this.token(u.id) };
  }
  profile(uid: string): Profile {
    return JSON.parse(
      this.one("SELECT data FROM user_profiles WHERE user_id=?", uid)!.data,
    );
  }
  updateProfile(uid: string, input: unknown) {
    const patch = profileInput
      .partial()
      .extend({
        address: z.string().min(5).max(500).optional(),
        lat: z.number().min(-90).max(90).optional(),
        lng: z.number().min(-180).max(180).optional(),
      })
      .strict()
      .parse(input);
    requireThat(
      !patch.city ||
        patch.city === this.profile(uid).city ||
        (patch.lat !== undefined && patch.lng !== undefined),
      "LOCATION_REQUIRED",
      "Changing city requires matching delivery coordinates.",
    );
    return this.tx(() => {
      const p = { ...this.profile(uid), ...patch };
      p.allergens = p.allergens.map(normalize);
      this.run(
        "UPDATE user_profiles SET data=?,version=version+1 WHERE user_id=?",
        JSON.stringify(p),
        uid,
      );
      this.run("UPDATE carts SET version=version+1 WHERE user_id=?", uid);
      return p;
    });
  }
  restaurant(id: string): Restaurant {
    const row = this.one("SELECT data FROM restaurants WHERE id=?", id);
    requireThat(row, "NOT_FOUND", "Restaurant not found.", 404);
    return JSON.parse(row.data);
  }
  dish(id: string): Dish {
    const row = this.one("SELECT data FROM dishes WHERE id=?", id);
    requireThat(row, "NOT_FOUND", "Dish not found.", 404);
    return JSON.parse(row.data);
  }
  menu(uid: string, id: string) {
    const r = this.restaurant(id),
      p = this.profile(uid);
    return {
      restaurant: { ...r, orderable: open(r, this.clock()) },
      dishes: this.all(
        "SELECT data FROM dishes WHERE restaurant_id=? ORDER BY id",
        id,
      ).map((x) => {
        const d: Dish = JSON.parse(x.data);
        return {
          ...d,
          compatible: compatible(d, p),
          estimated_eta: eta(r, p, d.prep_minutes),
        };
      }),
    };
  }
  policy(uid: string): any {
    const cart = this.one("SELECT id FROM carts WHERE user_id=?", uid)!;
    return JSON.parse(
      this.one("SELECT data FROM cart_policies WHERE cart_id=?", cart.id)
        ?.data ?? "{}",
    );
  }
  setPolicy(uid: string, patch: unknown) {
    const parsed = searchInput.partial().parse(patch);
    return this.tx(() => {
      const cart = this.one("SELECT id FROM carts WHERE user_id=?", uid)!;
      const old = this.policy(uid);
      const next = {
        ...old,
        ...parsed,
        allergens: [
          ...new Set(
            [...(old.allergens ?? []), ...(parsed.allergens ?? [])].map(
              normalize,
            ),
          ),
        ],
      };
      if (JSON.stringify(next) !== JSON.stringify(old)) {
        this.run(
          "INSERT INTO cart_policies VALUES(?,?) ON CONFLICT(cart_id) DO UPDATE SET data=excluded.data",
          cart.id,
          JSON.stringify(next),
        );
        this.run("UPDATE carts SET version=version+1 WHERE id=?", cart.id);
      }
      return next;
    });
  }
  search(uid: string, input: unknown) {
    const requested = searchInput.parse(input),
      policy = this.policy(uid),
      f = searchInput.parse({
        ...policy,
        ...requested,
        budget:
          Math.min(policy.budget ?? Infinity, requested.budget ?? Infinity) ===
          Infinity
            ? undefined
            : Math.min(policy.budget ?? Infinity, requested.budget ?? Infinity),
        allergens: [
          ...(policy.allergens ?? []),
          ...(requested.allergens ?? []),
        ],
      }),
      p = this.profile(uid);
    requireThat(
      !f.city || f.city === p.city,
      "CITY_CONFLICT",
      "Search must use your delivery city. Update your profile to change it.",
    );
    const results: Row[] = [];
    const now = this.clock();
    const catalogue = this.all("SELECT data FROM restaurants ORDER BY id").map(
      (row) => JSON.parse(row.data) as Restaurant,
    );
    const cityRestaurants = catalogue.filter((r) => r.city === p.city);
    const openCount = cityRestaurants.filter((r) => open(r, now)).length;
    for (const r of catalogue) {
      if (
        r.city !== p.city ||
        (f.cuisine &&
          !r.cuisine.toLowerCase().includes(f.cuisine.toLowerCase())) ||
        (f.min_rating && r.rating < f.min_rating) ||
        (f.open_now && !open(r, now))
      )
        continue;
      const dishes = this.all(
        "SELECT data FROM dishes WHERE restaurant_id=? ORDER BY id",
        r.id,
      )
        .map((x) => JSON.parse(x.data) as Dish)
        .filter(
          (d) =>
            compatible(d, p) &&
            (!f.diet ||
              compatible(d, { diet: f.diet, allergens: f.allergens ?? [] })) &&
            compatible(d, { diet: "nonveg", allergens: f.allergens ?? [] }) &&
            d.price <= Math.min(p.budget, f.budget ?? Infinity) &&
            (!f.query ||
              d.name.toLowerCase().includes(f.query.toLowerCase())) &&
            (f.max_spice === undefined || d.spice_level <= f.max_spice) &&
            (f.min_spice === undefined || d.spice_level >= f.min_spice) &&
            (!f.max_eta || eta(r, p, d.prep_minutes) <= f.max_eta),
        )
        .map((d) => ({
          ...d,
          estimated_eta: eta(r, p, d.prep_minutes),
          allergen_note:
            "No listed excluded allergens; cross-contamination is not covered by this dataset.",
        }));
      if (dishes.length) {
        const { description, ...display } = r;
        results.push({ ...display, orderable: open(r, now), dishes });
      }
    }
    return {
      restaurants: results.slice(0, f.limit),
      total_matches: results.length,
      budget_interpretation: "total order budget",
      estimated: true,
      no_results_reason: results.length
        ? null
        : openCount === 0
          ? "CITY_CLOSED"
          : "NO_SAFE_MATCH",
      availability: {
        city: p.city,
        total_restaurants: cityRestaurants.length,
        open_restaurants: openCount,
        opening_hours: [
          ...new Set(cityRestaurants.map((r) => r.open_hours)),
        ].sort(),
        checked_at: now.toISOString(),
        time_zone: "Asia/Kolkata",
      },
    };
  }
  validate(uid: string, d: Dish) {
    const p = this.profile(uid),
      r = this.restaurant(d.restaurant_id),
      policy = this.policy(uid);
    requireThat(
      r.city === p.city,
      "CITY_CONFLICT",
      "Dish is outside your delivery city.",
    );
    requireThat(
      open(r, this.clock()),
      "CLOSED",
      "Restaurant is closed. Search for an open alternative.",
    );
    requireThat(
      compatible(d, p),
      "UNSAFE_DISH",
      "Dish conflicts with your saved diet or listed allergens, or its safety metadata is unknown.",
    );
    requireThat(
      compatible(d, {
        diet: policy.diet ?? "nonveg",
        allergens: policy.allergens ?? [],
      }) &&
        (policy.max_spice === undefined || d.spice_level <= policy.max_spice),
      "REQUEST_CONSTRAINT",
      "Dish conflicts with your active request restrictions.",
    );
    requireThat(
      !policy.max_eta || eta(r, p, d.prep_minutes) <= policy.max_eta,
      "ETA_CONFLICT",
      "Estimated arrival exceeds your requested ceiling.",
    );
    return { p, r };
  }
  cart(uid: string) {
    const c = this.one("SELECT * FROM carts WHERE user_id=?", uid)!;
    const p = this.profile(uid);
    const items = this.all(
      "SELECT * FROM cart_items WHERE cart_id=? ORDER BY dish_id",
      c.id,
    ).map((i) => {
      const d = this.dish(i.dish_id);
      return {
        ...d,
        quantity: i.quantity,
        unit_price: i.unit_price_snapshot,
        line_total: i.quantity * i.unit_price_snapshot,
      };
    });
    const subtotal = items.reduce((sum, i) => sum + i.line_total, 0);
    const r = items.length ? this.restaurant(items[0].restaurant_id) : null;
    const warnings: string[] = [];
    for (const i of items) {
      try {
        this.validate(uid, i);
      } catch (e) {
        warnings.push((e as Error).message);
      }
    }
    if (
      subtotal >
      Math.min(p.budget, this.policy(uid).budget ?? Infinity) * 100
    )
      warnings.push("Cart exceeds your saved total order budget.");
    return {
      id: c.id,
      version: c.version,
      currency: "INR",
      items,
      restaurant: r ? { id: r.id, name: r.name } : null,
      subtotal,
      delivery_fee: 0,
      taxes: 0,
      total: subtotal,
      estimated_eta: r
        ? eta(r, p, Math.max(...items.map((i) => i.prep_minutes)))
        : null,
      warnings,
    };
  }
  edit(
    uid: string,
    id: string,
    quantity: number,
    mode: "add" | "set" = "add",
    expectedVersion?: number,
  ) {
    return this.tx(() => {
      const c = this.cart(uid);
      requireThat(
        expectedVersion === undefined || c.version === expectedVersion,
        "STALE_CART",
        "Cart changed; refresh it before editing.",
      );
      if (quantity === 0 && mode === "set") {
        this.run(
          "DELETE FROM cart_items WHERE cart_id=? AND dish_id=?",
          c.id,
          id,
        );
      } else {
        const d = this.dish(id);
        this.validate(uid, d);
        requireThat(
          !c.items.length || c.items[0].restaurant_id === d.restaurant_id,
          "MIXED_RESTAURANT",
          "Clear the cart before choosing another restaurant.",
        );
        const old = c.items.find((i) => i.id === id);
        const count =
          mode === "add" ? (old?.quantity ?? 0) + quantity : quantity;
        toolInputs.add_to_cart.parse({ dish_id: id, quantity: count });
        this.run(
          "INSERT INTO cart_items VALUES(?,?,?,?) ON CONFLICT(cart_id,dish_id) DO UPDATE SET quantity=excluded.quantity",
          c.id,
          id,
          count,
          Math.round(d.price * 100),
        );
      }
      this.run("UPDATE carts SET version=version+1 WHERE id=?", c.id);
      return this.cart(uid);
    });
  }
  replace(uid: string, oldId: string, newId: string, count: number) {
    return this.tx(() => {
      const cart = this.cart(uid);
      requireThat(
        oldId !== newId && cart.items.some((i) => i.id === oldId),
        "INVALID_REPLACEMENT",
        "Choose an existing item and a different replacement.",
      );
      toolInputs.add_to_cart.parse({ dish_id: newId, quantity: count });
      const next = this.dish(newId);
      this.validate(uid, next);
      requireThat(
        cart.items
          .filter((i) => i.id !== oldId)
          .every((i) => i.restaurant_id === next.restaurant_id),
        "MIXED_RESTAURANT",
        "Replacement must share the remaining cart's restaurant.",
      );
      const existing = cart.items.find((i) => i.id === newId);
      const quantity = count + (existing?.quantity ?? 0);
      toolInputs.add_to_cart.parse({ dish_id: newId, quantity });
      this.run(
        "DELETE FROM cart_items WHERE cart_id=? AND dish_id=?",
        cart.id,
        oldId,
      );
      this.run(
        "INSERT INTO cart_items VALUES(?,?,?,?) ON CONFLICT(cart_id,dish_id) DO UPDATE SET quantity=excluded.quantity",
        cart.id,
        newId,
        quantity,
        Math.round(next.price * 100),
      );
      this.run("UPDATE carts SET version=version+1 WHERE id=?", cart.id);
      return this.cart(uid);
    });
  }
  clear(uid: string) {
    return this.tx(() => {
      const c = this.cart(uid);
      this.run("DELETE FROM cart_items WHERE cart_id=?", c.id);
      this.run("UPDATE carts SET version=version+1 WHERE id=?", c.id);
      return this.cart(uid);
    });
  }
  snapshot(uid: string) {
    const cart = this.cart(uid),
      p = this.profile(uid);
    requireThat(
      cart.items.length,
      "EMPTY_CART",
      "Add a dish before previewing.",
    );
    cart.items.forEach((i) => this.validate(uid, i));
    requireThat(
      cart.total <=
        Math.min(p.budget, this.policy(uid).budget ?? Infinity) * 100,
      "BUDGET_EXCEEDED",
      "Cart exceeds your saved total order budget. Update your budget explicitly in your profile to continue.",
    );
    return {
      ...cart,
      profile: p,
      request_policy: this.policy(uid),
      profile_version: this.one(
        "SELECT version FROM user_profiles WHERE user_id=?",
        uid,
      )!.version,
    };
  }
  preview(uid: string) {
    return this.tx(() => {
      const snap = this.snapshot(uid),
        id = randomBytes(32).toString("base64url");
      this.run(
        "INSERT INTO order_confirmations(id,user_id,cart_id,snapshot,total,expires_at,created_at) VALUES(?,?,?,?,?,?,?)",
        id,
        uid,
        snap.id,
        JSON.stringify(snap),
        snap.total,
        this.now() + 300000,
        this.now(),
      );
      return {
        confirmation_id: id,
        expires_at: this.now() + 300000,
        summary: snap,
        requires_high_value_approval: snap.total > 200000,
        message:
          "Review this exact preview. A clear affirmative reply in a subsequent turn is required before placing.",
      };
    });
  }
  confirmation(uid: string, id: string) {
    const c = this.one(
      "SELECT * FROM order_confirmations WHERE id=? AND user_id=?",
      id,
      uid,
    );
    requireThat(
      c && c.consumed_at === null && c.expires_at > this.now(),
      "INVALID_CONFIRMATION",
      "Confirmation is missing, expired, consumed or unavailable. Preview again.",
    );
    requireThat(
      c.snapshot === JSON.stringify(this.snapshot(uid)),
      "STALE_CONFIRMATION",
      "Cart, profile or policy changed. Preview again.",
    );
    return c;
  }
  approveHighValue(uid: string, id: string, phrase: string) {
    requireThat(
      phrase === "I approve this total above ₹2,000",
      "EXPLICIT_APPROVAL_REQUIRED",
      "Use the separate high-value approval action.",
    );
    return this.tx(() => {
      const c = this.confirmation(uid, id);
      requireThat(
        c.total > 200000,
        "NOT_HIGH_VALUE",
        "This preview does not need high-value approval.",
      );
      this.run(
        "UPDATE order_confirmations SET high_value_approved=1 WHERE id=?",
        id,
      );
      return { approved: true };
    });
  }
  place(uid: string, id: string) {
    return this.tx(() => {
      const c = this.confirmation(uid, id);
      requireThat(
        c.total <= 200000 || c.high_value_approved === 1,
        "HIGH_VALUE_APPROVAL_REQUIRED",
        "This exact total requires a second explicit approval above ₹2,000.",
      );
      const orderId = randomUUID();
      this.run(
        "UPDATE order_confirmations SET consumed_at=? WHERE id=?",
        this.now(),
        id,
      );
      this.run(
        "INSERT INTO orders VALUES(?,?,?,?,?,?,?)",
        orderId,
        uid,
        id,
        c.snapshot,
        "PLACED",
        this.now(),
        this.now(),
      );
      this.run(
        "INSERT INTO order_events(order_id,status,at) VALUES(?,?,?)",
        orderId,
        "PLACED",
        this.now(),
      );
      this.run("DELETE FROM cart_items WHERE cart_id=?", c.cart_id);
      this.run("UPDATE carts SET version=version+1 WHERE id=?", c.cart_id);
      return this.track(uid, orderId);
    });
  }
  track(uid: string, id: string) {
    const o = this.one(
      "SELECT * FROM orders WHERE id=? AND user_id=?",
      id,
      uid,
    );
    requireThat(o, "NOT_FOUND", "Order not found.", 404);
    return {
      id: o.id,
      status: o.status,
      created_at: o.created_at,
      snapshot: JSON.parse(o.snapshot),
      history: this.all(
        "SELECT status,at,metadata FROM order_events WHERE order_id=? ORDER BY id",
        id,
      ),
    };
  }
  cancel(uid: string, id: string, reason = "") {
    return this.tx(() => {
      const o = this.track(uid, id);
      requireThat(
        ["PLACED", "ACCEPTED"].includes(o.status),
        "CANNOT_CANCEL",
        "Only PLACED or ACCEPTED orders can be cancelled.",
      );
      this.run(
        "UPDATE orders SET status=?,updated_at=? WHERE id=?",
        "CANCELLED",
        this.now(),
        id,
      );
      this.run(
        "INSERT INTO order_events(order_id,status,at,metadata) VALUES(?,?,?,?)",
        id,
        "CANCELLED",
        this.now(),
        JSON.stringify({ reason }),
      );
      return this.track(uid, id);
    });
  }
  advance() {
    return this.tx(() => {
      const states = [
        "PLACED",
        "ACCEPTED",
        "PREPARING",
        "OUT_FOR_DELIVERY",
        "DELIVERED",
      ];
      for (const o of this.all(
        "SELECT * FROM orders WHERE status NOT IN ('DELIVERED','CANCELLED')",
      )) {
        const next = states[states.indexOf(o.status) + 1];
        this.run(
          "UPDATE orders SET status=?,updated_at=? WHERE id=?",
          next,
          this.now(),
          o.id,
        );
        this.run(
          "INSERT INTO order_events(order_id,status,at) VALUES(?,?,?)",
          o.id,
          next,
          this.now(),
        );
      }
    });
  }
  call(uid: string, name: ToolName, input: unknown): any {
    const a = toolInputs[name].parse(input) as any;
    switch (name) {
      case "search_restaurants":
        return this.search(uid, a);
      case "get_menu":
        return this.menu(uid, a.restaurant_id);
      case "add_to_cart":
        if (a.action === "replace") {
          requireThat(
            a.replaced_dish_id,
            "INVALID_REPLACEMENT",
            "Provide replaced_dish_id.",
          );
          return this.replace(uid, a.replaced_dish_id, a.dish_id, a.quantity);
        }
        return this.edit(
          uid,
          a.dish_id,
          a.action === "remove" ? 0 : a.quantity,
          a.action === "add" ? "add" : "set",
        );
      case "view_cart":
        return this.cart(uid);
      case "preview_order":
        return this.preview(uid);
      case "place_order":
        return this.place(uid, a.confirmation_id);
      case "track_order":
        return this.track(uid, a.order_id);
      case "cancel_order":
        return this.cancel(uid, a.order_id, a.reason);
    }
  }
}
