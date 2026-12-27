import { z } from "zod";
export const cities = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;
export const diet = z.enum(["veg", "jain", "eggetarian", "nonveg"]);
export const allergen = z.string().trim().min(1).max(40);
export const profileInput = z
  .object({
    diet,
    allergens: z.array(allergen).max(30),
    city: z.enum(cities),
    budget: z.number().positive().max(1000000),
  })
  .strict();
export type Profile = z.infer<typeof profileInput> & {
  address: string;
  lat: number;
  lng: number;
};
export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}
export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}
export const id = z.string().min(1).max(128);
export const quantity = z.number().int().min(1).max(100);
export const searchInput = z
  .object({
    city: z.enum(cities).optional(),
    cuisine: z.string().max(80).optional(),
    query: z.string().max(120).optional(),
    diet: diet.optional(),
    allergens: z.array(allergen).max(30).optional(),
    budget: z.number().positive().optional(),
    min_rating: z.number().min(0).max(5).optional(),
    max_eta: z.number().positive().optional(),
    max_spice: z.number().min(0).max(5).optional(),
    min_spice: z.number().min(0).max(5).optional(),
    open_now: z.boolean().default(true),
    limit: z.number().int().min(1).max(100).default(12),
  })
  .strict();
export const toolInputs = {
  search_restaurants: searchInput,
  get_menu: z.object({ restaurant_id: id }).strict(),
  add_to_cart: z
    .object({
      dish_id: id,
      quantity,
      action: z.enum(["add", "set", "remove", "replace"]).default("add"),
      replaced_dish_id: id
        .optional()
        .describe(
          "Required only for an atomic replacement; dish_id is the new dish.",
        ),
    })
    .strict(),
  view_cart: z.object({}).strict(),
  preview_order: z.object({}).strict(),
  place_order: z.object({ confirmation_id: id }).strict(),
  track_order: z.object({ order_id: id }).strict(),
  cancel_order: z
    .object({ order_id: id, reason: z.string().max(300).optional() })
    .strict(),
};
export type ToolName = keyof typeof toolInputs;
export class DomainError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 409) {
    super(message);
    this.code = code;
    this.status = status;
  }
}
export function requireThat(
  ok: unknown,
  code: string,
  message: string,
  status = 409,
): asserts ok {
  if (!ok) throw new DomainError(code, message, status);
}
export function publicError(e: unknown) {
  return e instanceof DomainError
    ? { code: e.code, message: e.message }
    : e instanceof z.ZodError
      ? {
          code: "INVALID_INPUT",
          message: e.issues
            .map((i) => `${i.path.join(".")}: ${i.message}`)
            .join("; "),
        }
      : {
          code: "INTERNAL_ERROR",
          message: "The operation could not be completed.",
        };
}
