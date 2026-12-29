import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

// A link unfurler only gets the original response.
test.use({ javaScriptEnabled: false });
test("the built page advertises its own public share image without JavaScript", async ({
  page,
  request,
}) => {
  const site = "https://glance.christianrotzoll.com/";
  await page.goto("/");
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
    expect(await meta(`${prefix}:image:alt`)).toContain("Florence");
  }
  const size = (png: Buffer) => [png.readUInt32BE(16), png.readUInt32BE(20)];
  const preview = await request.get("/preview.png");
  expect(preview.headers()["content-type"]).toContain("image/png");
  expect(size(await preview.body())).toEqual([1200, 630]);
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
