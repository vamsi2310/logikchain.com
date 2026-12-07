import { test, expect } from "@playwright/test";

test.describe("Logikchain Enhanced Business Use Cases & User Flows", () => {
  test("1. Microservices Status & Outbox CDC Sync (/status)", async ({ page }) => {
    await page.goto("/status");
    await expect(page.getByText("API Gateway Connected")).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("13/13")).toBeVisible();
    const flushBtn = page.getByRole("button", { name: "Flush Outbox CDC" }).first();
    await expect(flushBtn).toBeVisible();
    await flushBtn.click();
  });

  test("2. Buyer OTP Sign-In, Village Serviceability, CoD -> Pay Online & Cancel/Refund", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Mobile number").fill("+918977848501");
    await page.getByRole("button", { name: /Send OTP/i }).click();
    await expect(page.getByLabel("6-digit verification code")).toBeVisible();
    await page.getByLabel("6-digit verification code").fill("123123");
    await page.getByRole("button", { name: /Verify & continue/i }).click();

    await expect(page).toHaveURL(/\/home/);
    await expect(page.getByText("Sri Lakshmi Kirana & PUDO")).toBeVisible();

    await page.getByRole("button", { name: /Add to order/i }).first().click();
    await page.getByRole("link", { name: /Cart \(/i }).click();
    await expect(page).toHaveURL(/\/cart/);

    await page.getByRole("button", { name: /Home Delivery/i }).click();
    await page.getByRole("button", { name: /Cash on Pickup/i }).click();
    await page.getByRole("button", { name: /Confirm order/i }).click();

    await expect(page).toHaveURL(/\/orders\/ORD-/);
    await expect(page.getByText("Pickup Code", { exact: true })).toBeVisible();

    const payOnlineBtn = page.getByRole("button", { name: /Pay Online via UPI Now/i });
    await expect(payOnlineBtn).toBeVisible();
    await payOnlineBtn.click();
    await expect(page.getByText("locked")).toBeVisible();

    await page.getByRole("button", { name: /Cancel Order/i }).click();
    await expect(page.getByText(/Credit Note:/i)).toBeVisible();
  });

  test("3. Merchant Wholesale Trade Credit Hold (402 Circuit Breaker) & Repayment", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("button", { name: /PUDO Merchant/i }).click();
    await expect(page).toHaveURL(/\/m\/gigs/);

    await page.getByRole("link", { name: "Wholesale", exact: true }).first().click();
    await expect(page).toHaveURL(/\/m\/wholesale/);

    const oilPlus = page.getByRole("button", { name: /Increase wholesale Refined Sunflower Oil Tin/i });
    for (let i = 0; i < 9; i++) {
      await oilPlus.click();
    }
    await page.getByRole("button", { name: "Place Wholesale Order" }).click();
    await expect(page.getByText("INSUFFICIENT_CREDIT_LIMIT", { exact: true })).toBeVisible();

    // Reduce quantity back into credit headroom and place order
    const oilMinus = page.getByRole("button", { name: /Decrease wholesale Refined Sunflower Oil Tin/i });
    for (let i = 0; i < 7; i++) {
      await oilMinus.click();
    }
    await page.getByRole("button", { name: "Place Wholesale Order" }).click();
    await expect(page.getByText(/MORD-2026-/i).first()).toBeVisible();

    await page.getByRole("link", { name: "Credit & Cash" }).first().click();
    await expect(page).toHaveURL(/\/m\/credit/);
    await page.getByRole("button", { name: "Confirm Repayment" }).click();
    await expect(page.getByText(/restored/i).first()).toBeVisible();
  });

  test("4. Supplier Departure Gate (422 Guard), Ledger Zero-Sum & TDS Challan (422 BSR Guard)", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("button", { name: /Regional Supplier/i }).click();
    await expect(page).toHaveURL(/\/s\/dashboard/);

    await page.getByRole("link", { name: "Gigs & Dispatch" }).first().click();
    await expect(page).toHaveURL(/\/s\/gigs/);

    // Attempt start on scheduled gig without Manifest Checked -> 422
    const gateCard = page.locator("div").filter({ hasText: "UC-06 Vehicle Departure Gate" }).last();
    const startBtn = gateCard.getByRole("button", { name: /Clear Departure Gate/i });
    if (await startBtn.isVisible().catch(() => false)) {
      await startBtn.click();
      await expect(page.getByText("VEHICLE_DEPARTURE_GATE_FAILED")).toBeVisible();
      await gateCard.getByLabel("Manifest Checked").check();
      await startBtn.click();
    }

    await page.getByRole("link", { name: "Finance & Credit" }).first().click();
    await expect(page).toHaveURL(/\/s\/finance/);
    await page.getByRole("button", { name: /Double-Entry Ledger & TDS 194C/i }).click();
    await expect(page.getByText("Balanced")).toBeVisible();

    await page.getByLabel("7-digit Bank BSR Code").fill("123");
    await page.getByRole("button", { name: "Deposit Pending TDS" }).click();
    await expect(page.getByText("INVALID_BSR_CODE")).toBeVisible();

    await page.getByLabel("7-digit Bank BSR Code").fill("0210001");
    await page.getByRole("button", { name: "Deposit Pending TDS" }).click();
  });

  test("5. Driver Payout Custody Gate (403), Daily CoD Ceiling (422), Support Proxy & TPAP VPA", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("button", { name: /Fleet Driver/i }).click();
    await expect(page).toHaveURL(/\/d\/gigs/);

    await page.getByRole("link", { name: "Earnings & Payouts" }).first().click();
    await expect(page).toHaveURL(/\/d\/earnings/);
    await page.getByRole("button", { name: "Request Payout" }).click();
    await expect(page.getByText("PAYOUT_CUSTODY_GATE_BLOCKED", { exact: true })).toBeVisible();

    await page.getByRole("link", { name: "Cash Custody" }).first().click();
    await expect(page).toHaveURL(/\/d\/custody/);
    await page.getByLabel("Collection amount (₹)").fill("55000");
    await page.getByRole("button", { name: "Record CoD" }).click();
    await expect(page.getByText("DAILY_CUSTODY_LIMIT_EXCEEDED", { exact: true })).toBeVisible();

    // Switch to Support Ops
    await page.goto("/login");
    await page.getByRole("button", { name: /Support Ops/i }).click();
    await expect(page).toHaveURL(/\/x\/ops/);

    await page.getByRole("button", { name: /Enable Supplier Proxy/i }).click();
    await page.getByRole("button", { name: "Verify 403 Payout Block" }).click();
    await expect(page.getByText("FINANCIAL_MUTATION_PROXY_BLOCKED", { exact: true })).toBeVisible();

    await page.getByRole("link", { name: "TPAP, AML & Audit" }).first().click();
    await expect(page).toHaveURL(/\/x\/audit/);
    await page.getByLabel("Merchant VPA").fill("fraud_merchant@upi");
    await page.getByRole("button", { name: "Verify VPA" }).click();
    await expect(page.getByText("VPA_BLACKLISTED", { exact: true })).toBeVisible();

    await page.getByLabel("Merchant VPA").fill("srikrishna@icici");
    await page.getByRole("button", { name: "Verify VPA" }).click();
  });

  test("6. Home Page Task-First Cards, Language Switch, Help Modal & Role Switch Color Shift", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("Daily goods delivered to your village shop.")).toBeVisible();
    await expect(page.getByText("What would you like to do today?")).toBeVisible();

    // Verify all 4 rural illustration images load cleanly
    for (const altText of ["Buy Daily Goods", "Run My Village Shop", "Drive Delivery Truck", "Send Wholesale Stock"]) {
      const img = page.locator(`img[alt="${altText}"]`);
      await expect(img).toBeVisible();
    }

    // One-tap language pill switches Hero headline to Telugu and back to English
    await page.getByRole("button", { name: "తెలుగు", exact: true }).click();
    await expect(page.getByText("మీ గ్రామ షాప్‌కు రోజువారీ సరుకులు సమయానికి వస్తాయి.")).toBeVisible();
    await page.getByRole("button", { name: "English", exact: true }).click();
    await expect(page.getByText("Daily goods delivered to your village shop.")).toBeVisible();

    // Call Helper modal opens and closes cleanly
    await page.getByRole("button", { name: "Call Helper" }).first().click();
    await expect(page.getByRole("dialog", { name: "Need Help? Call Helper" })).toBeVisible();
    await page.getByRole("button", { name: "Close help window" }).click();

    // Tapping "Open Shop Counter" routes to /login?task=merchant with shopkeeper pre-selected
    await page.getByRole("button", { name: /Open Shop Counter/i }).click();
    await expect(page).toHaveURL(/\/login\?task=merchant/);
    await expect(page.getByText("You selected")).toBeVisible();

    // Log in via Buyer picture card -> Pattern B Center Role Switcher shifts screen to Driver Mode and supports Undo
    await page.getByRole("button", { name: /Buy Daily Goods \(Buyer\)/i }).click();
    await expect(page).toHaveURL(/\/home/);

    const modeSwitcher = page.getByRole("button", { name: /Current mode Buyer Mode/i });
    await expect(modeSwitcher).toBeVisible();
    await modeSwitcher.click();

    const dialog = page.getByRole("dialog", { name: "Switch Work Mode" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: /Drive Delivery Truck/i }).click();
    await expect(page).toHaveURL(/\/d\/gigs/);
    await expect(page.getByRole("button", { name: /Current mode Driver Mode/i })).toBeVisible();

    // Undo switch returns directly back to Buyer Mode
    await page.getByRole("button", { name: /Undo switch back to Buyer Mode/i }).click();
    await expect(page).toHaveURL(/\/home/);
    await expect(page.getByRole("button", { name: /Current mode Buyer Mode/i })).toBeVisible();
  });
});
