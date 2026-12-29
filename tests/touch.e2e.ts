import { expect, test } from "@playwright/test";

// dragTo uses a mouse even with phone emulation. Exercise the browser's
// gesture arbitration and synthesized clicks with touch input instead.
test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
test("landscape controls and dates stay inside the phone's safe area", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, "AudioContext", { value: undefined }));
  await page.setViewportSize({ width: 932, height: 430 });
  const client = await page.context().newCDPSession(page);
  await client.send("Emulation.setSafeAreaInsetsOverride", {
    insets: { left: 59, right: 59, bottom: 21, top: 0 },
  });
  await page.goto("/");
  await expect(page.locator(".mini")).toBeVisible();
  for (const width of [932, 844, 720, 568]) {
    await page.setViewportSize({ width, height: 360 });
    if (width === 844) await page.getByLabel("Year view").tap();
    else await expect(page.locator(".mini")).toBeVisible();
    const bounds = await page
      .locator("header button:visible, .sheet, .mini, .clear-trigger, .weekends")
      .evaluateAll((els) => els.map((e) => e.getBoundingClientRect()));
    for (const { left, right } of bounds) {
      expect(left).toBeGreaterThanOrEqual(59);
      expect(right).toBeLessThanOrEqual(width - 59);
    }
  }
});
test("a shaky tap never moves a trip or opens a second editor after a drag", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, "AudioContext", { value: undefined }));
  await page.clock.setFixedTime(new Date("2026-12-29T12:00:00Z"));
  await page.goto("/");
  const client = await page.context().newCDPSession(page);
  const trip = page.locator(".mark").filter({ hasText: "Ski trip" });
  const swipe = async (x: number, y: number, dx: number, dy: number) => {
    const send = (type: "touchStart" | "touchMove" | "touchEnd", x: number, y: number) =>
      client.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x, y }],
      });
    await send("touchStart", x, y);
    await send("touchMove", x + dx, y + dy);
    await send("touchEnd", x + dx, y + dy);
  };
  await expect(trip).toBeVisible();
  const rect = (await trip.boundingBox())!;
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height - 3;
  await swipe(x, y, 0, 7);
  await expect(trip).toHaveAttribute("title", /Jan 4 – Jan 8/);
  await expect(page.locator(".edit")).toHaveCount(0);
  await swipe(x, y - 10, rect.width / 5, 0);
  await expect(trip).toHaveAttribute("title", /Jan 5 – Jan 9/);
  await expect(page.locator(".edit")).toHaveCount(0);
  await swipe(x, y, 0, -55);
  await expect(trip).toHaveAttribute("title", /Jan 5 – Jan 9/);
  await expect(page.locator(".date").first()).toHaveCSS("touch-action", "pan-y pinch-zoom");
  await expect(page.locator(".skip").first()).toHaveCSS("touch-action", "auto");
});
