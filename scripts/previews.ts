import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "@playwright/test";
import { preview } from "vite";
import { day, sample, type Color, type Plans } from "../src/calendar.ts";

const year = 2027;
const date = (month: number, n: number) => day(year, month - 1, n);

async function open(browser: Browser, url: string, plans: Plans) {
  const page = await browser.newPage({
    viewport: { width: 1120, height: 812 },
    reducedMotion: "reduce",
    timezoneId: "Europe/Berlin",
  });
  await page.clock.setFixedTime(new Date("2026-12-29T12:00:00Z"));
  await page.addInitScript((book) => localStorage.setItem("glance.planner", JSON.stringify(book)), {
    year,
    plans,
    dark: false,
    sound: false,
    color: "Orange",
  });
  await page.goto(url);
  await page.locator(".mark").first().waitFor();
  await page.evaluate(async () => {
    await document.fonts.ready;
    await document.querySelector<HTMLImageElement>("h1 img")!.decode();
  });
  return page;
}

// Crop the real calendar to the first 16 days of three months. The surrounding
// examples are arranged for this crop; the two July plans are the demo dates.
async function cards(browser: Browser, url: string) {
  const items: [number, number, number, Color, string][] = [
    [6, 2, 5, "Mint", "Hiking"],
    [6, 10, 14, "Yellow", "Design week"],
    [7, 3, 16, "Orange", "Italian summer"],
    [7, 10, 12, "Rose", "Florence"],
    [8, 5, 8, "Violet", "Festival"],
    [8, 13, 15, "Blue", "Lisbon"],
  ];
  const page = await open(
    browser,
    url,
    items.map(([month, a, b, color, name], i) => ({
      id: i + 1,
      start: date(month, a),
      end: date(month, b),
      color,
      name,
      example: true,
    })),
  );
  await page.addStyleTag({ path: "scripts/card.css" });
  for (const [width, height, path] of [
    [1200, 630, "public/preview.png"],
    [1280, 640, "docs/github-preview.png"],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path });
  }
  await page.addStyleTag({
    content: `
    header { display: flex; position: fixed; inset: 0; padding: 0; background: white; z-index: 20; height: auto; }
    h1 { font-size: 0; gap: 0; }
    h1 img { height: 142px; width: 142px; }
    header::after { display: none; }
  `,
  });
  await page.setViewportSize({ width: 180, height: 180 });
  await page.screenshot({ path: "public/apple-touch-icon.png" });
  await page.close();
}

// Only the pointer is drawn for the recording. The range, editor, overlaps
// and weekend count all come from mouse and keyboard events in the app.
async function demo(page: Page) {
  const dir = await mkdtemp(join(tmpdir(), "glance-"));
  const frames: string[] = [];
  const frame = async (ms: number) => {
    const path = join(dir, `${frames.length}.png`);
    await page.screenshot({ path });
    frames.push("-d", String(ms), path);
  };
  await page.evaluate(() => {
    const cursor = document.createElement("div");
    cursor.style.cssText =
      "position:fixed;top:0;left:0;z-index:100;pointer-events:none;filter:drop-shadow(0 1px 2px #12213b50)";
    cursor.innerHTML = `<svg width="23" height="28" viewBox="0 0 23 28"><path d="M2 2L21 16H13L17 24L12 26L8 18L2 24Z" fill="#171c26" stroke="white" stroke-width="2" stroke-linejoin="round"/></svg>`;
    document.body.append(cursor);
    window.addEventListener("pointermove", (e) => {
      cursor.style.transform = `translate(${e.clientX - 2}px,${e.clientY - 2}px)`;
    });
  });
  try {
    const point = async (n: number) =>
      page.locator(`[data-date="${date(7, n)}"]`).evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + 10 };
      });
    const start = await point(3),
      end = await point(16);
    await page.mouse.move(start.x, start.y);
    await frame(450);
    await page.mouse.down();
    for (let i = 1; i <= 26; i++) {
      await page.mouse.move(start.x + ((end.x - start.x) * i) / 26, start.y);
      await frame(i === 26 ? 240 : 42);
    }
    await page.mouse.up();
    await page.locator(".edit input").waitFor();
    await frame(240);
    for (const letter of "Italian summer") {
      await page.keyboard.type(letter);
      await frame(66);
    }
    await page.keyboard.press("Enter");
    await page.mouse.move(end.x, end.y + 22);
    await frame(2100);
    await page.keyboard.press("Control+z");
    for (let i = 1; i < 10; i++) {
      await page.mouse.move(end.x + ((start.x - end.x) * i) / 10, end.y + 22 * (1 - i / 10));
      await frame(42);
    }
    execFileSync("img2webp", ["-loop", "0", "-lossless", ...frames, "-o", "docs/demo.webp"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

await mkdir("docs", { recursive: true });
const server = await preview({ preview: { host: "127.0.0.1", port: 0 }, logLevel: "error" });
const url = server.resolvedUrls!.local[0];
const browser = await chromium.launch({ args: ["--mute-audio"] });
try {
  await cards(browser, url);
  const page = await open(
    browser,
    url,
    sample(year).filter((p) => p.name !== "Italian summer"),
  );
  await demo(page);
} finally {
  await browser.close();
  await server.close();
}
