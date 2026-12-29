import { expect, test, type Page } from "@playwright/test";

// Enter from the browser's normal tab order. On macOS, WebKit uses
// Option+Tab to include native buttons when full keyboard access is off.
function keyboard(page: Page) {
  const option =
    process.platform === "darwin" && page.context().browser()?.browserType().name() === "webkit";
  const tab = option ? "Alt+Tab" : "Tab";
  const back = option ? "Alt+Shift+Tab" : "Shift+Tab";
  async function press(...keys: string[]) {
    for (const key of keys) await page.keyboard.press(key);
  }
  async function to(selector: string, key = tab) {
    for (let i = 0; i < 45; i++) {
      if (await page.evaluate((s) => document.activeElement?.matches(s), selector)) return;
      await press(key);
    }
    throw new Error(`Could not reach ${selector} with ${key}`);
  }
  return { tab, back, press, to };
}

async function focused(page: Page, name: string | RegExp) {
  const control = page.locator(":focus-visible");
  await expect(control).toHaveAccessibleName(name);
  // A date's number can be under the sticky weekdays even when the rest
  // of its cell is in the viewport. Check the actual focus indicator.
  await expect
    .poll(() =>
      control.evaluate((el) => {
        const target = el instanceof HTMLInputElement && el.form ? el.form : el;
        const box = (target.querySelector(".number") ?? target).getBoundingClientRect();
        const ring = getComputedStyle(target, "::before");
        const outlined =
          getComputedStyle(target).outlineStyle !== "none" ||
          ring.boxShadow !== "none" ||
          ring.outlineStyle !== "none";
        return (
          outlined &&
          [box.top + 2, box.bottom - 2].every((y) =>
            target.contains(document.elementFromPoint(box.x + box.width / 2, y)),
          )
        );
      }),
    )
    .toBe(true);
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, "AudioContext", { value: undefined }));
  await page.clock.setFixedTime(new Date("2026-12-29T12:00Z"));
  await page.goto("/");
  await expect(page.locator("h2")).toHaveText("2027");
});

test("Tab and Shift+Tab reach every available button in both directions", async ({ page }) => {
  const { tab, back, press } = keyboard(page);
  const buttons = await page.locator("button:enabled:visible:not(.date), .date[tabindex='0']").all();
  for (const button of buttons) {
    await press(tab);
    await expect(button).toBeFocused();
    await expect(button).toHaveAccessibleName(/\S/);
  }
  await focused(page, "Clear");
  for (const button of buttons.slice(0, -1).reverse()) {
    await press(back);
    await expect(button).toBeFocused();
  }
  await focused(page, "Previous year");
});

test("export, submit, recolor and revisit a plan without restarting the row", async ({ page }) => {
  const { tab, back, press, to } = keyboard(page);
  await to(".export");
  const file = page.waitForEvent("download");
  await press("Enter");
  await focused(page, "Export PNG");
  expect((await file).suggestedFilename()).toBe("glance-2027.png");
  await focused(page, "Export PNG");
  await to(".date");
  await press("Enter");
  await focused(page, "Plan name");
  await expect(page.getByRole("form", { name: "New plan" }).getByLabel("Plan name")).toBeFocused();
  await page.keyboard.type("Camp");
  await press(back, "Space", tab, tab);
  await focused(page, "Done");
  await press("Space");
  await focused(page, /^Mark Jan 1,/);
  await press(tab);
  await focused(page, /^Camp/);
  await press(tab, "Enter");
  await focused(page, "Plan name");
  await page.keyboard.type("Snow");
  await press("Enter");
  await focused(page, /^Snow/);
  await press(tab, "Enter", back, "Escape");
  await focused(page, /^Leipzig/);
  await press("Enter", tab, "Space");
  await focused(page, /^Mark Jan 23,/);
});

test("held Enter acts once across focus changes while arrows still repeat", async ({ page }) => {
  const { to, press } = keyboard(page);
  const down = (key = "Enter") => page.keyboard.down(key);
  await to('[aria-label="Dark mode"]');
  await down();
  await focused(page, "Light mode");
  await down();
  await page.keyboard.up("Enter");
  await focused(page, "Light mode");

  await to(".date");
  await down("ArrowRight");
  await down("ArrowRight");
  await page.keyboard.up("ArrowRight");
  await focused(page, /^Mark Jan 3,/);
  await down();
  await focused(page, "Plan name");
  await down();
  await page.keyboard.up("Enter");
  await focused(page, "Plan name");
  await press("Enter");
  await focused(page, /^Mark Jan 3,.*Add another/);

  await to(".clear-trigger");
  await press("Enter", "ArrowUp");
  await down();
  await focused(page, "Undo clear");
  await down();
  await page.keyboard.up("Enter");
  await focused(page, "Undo clear");
  await expect(page.locator(".mark")).toHaveCount(0);
});

test("Undo and Redo follow the available action, plan or date", async ({ page }) => {
  const { tab, back, press, to } = keyboard(page);
  await to(".date");
  await press("Enter", "Enter");
  await focused(page, /^Mark Jan 1,/);
  await to(".undo", back);
  await press("Enter");
  await focused(page, "Redo");
  await press("Space");
  await focused(page, "Undo");
  await to(".mark");
  await press("ArrowLeft");
  await focused(page, /Dec 31/);
  await press("Control+z");
  await focused(page, /Blue mark.*Jan 1/);
  await press("Control+Shift+z");
  await focused(page, /Dec 31/);
  await press("Control+z");
  await focused(page, /Blue mark.*Jan 1/);
  await press("Control+z");
  await focused(page, /^Mark Jan 1,/);
  await press("Control+y", tab);
  await focused(page, /Blue mark.*Jan 1/);
  await press("Delete");
  await focused(page, /^Mark Jan 1,/);
});

test("undoing a range from its other year keeps a date in reach", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 640 });
  const { tab, back, press, to } = keyboard(page);
  await to(".date");
  await press("Enter", tab, tab, "Enter");
  await focused(page, /^Set start/);
  await to(".today", back);
  await press("Enter");
  await focused(page, /^Set start.*Dec 29/);
  await press("Enter", "Enter");
  await focused(page, /^Mark Dec 29,/);
  await to('[aria-label="Next year"]', back);
  await press("Enter");
  await to(".mini button");
  await press("Enter");
  await focused(page, /^Mark Jan 1,/);
  await press(tab);
  await focused(page, /Dec 29, 2026.*Jan 1, 2027/);
  await press("Control+z");
  await focused(page, /^Mark Dec 29,/);
});

test("Clear can be left, submitted, undone and reopened", async ({ page }) => {
  const { tab, back, press, to } = keyboard(page);
  await to(".clear-trigger");
  await press("Enter", tab);
  await focused(page, "Clear examples");
  await press("ArrowUp");
  await focused(page, "Clear all plans");
  await press(tab);
  await expect(page.locator(".clear-options")).toBeHidden();
  await to(".clear-trigger", back);
  await press("Enter", "ArrowUp", "Enter");
  await focused(page, "Undo clear");
  await expect(page.locator(".clear-trigger")).toBeDisabled();
  await press("Enter");
  await focused(page, "Clear");
  await press("Space", "ArrowDown", "ArrowDown", "Space");
  await focused(page, "Clear");
  await press(back);
  await focused(page, "Undo clear");
  await press("Space");
  await focused(page, "Clear");
});

test("short months reveal dates, and Escape closes one layer at a time", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 300 });
  const { tab, back, press, to } = keyboard(page);
  await to(".mini button");
  await press("Enter");
  await focused(page, /^Mark Jan 1,/);
  await press(...Array<string>(4).fill("ArrowDown"));
  for (const date of [22, 15, 8, 1]) {
    await press("ArrowUp");
    await focused(page, new RegExp(`^Mark Jan ${date},`));
  }
  await press(tab, "Enter", tab, tab, "Enter");
  await focused(page, /^Set start/);
  await press(tab, tab, "Enter", tab);
  await focused(page, "Clear examples");
  await press("Escape");
  await focused(page, "Clear");
  await expect(page.locator(".picking")).toBeVisible();
  await press("Escape");
  await focused(page, "Plan name");
  await press(tab, tab, "Enter");
  await focused(page, /^Set start/);
  await to(".today", back);
  await press("Enter");
  await focused(page, /^Set start.*Dec 29/);
  await press("Space");
  await focused(page, "Plan name");
  await press("Escape");
  await focused(page, /^Ski trip/);
  await expect(page.locator(".month")).toHaveText("Jan 2027");
});

test("year limits and layout changes leave an available control in view", async ({ page }) => {
  const { tab, press, to } = keyboard(page);
  for (const [year, from, toYear] of [
    [1901, "Previous year", "Next year"],
    [2198, "Next year", "Previous year"],
  ] as const) {
    await page.evaluate(
      (year) =>
        localStorage.setItem(
          "glance.planner",
          JSON.stringify({
            year,
            plans: [],
            dark: false,
            sound: false,
            color: "Blue",
          }),
        ),
      year,
    );
    await page.reload();
    await expect(page.locator("h2")).toHaveText(String(year));
    await to(`[aria-label="${from}"]`);
    await press("Space");
    await focused(page, toYear);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await to(".mini button");
  await press(tab);
  await page.setViewportSize({ width: 1440, height: 800 });
  await focused(page, /^Mark Jan 1,/);
  await page.setViewportSize({ width: 375, height: 300 });
  await focused(page, /^Mark Jan 1,/);
});

test.describe("touchscreen with keyboard", () => {
  test.use({ hasTouch: true, viewport: { width: 1100, height: 768 } });
  test("one outline follows focus from a tapped label through its actions", async ({ page }) => {
    const { tab, back, press } = keyboard(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(".date").first().tap();
    const editor = page.locator(".edit");
    const name = editor.getByLabel("Plan name");
    await expect(name).toBeFocused();
    await expect(name).toHaveCSS("outline-style", "none");
    await expect(editor).toHaveCSS("border-width", "0px");
    await expect(editor).toHaveCSS("outline-style", "solid");
    await expect(editor).toHaveCSS("outline-width", "2px");
    await expect(page.locator(".selected .number")).toHaveCSS("outline-style", "none");
    for (const action of [/Keep without a label/, /Change start date/, /Change end date/]) {
      await press(tab);
      const button = editor.getByRole("button", { name: action });
      await expect(button).toBeFocused();
      await expect(button).toHaveCSS("outline-style", "solid");
      await expect(button).toHaveCSS("outline-width", "2px");
      await expect(editor).toHaveCSS("outline-style", "none");
    }
    await press(back, back, back);
    await expect(name).toBeFocused();
    await expect(editor).toHaveCSS("outline-style", "solid");
  });

  test("hiding the layout switch hands focus to the calendar", async ({ page }) => {
    const { back, to } = keyboard(page);
    for (let i = 0; i < 3; i++) {
      await to(".layout-toggle", i ? back : undefined);
      await focused(page, "Year view");
      await page.setViewportSize({ width: 390, height: 640 });
      await focused(page, /^Mark Jan 1,/);
      await page.setViewportSize({ width: 1100, height: 768 });
      await expect(page.locator(".layout-toggle")).toBeVisible();
    }
  });
});

test("forced colors distinguish keyboard focus from a persistent selection", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Chromium emulates forced color palettes");
  await page.emulateMedia({ forcedColors: "active" });
  await page.setViewportSize({ width: 390, height: 844 });
  const { tab, press, to } = keyboard(page);
  for (const selector of ['.mini button[aria-pressed="true"]', ".weekends"]) {
    await to(selector);
    if (selector === ".weekends") await press("Space");
    const button = page.locator(selector);
    await expect(button).toHaveCSS("outline-style", "solid");
    await press(tab);
    await expect(button).toHaveCSS("outline-style", "dashed");
  }
  await to(".date");
  await press("Enter", tab, tab, "Enter");
  await focused(page, /^Set start/);
  const selected = page.locator(".date.selected");
  await expect(selected.locator(".number")).toHaveCSS("outline-style", "dashed");
  expect(await selected.evaluate((el) => getComputedStyle(el, "::before").outlineStyle)).toBe("solid");
});
