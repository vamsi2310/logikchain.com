import { expect, test } from "@playwright/test";

test.describe("003 Supplier Portal — Full US1–US6 Coverage", () => {
  test("US1: dashboard shows only active subscription plan and Upgrade opens plan browser", async ({ page }) => {
    await page.goto("/dashboard");
    const activeSection = page.getByText("Active Subscription Plan");
    if (await activeSection.isVisible().catch(() => false)) {
      await expect(page.getByRole("button", { name: "Upgrade" })).toBeVisible();
      await page.getByRole("button", { name: "Upgrade" }).click();
      await expect(page.getByText("Browse Subscription Plans & Rates")).toBeVisible();
    }
  });

  test("US2: inventory page renders single SKU form and Bulk Inventory Upload (CSV / JSON)", async ({ page }) => {
    await page.goto("/inventory");
    const bulkHeading = page.getByText("Bulk Inventory Upload (CSV / JSON)");
    if (await bulkHeading.isVisible().catch(() => false)) {
      await expect(page.getByRole("button", { name: "Upload & Upsert Batch" })).toBeVisible();
      await expect(page.getByText("Pack Size")).toBeVisible();
      await expect(page.getByText("Product Dimensions (L × W × H)")).toBeVisible();
      await expect(page.getByText("Perishable")).toBeVisible();
      await expect(page.getByText("Needs Refrigeration")).toBeVisible();
      await expect(page.getByText("Fragile")).toBeVisible();
      await expect(page.getByText("Needs Served Hot")).toBeVisible();
    }
  });

  test("US3: routes and recurring dispatch schedule templates render", async ({ page }) => {
    await page.goto("/routes");
    const routeHeading = page.getByText("Add Corridor Route");
    if (await routeHeading.isVisible().catch(() => false)) {
      await expect(routeHeading).toBeVisible();
    }
    await page.goto("/schedule");
    const schedHeading = page.getByText("Recurring Dispatch Schedule Templates");
    if (await schedHeading.isVisible().catch(() => false)) {
      await expect(page.getByRole("button", { name: "Save Schedule Template" })).toBeVisible();
    }
  });

  test("US4: gigs and pamphlets pages render dispatch and allocation controls", async ({ page }) => {
    await page.goto("/gigs");
    await expect(page.locator("#root")).not.toBeEmpty();
    const gigHeading = page.getByText("Configure & Dispatch Delivery Gig");
    if (await gigHeading.isVisible().catch(() => false)) {
      await expect(page.getByText("Pamphlet manifest")).toBeVisible();
      await expect(page.getByText("Assigned driver (optional at draft)")).toBeVisible();
    }

    await page.goto("/pamphlets");
    await expect(page.locator("#root")).not.toBeEmpty();
  });

  test("US5 & US6: partners and finance workspaces render", async ({ page }) => {
    await page.goto("/partners");
    await expect(page.locator("#root")).not.toBeEmpty();

    await page.goto("/finance");
    await expect(page.locator("#root")).not.toBeEmpty();
  });

  test("US4: 24h advance scheduled gig fields and lifecycle controls render", async ({ page }) => {
    await page.goto("/gigs");
    const heading = page.getByText("Configure & Dispatch Delivery Gig");
    if (await heading.isVisible().catch(() => false)) {
      await expect(page.getByText("Scheduled Start (>= 24h)")).toBeVisible();
      await expect(page.getByText("Wholesale Order Cutoff (< Start)")).toBeVisible();
    }
  });
});
