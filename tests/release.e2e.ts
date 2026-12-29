import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

test.describe("Startup", () => {
  test.use({ javaScriptEnabled: true });
  test("the planner works when every separate asset returns 404", async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(window, "AudioContext", { value: undefined }));
    const scripts: string[] = [];
    await page.route("**/*", (route) => {
      const request = route.request();
      if (request.isNavigationRequest()) return route.continue();
      if (request.resourceType() === "script") scripts.push(request.url());
      return route.fulfill({ status: 404, body: "" });
    });
    const response = await page.goto("/");
    expect(scripts).toEqual([]);
    const code = await page.locator('script[type="module"]:not([src])').textContent();
    const hash = createHash("sha256").update(code!).digest("base64");
    expect(response!.headers()["content-security-policy"]).toContain(`script-src 'sha256-${hash}';`);
    await expect(page.locator(".planner")).toHaveCSS("display", "flex");
    await expect(page.locator(".sheet")).toBeVisible();
    await expect(page.locator(".track").first()).toHaveCSS("position", "relative");
    await page.locator(".date").first().click();
    await page.getByLabel("Plan name").fill("Cabin");
    await page.keyboard.press("Enter");
    await page.reload();
    await expect(page.getByRole("button", { name: /^Cabin/ }).first()).toBeVisible();
    expect(scripts).toEqual([]);
  });
  test("a late font cannot move the toolbar or reflow plan labels", async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(window, "AudioContext", { value: undefined }));
    const latin = "**/inter-latin-wght-normal-*.woff2";
    const gate = Promise.withResolvers<void>();
    await page.route(latin, async (route) => {
      await gate.promise;
      await route.continue();
    });
    const measure = () =>
      page.locator(".today,.palette,.actions,.name,.weekends").evaluateAll((els) =>
        els.map((el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return [x, y, width, height];
        }),
      );
    try {
      const request = page.waitForRequest(latin);
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await expect(page.locator(".sheet")).toBeVisible();
      await request;
      await expect(page.locator("body")).toHaveCSS("font-family", /^system-ui/);
      const fallback = await measure();
      const response = page.waitForResponse(latin);
      gate.resolve();
      expect((await response).ok()).toBe(true);
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise(requestAnimationFrame);
      });
      expect(await measure()).toEqual(fallback);
    } finally {
      gate.resolve();
    }
  });
  test("the loading status arrives before the module and disappears on mount", async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(window, "AudioContext", { value: undefined }));
    const response = await page.goto("/");
    const html = await response!.text();
    expect(html).toMatch(/Loading your planner[^]*<script type="module">/);
    await expect(page.locator(".sheet")).toBeVisible();
    await expect(page.locator(".opening")).toHaveCount(0);
  });
});

// A link unfurler only gets the original response.
test.use({ javaScriptEnabled: false });
test("the built page advertises its own public share image without JavaScript", async ({
  page,
  request,
}) => {
  const site = "https://glance.christianrotzoll.com/";
  await page.goto("/");
  await expect(page.locator(".opening")).toBeHidden();
  await expect(page.locator("noscript")).toBeVisible();
  expect(await page.locator("noscript").textContent()).toContain("Turn on JavaScript");
  const meta = (key: string) =>
    page.locator(`meta[name="${key}"], meta[property="${key}"]`).getAttribute("content");
  expect(await page.locator('link[rel="canonical"]').getAttribute("href")).toBe(site);
  expect(await meta("og:url")).toBe(site);
  expect(await meta("twitter:card")).toBe("summary_large_image");
  expect(await page.title()).toContain("Glance");
  for (const prefix of ["og", "twitter"]) {
    expect(await meta(`${prefix}:title`)).toBe(await page.title());
    expect(await meta(`${prefix}:description`)).toBe(await meta("description"));
    expect(await meta(`${prefix}:image`)).toBe(`${site}preview.png`);
    expect(await meta(`${prefix}:image:alt`)).toMatch(/ski trip.*Lisbon/i);
  }
  expect(await page.locator('link[rel="icon"]').getAttribute("href")).toBe("/glance.svg");
  const icon = await request.get("/glance.svg");
  expect(icon.headers()["content-type"]).toContain("image/svg+xml");
  expect(await icon.body()).toEqual(await readFile("public/glance.svg"));
  const size = (png: Buffer) => [png.readUInt32BE(16), png.readUInt32BE(20)];
  const preview = await request.get("/preview.png");
  expect(preview.headers()["content-type"]).toContain("image/png");
  expect(size(await preview.body())).toEqual([1200, 630]);
  expect(await preview.body()).toEqual(await readFile("public/preview.png"));
  expect(size(await (await request.get("/apple-touch-icon.png")).body())).toEqual([180, 180]);
  const social = await readFile("docs/github-preview.png");
  expect(size(social)).toEqual([1280, 640]);
  expect(social.length).toBeLessThan(1_000_000);
  const demo = await readFile("docs/demo.webp");
  expect(demo.includes("ANIM")).toBe(true);
  expect(demo.length).toBeLessThan(1_000_000);
  const licenses = await (await request.get("/licenses.txt")).text();
  for (const name of ["Inter Project", "Lucide", "Effectful Technologies"])
    expect(licenses).toContain(name);
});
