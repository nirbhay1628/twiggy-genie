import { test, expect } from "@playwright/test";
test("stale saved token returns to profile setup and a fresh profile reconnects", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(() =>
    sessionStorage.setItem("twiggy-token", "expired-demo-token"),
  );
  await page.reload();
  await expect(page.locator("#setup")).toBeVisible();
  await expect(page.locator("#setup-error")).toContainText(
    "Your demo session is no longer available",
  );
  expect(
    await page.evaluate(() => sessionStorage.getItem("twiggy-token")),
  ).toBeNull();
  await page.getByRole("button", { name: "Meet your Genie" }).click();
  await expect(page.locator("#setup")).toBeHidden();
  await expect(page.locator("#city-label")).toHaveText("Bengaluru");
});
test("chat authentication failure clears the preview and never replays checkout", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Meet your Genie" }).click();
  await expect(page.locator("#setup")).toBeHidden();
  await page.locator("#chat-input").fill("Add D0001 quantity 1");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.locator(".preview-card")).toBeVisible();
  await page.route("**/api/chat", (route) =>
    route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({
        error: {
          code: "UNAUTHORIZED",
          message: "A valid bearer token is required.",
        },
      }),
    }),
  );
  await page.getByRole("button", { name: "Confirm this order" }).click();
  await expect(page.locator("#setup")).toBeVisible();
  await expect(page.locator("#preview")).toBeHidden();
  await expect(page.locator("#tracking")).toBeHidden();
  await expect(page.locator("#item-count")).toHaveText("0");
  expect(
    await page.evaluate(() => sessionStorage.getItem("twiggy-token")),
  ).toBeNull();
  await page.getByRole("button", { name: "Meet your Genie" }).click();
  await expect(page.locator("#setup")).toBeHidden();
  await expect(page.locator("#tracking")).toBeHidden();
});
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
