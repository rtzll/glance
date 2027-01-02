import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "@playwright/test";
import { preview } from "vite";
import { day, sample, type Plans } from "../src/calendar.ts";

const year = 2027;
const date = (month: number, n: number) => day(year, month - 1, n);

async function open(browser: Browser, url: string, plans: Plans, deviceScaleFactor = 1) {
  const page = await browser.newPage({
    viewport: { width: 1120, height: 812 },
    deviceScaleFactor,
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

// The logo and tab frame a crop of the running planner. Move Lisbon into
// the first twelve days so both labels fit inside the crop.
async function cards(browser: Browser, url: string) {
  const plans = sample(year)
    .filter((plan) => plan.start < date(3, 1))
    .map((plan) => (plan.name === "Lisbon" ? { ...plan, start: date(2, 7), end: date(2, 10) } : plan));
  for (const [scale, height, path] of [
    [1.5, 420, "public/preview.png"],
    [1.6, 400, "docs/github-preview.png"],
  ] as const) {
    const page = await open(browser, url, plans, scale);
    await page.setViewportSize({ width: 1743, height: 900 });
    await page.addStyleTag({ path: "scripts/card.css" });
    await page.evaluate(async (height) => {
      const brand = document.querySelector("h1")!.cloneNode(true) as HTMLElement;
      brand.className = "brand";
      const frame = document.createElement("article");
      frame.innerHTML = `
        <nav>
          <i></i>
          <div class="tab">
            <img src="/glance.svg" width="16" height="16">
            <span></span>
            <svg width="16" height="16"><path d="M4.5 4.5l7 7m0-7-7 7"/></svg>
          </div>
          <svg width="18" height="18"><path d="M9 3.5v11m-5.5-5.5h11"/></svg>
        </nav>`;
      frame.querySelector("span")!.textContent = document.title;
      frame.append(document.querySelector("#app")!);
      document.body.prepend(brand, frame);
      await Promise.all(Array.from(document.images, (img) => img.decode()));
      await document.fonts.ready;
      // Leave space below February for feeds that center-crop the card to 2:1.
      const row = document.querySelectorAll(".row")[2];
      if (!row) throw new Error("Missing March row");
      const march = row.getBoundingClientRect().top;
      brand.style.height = `${height - (march - frame.getBoundingClientRect().top) - 6}px`;
    }, height);
    await page.screenshot({ path, clip: { x: 0, y: 0, width: 800, height } });
    await page.close();
  }
  const icon = await browser.newPage({ viewport: { width: 180, height: 180 }, colorScheme: "light" });
  await icon.setContent(
    `<body style="margin:0;display:grid;place-items:center;height:100vh;background:white">
       <img width="135" height="135" src="${new URL("/glance.svg", url)}">
     </body>`,
  );
  await icon.locator("img").evaluate((img: HTMLImageElement) => img.decode());
  await icon.screenshot({ path: "public/apple-touch-icon.png" });
  await icon.close();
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
const url = server.resolvedUrls?.local[0];
if (!url) {
  await server.close();
  throw new Error("Missing local preview URL");
}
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
