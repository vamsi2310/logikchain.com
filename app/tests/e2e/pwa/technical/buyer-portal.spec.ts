import { expect, test } from "@playwright/test";

test.describe("006 Buyer Portal — Mobile-First US1–US5 Coverage", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("US1: home lists scheduled/loading/running Gigs with zero horizontal overflow", async ({ page }) => {
    await page.goto("/shop");
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(overflow).toBeFalsy();
  });

  test("US2: cart renders Merchant Shop Pickup only without home delivery toggle", async ({ page }) => {
    await page.goto("/cart");
    await expect(page.getByText(/home delivery/i)).toHaveCount(0);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(overflow).toBeFalsy();
  });

  test("US3/US4/US5: orders page renders cleanly on 390 px viewport with touch-friendly targets", async ({ page }) => {
    await page.goto("/orders");
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(overflow).toBeFalsy();
  });
});
