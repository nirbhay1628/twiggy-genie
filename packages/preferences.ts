import { normalize } from "./safety.ts";
// Conservative extraction only. Unknown/ambiguous preferences are left to clarification.
export function requestPreferences(text: string) {
  const lower = text.toLowerCase();
  const exclusions: string[] = [];
  for (const name of [
    "peanut",
    "dairy",
    "gluten",
    "soy",
    "egg",
    "shellfish",
    "tree nut",
  ])
    if (
      new RegExp(
        `(?:no|without|allergic to)\\s+${name}s?\\b|${name}[ -]free`,
      ).test(lower)
    )
      exclusions.push(normalize(name));
  const budget = /under\s*(?:₹|rs\.?\s*)?(\d+(?:\.\d+)?)/i.exec(text);
  const max_eta = /(?:in|within)\s*(\d+)\s*minutes/i.exec(text);
  const diet = /\bjain\b/.test(lower)
    ? "jain"
    : /\bvegetarian\b/.test(lower)
      ? "veg"
      : undefined;
  return {
    ...(exclusions.length ? { allergens: exclusions } : {}),
    ...(budget ? { budget: Number(budget[1]) } : {}),
    ...(max_eta ? { max_eta: Number(max_eta[1]) } : {}),
    ...(diet ? { diet } : {}),
    ...(/less spicy|mild/.test(lower) ? { max_spice: 2 } : {}),
  };
}
