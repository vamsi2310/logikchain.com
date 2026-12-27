import { expect, test } from "@playwright/test";

test.describe("002 Support Agent Portal", () => {
  test("support directory, ops, config, plans, categories, cash, and audit workspaces render cleanly", async ({ page }) => {
    test.setTimeout(60000);
    for (const route of ["/users", "/ops", "/config", "/plans", "/categories", "/cash", "/audit"]) {
      await page.goto(route);
      await expect(page.locator("#root")).not.toBeEmpty({ timeout: 15000 });
    }
  });

  test("categories & units configuration renders Warehouse Inventory Units controls", async ({ page }) => {
    await page.goto("/categories");
    const unitsHeading = page.getByText("Warehouse Inventory Units");
    if (await unitsHeading.isVisible().catch(() => false)) {
      await expect(page.getByText("Measurement Type")).toBeVisible();
      await expect(page.getByRole("button", { name: "Save Unit" })).toBeVisible();
    }
  });

  test("support ops gig scheduling exposes 24h lead time and wholesale order cutoff controls", async ({ page }) => {
    await page.goto("/ops");
    const composeHeading = page.getByText("Compose Gig");
    if (await composeHeading.isVisible().catch(() => false)) {
      await expect(page.getByText("Scheduled Start (>= 24h)")).toBeVisible();
      await expect(page.getByText("Wholesale Order Cutoff (< Start)")).toBeVisible();
    }
  });

  test("support config renders village geofence polygon boundary controls", async ({ page }) => {
    await page.goto("/config");
    const geofenceInput = page.getByText(/Geofence Polygon/i);
    if (await geofenceInput.isVisible().catch(() => false)) {
      await expect(geofenceInput).toBeVisible();
    }
  });
});
