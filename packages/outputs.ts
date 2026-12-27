import { z } from "zod";
const dish = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string()),
  price: z.number().positive().describe("Source dish price in rupees"),
  prep_minutes: z.number(),
  rating: z.number(),
});
const restaurant = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number(),
  description: z.string().optional(),
  orderable: z.boolean().optional(),
});
const cart = z.object({
  id: z.string(),
  version: z.number().int(),
  currency: z.literal("INR"),
  items: z.array(
    dish.extend({
      quantity: z.number().int().positive(),
      unit_price: z.number().int(),
      line_total: z.number().int(),
    }),
  ),
  restaurant: z.object({ id: z.string(), name: z.string() }).nullable(),
  subtotal: z.number().int(),
  delivery_fee: z.number().int(),
  taxes: z.number().int(),
  total: z.number().int(),
  estimated_eta: z.number().nullable(),
  warnings: z.array(z.string()),
});
const snapshot = cart.extend({
  profile: z.object({
    diet: z.string(),
    allergens: z.array(z.string()),
    city: z.string(),
    address: z.string(),
    lat: z.number(),
    lng: z.number(),
    budget: z.number(),
  }),
  profile_version: z.number(),
  request_policy: z.record(z.string(), z.unknown()),
});
const order = z.object({
  id: z.string(),
  status: z.enum([
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "CANCELLED",
  ]),
  created_at: z.number(),
  snapshot,
  history: z.array(
    z.object({ status: z.string(), at: z.number(), metadata: z.string() }),
  ),
});
const data = {
  search_restaurants: z.object({
    restaurants: z.array(
      restaurant.extend({
        dishes: z.array(
          dish.extend({ estimated_eta: z.number(), allergen_note: z.string() }),
        ),
      }),
    ),
    total_matches: z.number(),
    budget_interpretation: z.string(),
    estimated: z.boolean(),
    no_results_reason: z.enum(["CITY_CLOSED", "NO_SAFE_MATCH"]).nullable(),
    availability: z.object({
      city: z.string(),
      total_restaurants: z.number().int(),
      open_restaurants: z.number().int(),
      opening_hours: z.array(z.string()),
      checked_at: z.string(),
      time_zone: z.literal("Asia/Kolkata"),
    }),
  }),
  get_menu: z.object({
    restaurant,
    dishes: z.array(
      dish.extend({ compatible: z.boolean(), estimated_eta: z.number() }),
    ),
  }),
  add_to_cart: cart,
  view_cart: cart,
  preview_order: z.object({
    confirmation_id: z.string(),
    expires_at: z.number(),
    summary: snapshot,
    requires_high_value_approval: z.boolean(),
    message: z.string(),
  }),
  place_order: order,
  track_order: order,
  cancel_order: order,
};
export const toolOutputs = Object.fromEntries(
  Object.entries(data).map(([name, schema]) => [
    name,
    z.object({
      ok: z.boolean(),
      data: schema.optional(),
      error: z.object({ code: z.string(), message: z.string() }).optional(),
    }),
  ]),
) as unknown as { [K in keyof typeof data]: z.ZodType };
