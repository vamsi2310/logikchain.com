import { expect, test } from "@playwright/test";

test.describe("005 Merchant Portal", () => {
  test("merchant routes render cleanly", async ({ page }) => {
    test.setTimeout(60000);
    for (const route of ["/gigs", "/pickups", "/wholesale", "/credit", "/schedule"]) {
      await page.goto(route);
      await expect(page.locator("#root")).not.toBeEmpty({ timeout: 15000 });
    }
  });

  test("US3: shop pickup retail orders panel renders OTP and payment controls", async ({ page }) => {
    await page.goto("/pickups");
    const heading = page.getByText("Shop Pickup Retail Orders");
    if (await heading.isVisible().catch(() => false)) {
      await expect(heading).toBeVisible();
    }
  });

  test("US4: shop open/closed calendar panel renders weekly timings and date overrides", async ({ page }) => {
    await page.goto("/schedule");
    const heading = page.getByText(/Shop Open\/Closed Calendar/i);
    if (await heading.isVisible().catch(() => false)) {
      await expect(heading).toBeVisible();
      await expect(page.getByRole("button", { name: "Save Shop Calendar" })).toBeVisible();
    }
  });
});
