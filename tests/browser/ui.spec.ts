import { test, expect } from "@playwright/test";
test("high-value checkout requires the separate explicit approval action", async ({
  page,
}) => {
  await page.goto("/");
  await page.locator("[name=budget]").fill("10000");
  await page.getByRole("button", { name: "Meet your Genie" }).click();
  await expect(page.locator("#setup")).toBeHidden();
  await expect(page.locator("#clock-banner")).toContainText("Demo clock:");
  await page.locator("#chat-input").fill("Add D0001 quantity 7");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.locator(".preview-card")).toBeVisible();
  await page.getByRole("button", { name: "Confirm this order" }).click();
  await expect(page.locator("#conversation")).toContainText(
    "second explicit approval",
  );
  await expect(page.locator("#tracking")).toBeHidden();
  await page
    .getByRole("button", {
      name: "I approve this total above ₹2,000",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("button", { name: "Additional approval recorded" }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Confirm this order" }).click();
  await expect(page.locator("#tracking")).toBeVisible();
});
test("desktop: discovery → real MCP cart → preview → confirmation → tracking", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: /A little hungry/ }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Meet your Genie" }).click();
  await expect(page.locator("#setup")).toBeHidden();
  await page.getByRole("button", { name: "Something under ₹350" }).click();
  await expect(page.locator(".dish-card").first()).toBeVisible();
  await page.locator(".dish-card button").first().click();
  await expect(page.locator(".preview-card")).toBeVisible();
  await expect(page.locator("#item-count")).toHaveText("1");
  await page.getByRole("button", { name: "Confirm this order" }).click();
  await expect(page.locator("#tracking")).toBeVisible();
  await expect(page.locator("#tracking")).toContainText("PLACED");
  expect(errors).toEqual([]);
  await page.screenshot({ path: "reports/desktop.png", fullPage: true });
});
test("mobile: usable layout and no horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: /A little hungry/ }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({ path: "reports/mobile.png", fullPage: true });
});
