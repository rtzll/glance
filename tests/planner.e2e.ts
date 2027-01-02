import { expect, test, type Page, type Locator } from "@playwright/test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { day, monthRows } from "../src/calendar";
import type { Book } from "../src/model";

const date = (p: Page, n: number, month = 0) => p.locator(`[data-date="${day(2027, month, n)}"]`);
const input = (p: Page) => p.getByRole("textbox", { name: "Plan name" });
const saved = (p: Page) => p.evaluate(() => JSON.parse(localStorage.getItem("glance.planner")!) as Book);
const clear = async (p: Page, target = "examples") => {
  await p.getByRole("button", { name: "Clear", exact: true }).click();
  await p.getByRole("button", { name: `Clear ${target}`, exact: true }).click();
  await expect(p.locator(".clear-options")).toBeHidden();
};
type RecordedNote = { duration: number; period: number; energy: number; peakTime: number };
const recorded = (p: Page) =>
  p.evaluate(() => (window as Window & { notes?: RecordedNote[] }).notes ?? []);
const name = async (p: Page, text: string) => {
  await expect(input(p)).toBeFocused();
  await input(p).fill(text);
  await input(p).press("Enter");
  await expect(input(p)).toHaveCount(0);
};
async function box(el: Locator) {
  const b = await el.boundingBox();
  if (!b) throw new Error("Missing target");
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}
test.beforeEach(async ({ page, context }) => {
  // Every tab uses an offline audio graph, including on mobile WebKit.
  await context.addInitScript(() => {
    const notes: RecordedNote[] = [];
    Object.assign(window, { notes });
    class SilentAudio extends OfflineAudioContext {
      constructor() {
        super(1, 48000, 48000);
      }
      override resume() {
        return Promise.resolve();
      }
      close() {
        return Promise.resolve();
      }
      override createBufferSource() {
        const source = super.createBufferSource();
        const start = source.start.bind(source);
        source.start = () => {
          const buffer = source.buffer!;
          const wave = buffer.getChannelData(0);
          if (!wave.length) throw new Error("Missing audio samples");
          const peak = wave.reduce((index, x, i) => {
            const current = wave[index];
            if (current === undefined) throw new Error("Missing peak sample");
            return Math.abs(x) > Math.abs(current) ? i : index;
          }, 0);
          notes.push({
            duration: buffer.duration,
            period: wave.findIndex((value, i) => value >= 0 && (wave[i - 1] ?? 0) < 0),
            energy: wave.reduce((sum, value) => sum + value * value, 0),
            peakTime: peak / buffer.sampleRate,
          });
          start();
        };
        return source;
      }
    }
    Object.defineProperty(window, "AudioContext", { value: SilentAudio });
  });
  await page.clock.setFixedTime(new Date("2026-12-29T12:00:00Z"));
  await page.goto("/");
  await expect(page.locator("h2")).toHaveText("2027");
});
test("sound is opt-in, ticks on date crossings and keeps the release note", async ({ page }) => {
  const sound = page.getByRole("button", { name: "Sound", exact: true });
  const notes = async () => (await recorded(page)).map((n) => n.duration);
  await expect(sound).toHaveAttribute("aria-pressed", "false");
  await clear(page);
  await date(page, 10).click();
  await input(page).fill("Meeting");
  expect(await notes()).toEqual([]);
  await sound.click();
  await expect(input(page)).toBeFocused();
  await expect.poll(notes).toEqual([0.085]);
  await page.reload();
  await expect(sound).toHaveAttribute("aria-pressed", "true");
  await date(page, 11).hover();
  expect(await notes()).toEqual([]);
  const from = await box(date(page, 11));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 7, from.y);
  expect(await notes()).toEqual([]);
  for (const n of [12, 13, 12]) {
    const target = await box(date(page, n));
    await page.clock.fastForward(85);
    await page.mouse.move(target.x, target.y);
  }
  expect(await notes()).toEqual([0.04, 0.04, 0.04]);
  // The second tick has a shorter period (higher pitch); returning to
  // the first date restores the first pitch.
  const [first, higher, back] = (await recorded(page)).map((n) => n.period);
  assert(first !== undefined && higher !== undefined && back !== undefined);
  expect(higher).toBeLessThan(first);
  expect(back).toBe(first);
  await page.mouse.up();
  await name(page, "Train");
  expect(await notes()).toEqual([0.04, 0.04, 0.04, 0.175]);
  await sound.click();
  await page.getByLabel("Violet", { exact: true }).click();
  await date(page, 20).click();
  await name(page, "Museum");
  expect(await notes()).toEqual([0.04, 0.04, 0.04, 0.175]);
  await page.reload();
  await expect(sound).toHaveAttribute("aria-pressed", "false");
});
test("a full week, overlapping mark and undo each play a single soft cue", async ({ page }) => {
  await clear(page);
  await page.locator(".sound").click();
  const from = await box(date(page, 11)); // Monday
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (const n of [15, 16, 17]) {
    const to = await box(date(page, n));
    await page.clock.fastForward(100);
    await page.mouse.move(to.x, to.y);
  }
  await page.mouse.up();
  await name(page, "Away");
  const [, friday, saturday, sunday, release] = await recorded(page);
  assert(friday && saturday && sunday && release);
  expect(saturday.energy).toBeLessThan(friday.energy);
  expect(sunday.duration).toBeCloseTo(0.052, 4);
  expect(sunday.energy).toBeGreaterThan(saturday.energy);
  expect(release.duration).toBe(0.175);

  await page.clock.fastForward(100);
  await page.getByLabel("Orange", { exact: true }).click();
  await page.clock.fastForward(100);
  await date(page, 20).click();
  await name(page, "Solo");
  await page.clock.fastForward(100);
  await date(page, 13).click({ position: { x: 12, y: 9 } });
  await name(page, "Together");
  await page.clock.fastForward(100);
  await page.getByLabel("Undo", { exact: true }).click();
  const notes = await recorded(page);
  expect(notes).toHaveLength(9);
  const [solo, chord, undo] = notes.slice(-3);
  assert(solo && chord && undo);
  expect(chord.duration).toBe(solo.duration);
  expect(chord.energy).toBeLessThan(solo.energy);
  expect(undo.duration).toBe(0.085);
  expect(undo.peakTime).toBeGreaterThan(0.06);
  await expect(page.locator(".mark").filter({ hasText: "Together" })).toHaveCount(0);
});
test("first visit, inline label and color, blur, reload, edit, remove, undo", async ({ page }) => {
  const button = (label: string) => page.getByRole("button", { name: label, exact: true });
  await date(page, 13).click();
  await expect(input(page)).toBeFocused();
  await input(page).fill("Berlin");
  await button("Violet").click();
  await expect(input(page)).toBeFocused();
  await page.locator("h1").click();
  await clear(page);
  await expect(page.locator(".mark")).toHaveCount(1);
  await page.reload();
  await expect(page.locator(".mark")).toHaveText("Berlin");
  expect((await saved(page)).plans[0]).toMatchObject({ name: "Berlin", color: "Violet" });
  await page.locator(".mark").click();
  await input(page).fill("Change");
  await input(page).press("Escape");
  await expect(page.locator(".mark")).toHaveText("Berlin");
  await page.locator(".mark").click();
  await button("Delete plan").click();
  await expect(page.locator(".mark")).toHaveCount(0);
  await button("Undo").click();
  await expect(page.locator(".mark")).toHaveText("Berlin");
  await button("Redo").click();
  await expect(page.locator(".mark")).toHaveCount(0);
});
test("the plan name survives a form reset during text composition", async ({ page }) => {
  await date(page, 13).click();
  const field = input(page);
  await field.fill("Berlin");
  await field.dispatchEvent("compositionstart");
  // A native reset can interrupt composition without sending compositionend.
  await field.evaluate((el: HTMLInputElement) => el.form!.reset());
  await expect(field).toHaveValue("Berlin");
  await field.press("Enter");
  await expect(field).toHaveCount(0);
  expect((await saved(page)).plans.at(-1)?.name).toBe("Berlin");
});
test("the checkmark stays put throughout creation and never deletes an edit", async ({ page }) => {
  await date(page, 13).click();
  const check = page.locator(".edit > button");
  const point = await box(check);
  const label = "Family vacation planning and tour reservations";
  await input(page).fill(label);
  await expect(page.locator(".editing .name")).toBeHidden();
  await page.getByLabel("Violet", { exact: true }).click();
  await expect(check).toHaveAccessibleName("Done");
  expect(await box(check)).toEqual(point);
  await page.mouse.click(point.x, point.y);
  await expect(input(page)).toHaveCount(0);
  expect((await saved(page)).plans.at(-1)).toMatchObject({ name: label, color: "Violet" });
  await page.getByLabel("Undo", { exact: true }).click();
  await expect(page.locator(".mark").filter({ hasText: label })).toHaveCount(0);
  await date(page, 11).dragTo(date(page, 13));
  await expect(check).toHaveAccessibleName("Done");
});
test("keyboard users can recolor, confirm and delete without losing the editor", async ({ page }) => {
  const ski = page.locator(".mark").filter({ hasText: "Ski trip" });
  await ski.press("Enter");
  await input(page).press("Shift+Tab");
  await expect(page.locator(".swatch").last()).toBeFocused();
  for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+Tab");
  await expect(page.getByLabel("Mint", { exact: true })).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.getByRole("group", { name: "Change plan color" })).toBeVisible();
  for (let i = 0; i < 5; i++) await page.keyboard.press("Tab");
  await expect(input(page)).toBeFocused();
  await input(page).press("Enter");
  const [recolored] = (await saved(page)).plans;
  assert(recolored);
  expect(recolored.color).toBe("Mint");
  await ski.press("Enter");
  await input(page).press("Tab");
  await expect(page.getByLabel("Delete plan")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(ski).toHaveCount(0);
  await expect(date(page, 4)).toBeFocused();
});
test("the selected date and neighboring lanes stay visible while editing", async ({
  page,
  isMobile,
}) => {
  if (isMobile) await page.getByRole("button", { name: "Jul", exact: true }).tap();
  await date(page, 11, 6).click({ position: { x: 12, y: 9 } });
  await expect(date(page, 11, 6)).toHaveClass(/selected/);
  const editor = (await page.locator(".edit").boundingBox())!;
  const visit = (await page.locator(".mark").filter({ hasText: "Florence" }).first().boundingBox())!;
  expect(editor.y).toBeGreaterThanOrEqual(visit.y + visit.height);
  if (isMobile)
    expect((await page.locator(".edit > button").boundingBox())!.height).toBeGreaterThanOrEqual(44);
});
test("overlapping ranges keep their exact dates visible behind the editor", async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize({ width: isMobile ? 1366 : 900, height: 650 });
  const point = { x: 10, y: 8 };
  for (const end of [11, 12]) {
    await date(page, 10, 6).dragTo(date(page, end, 6), {
      sourcePosition: point,
      targetPosition: point,
    });
    await input(page).fill("Museum");
    await page.mouse.move(1, 1);
    await expect(page.locator(".date.selected")).toHaveText(
      end === 11 ? ["10", "11"] : ["10", "11", "12"],
    );
    await expect(date(page, end, 6).locator("b")).toHaveCSS("font-weight", "750");
    await expect(date(page, end + 1, 6).locator("b")).toHaveCSS("font-weight", "550");
    await input(page).press("Escape");
    await expect(page.locator(".date.selected")).toHaveCount(0);
  }
});
test("tap either end to choose a date in another week or month", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await date(page, 28).click();
  await input(page).fill("Skiing");
  await page.getByLabel(/Change end date/).click();
  await page.getByRole("button", { name: "Feb", exact: true }).click();
  await date(page, 5, 1).click();
  await expect(input(page)).toHaveValue("Skiing");
  await page.getByLabel(/Change start date/).click();
  await page.getByRole("button", { name: "Jan", exact: true }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(input(page)).toHaveValue("Skiing");
  await page.getByLabel(/Change start date/).click();
  await page.getByRole("button", { name: "Jan", exact: true }).click();
  await date(page, 20).click();
  await page.getByLabel("Done", { exact: true }).click();
  expect((await saved(page)).plans.at(-1)).toMatchObject({
    name: "Skiing",
    start: day(2027, 0, 20),
    end: day(2027, 1, 5),
  });
  await page.getByLabel("Undo", { exact: true }).click();
  expect((await saved(page)).plans).toHaveLength(18);
});
test("choosing a range follows its endpoint and Today without losing the label", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await date(page, 2).click();
  await input(page).fill("New Year");
  await page.getByLabel(/Change start date/).click();
  await page.locator(".today").click();
  await expect(page.locator(".date.current")).toHaveAccessibleName(/Set start/);
  await page.locator(".date.current").press("Enter");
  await expect(input(page)).toHaveValue("New Year");
  await expect(input(page)).toHaveAccessibleDescription(/Dec 29, 2026.*Jan 2, 2027/);
  await page.getByLabel(/Change end date/).click();
  await expect(date(page, 2)).toBeFocused();
  await expect(page.locator(".hint")).not.toContainText("Tap ✓");
  await page.keyboard.press("Escape");
  await input(page).press("Enter");
  expect((await saved(page)).plans.at(-1)).toMatchObject({
    name: "New Year",
    start: day(2026, 11, 29),
    end: day(2027, 0, 2),
  });
});
test("clicking around leaves no stray marks, including on reload", async ({ page, isMobile }) => {
  await clear(page);
  const pick = (n: number) => {
    const at = { position: { x: 10, y: 8 } };
    return isMobile ? date(page, n).tap(at) : date(page, n).click(at);
  };
  await pick(2);
  await expect(input(page)).toBeFocused();
  await expect(page.locator(".weekends")).toHaveText("52 open weekends");
  await pick(3);
  await expect(input(page)).toBeFocused();
  await expect(date(page, 2)).not.toHaveClass(/marked/);
  await expect(date(page, 3)).toHaveClass(/marked/);
  await page.locator("h1").click();
  await expect(page.locator(".mark")).toHaveCount(0);
  await pick(6);
  expect((await saved(page)).plans).toEqual([]);
  await page.reload();
  await expect(page.locator(".mark")).toHaveCount(0);
  await pick(11);
  await input(page).fill("Berlin");
  await pick(12);
  await expect(input(page)).toHaveValue("");
  await page.getByLabel("Mint", { exact: true }).click();
  await pick(13);
  await page.getByLabel("Keep without a label", { exact: true }).click();
  await date(page, 19).dragTo(date(page, 22));
  await expect(input(page)).toBeFocused();
  await page.locator("h1").click();
  expect((await saved(page)).plans).toMatchObject([
    { start: day(2027, 0, 11), name: "Berlin" },
    { start: day(2027, 0, 12), color: "Mint", name: "" },
    { start: day(2027, 0, 13), name: "" },
    { start: day(2027, 0, 19), end: day(2027, 0, 22), name: "" },
  ]);
});
test("clear shows counts, dismisses safely, and undoes a color or the full year", async ({
  page,
  isMobile,
}) => {
  const trigger = page.getByRole("button", { name: "Clear", exact: true });
  const options = page.getByRole("group", { name: "Clear from 2027" });
  const mint = options.getByRole("button", { name: "Clear mint" });
  if (isMobile) await trigger.tap();
  else await trigger.click();
  await expect(mint).toHaveText("Mint4");
  await expect(options.getByLabel("Clear all plans")).toHaveText("All plans18");
  await page.locator("h1").click();
  await expect(options).toBeHidden();
  await trigger.click();
  if (isMobile) await mint.tap();
  else {
    const blueMark = page.locator(".mark").filter({ hasText: "Ski trip" });
    const mintMark = page.locator(".mark").filter({ hasText: "Leipzig" });
    await mint.hover();
    await expect(blueMark).toHaveClass(/dim/);
    await expect(mintMark).not.toHaveClass(/dim/);
    await page.keyboard.press("Escape");
    await expect(options).toBeHidden();
    await expect(blueMark).not.toHaveClass(/dim/);
    await trigger.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(options.getByLabel("Clear examples")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(mint).toBeFocused();
    await expect(blueMark).toHaveClass(/dim/);
    await page.keyboard.press("Enter");
    await expect(trigger).toBeFocused();
    await expect(blueMark).not.toHaveClass(/dim/);
  }
  await expect(options).toBeHidden();
  await expect(page.getByRole("status")).toContainText("Cleared 4 plans");
  expect((await saved(page)).plans).toHaveLength(14);
  expect((await saved(page)).plans.some((p) => p.color === "Mint")).toBe(false);
  await trigger.click();
  await expect(mint).toBeHidden();
  await trigger.click();
  await page.getByLabel("Undo clear").click();
  expect((await saved(page)).plans).toHaveLength(18);
  await page.getByLabel("Next year").click();
  await expect(trigger).toBeDisabled();
  await page.locator(".date").first().click();
  await name(page, "Keep in 2028");
  await page.getByLabel("Previous year").click();
  await clear(page, "all plans");
  await expect(trigger).toBeDisabled();
  expect((await saved(page)).plans).toMatchObject([{ name: "Keep in 2028" }]);
  await page.getByLabel("Undo", { exact: true }).click();
  expect((await saved(page)).plans).toHaveLength(19);
  await page.getByLabel("Redo", { exact: true }).click();
  await page.reload();
  await expect(page.locator(".mark")).toHaveCount(0);
  await page.getByLabel("Next year").click();
  await expect(page.locator(".mark")).toHaveText("Keep in 2028");
});
test("the Clear preview names plans under the menu and tracks the active option", async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize({ width: 900, height: 650 });
  if (isMobile) await page.getByLabel("Year view").click();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.locator(".clear-trigger").click();
  const yellow = page.getByLabel("Clear yellow");
  const hint = page.locator(".covered");
  const menu = page.locator(".clear-options");
  const before = await menu.boundingBox();
  await yellow.hover();
  await expect(yellow).toHaveCSS("transition-duration", "0s");
  // Taller touch rows can also cover Race in April.
  await expect(hint).toHaveText(/^Behind menu: (Race, )?Run$/);
  await page.getByLabel("Clear blue").focus();
  await expect(hint).toBeEmpty();
  await yellow.focus();
  await expect(hint).toContainText("Run");
  expect(await menu.boundingBox()).toEqual(before);
  await page.keyboard.press("Escape");
  await expect(hint).toHaveCount(0);
});
test("a delayed opening event keeps the focused Clear preview", async ({ page }) => {
  await page.evaluate(async () => {
    const menu = document.querySelector<HTMLElement>(".clear-options")!;
    const opened = new Promise((resolve) => menu.addEventListener("toggle", resolve, { once: true }));
    document.querySelector<HTMLElement>(".clear-trigger")!.click();
    menu.querySelector<HTMLElement>('[data-clear="Blue"]')!.focus();
    await opened;
    await new Promise(requestAnimationFrame);
  });
  await expect(page.getByLabel("Clear blue")).toBeFocused();
  await expect(page.locator(".mark").filter({ hasText: "Leipzig" })).toHaveClass(/dim/);
  await page.keyboard.press("Escape");
  await expect(page.locator(".mark.dim")).toHaveCount(0);
});
test("keyboard focus owns Delete and the Clear preview even under a parked pointer", async ({
  page,
}) => {
  const ski = page.locator(".mark").filter({ hasText: "Ski trip" });
  const mint = page.locator(".mark").filter({ hasText: "Leipzig" });
  await ski.focus();
  await mint.hover();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Delete");
  await expect(ski).toHaveCount(0);
  await expect(mint).toBeVisible();
  await page.keyboard.press("Control+z");
  const trigger = page.locator(".clear-trigger");
  await trigger.focus();
  await trigger.press("Enter");
  const blue = page.locator('[data-clear="Blue"]');
  await blue.focus();
  await page.locator('[data-clear="Mint"]').hover();
  await expect(blue).toBeFocused();
  await expect(ski).not.toHaveClass(/dim/);
  await expect(mint).toHaveClass(/dim/);
  await page.keyboard.press("Enter");
  expect((await saved(page)).plans.filter((p) => p.color === "Blue")).toHaveLength(0);
  await expect(mint).toBeVisible();
  await trigger.click();
  await page.locator(".weekends").focus();
  await expect(page.locator(".clear-options")).toBeHidden();
  await trigger.click();
  await page.keyboard.press("Control+z");
  await expect(page.locator(".clear-options")).toBeHidden();
  await expect(ski).toBeVisible();
});
test("clearing an overlap and undoing it preserve row heights", async ({ page, isMobile }) => {
  if (isMobile) await page.getByRole("button", { name: "Jul", exact: true }).tap();
  else await page.setViewportSize({ width: 840, height: 740 });
  const rows = () =>
    page
      .locator(".row,footer")
      .evaluateAll((els) =>
        els.map((el) => [el.getBoundingClientRect().y + scrollY, el.getBoundingClientRect().height]),
      );
  const before = await rows();
  await clear(page);
  await expect(page.locator(".mark")).toHaveCount(0);
  expect(await rows()).toEqual(before);
  await page.getByLabel("Undo clear").click();
  await expect(page.locator(".mark").filter({ hasText: "Florence" }).first()).toBeVisible();
  expect(await rows()).toEqual(before);
});
test("the weekend label and save status stay put across count changes", async ({ page }) => {
  const position = () =>
    page.evaluate(() => {
      const weekends = document.querySelector(".weekends")!;
      const label = weekends.querySelector("span")!.lastChild!;
      const range = document.createRange();
      range.selectNodeContents(label);
      const digits = document.createRange();
      digits.selectNodeContents(weekends.querySelector("b")!);
      return [
        digits.getBoundingClientRect().x,
        range.getBoundingClientRect().x,
        weekends.getBoundingClientRect().width,
        document.querySelector(".local")?.getBoundingClientRect().x,
        document.querySelector(".manage")!.getBoundingClientRect().x,
      ];
    });
  await page.evaluate(() => document.fonts.ready);
  const before = await position();
  await clear(page);
  expect(await position()).toEqual(before);
  await page.locator(".today").click();
  await expect(page.locator(".weekends")).toHaveText("0 open weekends");
  expect(await position()).toEqual(before);
});
test("the footer distinguishes examples, personal plans and local saves", async ({ page, isMobile }) => {
  const footer = page.locator("footer");
  await expect(footer).toContainText("Saves in this browser");
  await expect(footer.locator(".examples")).toHaveText(isMobile ? "18 examples" : "18 example plans");
  await page.locator(".mark").filter({ hasText: "Ski trip" }).first().click();
  await name(page, "My holiday");
  await page.mouse.move(0, 0);
  await expect(footer.locator(".examples")).toHaveText(isMobile ? "17 examples" : "17 example plans");
  await expect(footer).toContainText("Saved in this browser");
  await page.setViewportSize({ width: isMobile ? 320 : 620, height: 840 });
  const controls = await footer.evaluate((el) => {
    const weekends = el.querySelector(".weekends");
    const clear = el.querySelector(".clear-trigger");
    if (!weekends || !clear) throw new Error("Missing footer buttons");
    return {
      gap: Math.abs(weekends.getBoundingClientRect().y - clear.getBoundingClientRect().y),
      width: document.body.scrollWidth - document.body.clientWidth,
    };
  });
  expect(controls.width).toBe(0);
  expect(controls.gap).toBeLessThan(8);
  await clear(page);
  await expect(footer.locator(".examples")).toHaveCount(0);
  expect((await saved(page)).plans).toMatchObject([{ name: "My holiday" }]);
});
test("clearing from the bottom edge reveals the full Undo message", async ({ page, isMobile }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Jul", exact: true }).click();
  await page.evaluate(() => document.fonts.ready);
  // Use real coordinates: locator.click() can scroll the footer into view first.
  const { x, y } = await box(page.locator(".clear-trigger"));
  if (isMobile) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  await page.getByLabel("Clear all plans").click();
  const undo = page.getByLabel("Undo clear");
  await expect
    .poll(() =>
      undo.evaluate((button) => {
        const { x, y, width, height } = button.getBoundingClientRect();
        return (
          y >= 0 &&
          y + height <= innerHeight &&
          button.contains(document.elementFromPoint(x + width / 2, y + height / 2))
        );
      }),
    )
    .toBe(true);
  await expect(undo).not.toBeFocused();
  await undo.click();
  expect((await saved(page)).plans).toHaveLength(18);
});
test("Undo clear waits for keyboard users, then starts a fresh timeout", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-29T12:00:00Z") });
  await page.reload();
  await clear(page);
  const undo = page.getByLabel("Undo clear");
  await undo.focus();
  await page.clock.fastForward(8000);
  await expect(undo).toBeFocused();
  await page.locator(".weekends").focus();
  await page.clock.fastForward(2000);
  await expect(undo).toBeVisible();
  await page.clock.fastForward(4000);
  await expect(undo).toHaveCount(0);
  await expect(page.getByLabel("Undo", { exact: true })).toBeEnabled();
});
test("undo clear survives a year change, reload and redo until the next edit", async ({
  page,
  context,
}) => {
  await date(page, 12).click();
  await name(page, "Train");
  const before = await saved(page);
  await clear(page, "all plans");
  await page.getByLabel("Next year").click();
  await page.getByLabel("Dark mode").click();
  const undo = page.getByLabel("Undo", { exact: true });
  await expect(undo).toHaveAttribute("title", "Undo clear in 2027");
  const other = await context.newPage();
  await other.goto("/");
  await expect(other.getByLabel("Undo", { exact: true })).toBeDisabled();
  await other.close();
  await page.reload();
  await expect(page.locator("h2")).toHaveText("2028");
  await undo.click();
  await expect(page.locator("h2")).toHaveText("2027");
  expect(await saved(page)).toEqual({ ...before, dark: true });
  await expect(undo).toBeDisabled();
  await page.getByLabel("Redo", { exact: true }).click();
  await page.reload();
  await expect(undo).toBeEnabled();
  await date(page, 13).click();
  await input(page).fill("Newer");
  await page.reload();
  await expect(undo).toBeDisabled();
  await expect(page.locator(".mark")).toHaveText("Newer");
});
test("an intervening edit in another tab invalidates clear recovery", async ({ page, context }) => {
  await clear(page, "all plans");
  const other = await context.newPage();
  await other.goto("/");
  await date(other, 14).click();
  await name(other, "Keep");
  await other.close();
  await page.reload();
  await expect(page.getByLabel("Undo", { exact: true })).toBeDisabled();
  await expect(page.locator(".mark")).toHaveText("Keep");
});
test("failure to save a recovery copy does not break saving or in-memory undo", async ({ page }) => {
  await page.evaluate(() => {
    Object.defineProperty(window, "sessionStorage", {
      get() {
        throw new Error("blocked");
      },
    });
  });
  await clear(page);
  expect((await saved(page)).plans).toEqual([]);
  await page.getByLabel("Undo", { exact: true }).click();
  expect((await saved(page)).plans).toHaveLength(18);
});
test("hover delete targets one plan and never repeats through a stack", async ({ page, isMobile }) => {
  const plan = (text: string) => page.locator(".mark").filter({ hasText: text });
  const ski = plan("Ski trip");
  await ski.hover();
  await expect(page.getByRole("status")).toContainText("Delete to remove");
  await page.keyboard.press("Backspace");
  await expect(ski).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect(ski).toHaveCount(1);

  if (isMobile) await page.getByRole("button", { name: "Jul", exact: true }).tap();
  const trip = plan("Italian summer");
  const visit = plan("Florence");
  await visit.first().hover();
  await page.keyboard.down("Delete");
  await expect(visit).toHaveCount(0);
  await trip.first().hover();
  await page.keyboard.down("Delete");
  await page.keyboard.up("Delete");
  await expect(trip.first()).toBeVisible();
  await page.keyboard.press("Control+z");
  await expect(visit.first()).toBeVisible();

  // The number sits on the top lane, even when another plan overlaps.
  await date(page, 11, 6).hover({ position: { x: 10, y: 7 } });
  await expect(page.getByRole("status")).toContainText("Italian summer");
  await page.keyboard.press("Delete");
  await expect(trip).toHaveCount(0);
  await expect(visit.first()).toBeVisible();
  await expect(page.getByRole("status")).not.toContainText("Italian summer");
  await page.keyboard.press("Control+z");
  await expect(page.getByRole("status")).toContainText("Italian summer");
  await page.keyboard.press("Backspace");
  await expect(trip).toHaveCount(0);
  await expect(visit.first()).toBeVisible();
});
test("editing, dragging and the clear menu protect plans from hover delete", async ({ page }) => {
  const ski = page.locator(".mark").filter({ hasText: "Ski trip" });
  const other = page.locator(".mark").filter({ hasText: "Leipzig" });
  await other.click();
  await input(page).fill("Berlin!");
  await ski.hover();
  await page.keyboard.press("Backspace");
  await expect(input(page)).toHaveValue("Berlin");
  await input(page).press("Escape");
  await page.locator(".clear-trigger").click();
  await ski.hover();
  await page.keyboard.press("Delete");
  await page.keyboard.press("Escape");
  await expect(page.locator(".clear-options")).toBeHidden();
  await ski.hover();
  await page.mouse.down();
  await page.keyboard.press("Delete");
  const target = await box(date(page, 11));
  await page.mouse.move(target.x, target.y);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(ski).toHaveCount(1);
  await ski.hover();
  await other.focus();
  await page.keyboard.press("Delete");
  await expect(other).toHaveCount(0);
  await expect(ski).toHaveCount(1);
});
test("Escape cancels a press before or after a drag and arrows cannot commit it", async ({ page }) => {
  const ski = page.locator(".mark").filter({ hasText: "Ski trip" });
  for (const move of [false, true]) {
    await ski.hover();
    await page.mouse.down();
    if (move) {
      const to = await box(date(page, 10));
      await page.mouse.move(to.x, to.y);
      await page.keyboard.press("ArrowRight");
    }
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(input(page)).toHaveCount(0);
    await expect(page.locator(".preview")).toHaveCount(0);
    await expect(ski).toHaveAttribute("title", /Jan 4 – Jan 8/);
    await expect(page.getByLabel("Undo", { exact: true })).toBeDisabled();
  }
});
test("marks without labels, weekends, navigation and theme persist", async ({ page }) => {
  await clear(page);
  await expect(page.locator(".weekends")).toHaveText("52 open weekends");
  await page.locator(".weekends").click();
  await expect(date(page, 2)).toHaveClass(/free/);
  await date(page, 2).click();
  await input(page).press("Enter");
  await expect(page.locator(".weekends")).toHaveText("51 open weekends");
  await expect(date(page, 3)).not.toHaveClass(/free/);
  await page.getByLabel("Dark mode").click();
  await page.getByLabel("Next year").click();
  await expect(page.locator("h2")).toHaveText("2028");
  await page.reload();
  await expect(page.locator("main")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("h2")).toHaveText("2028");
  await page.getByLabel("Previous year").click();
  await expect(page.locator(".mark")).toHaveCount(1);
  await page.locator(".today").click();
  await expect(page.locator(".date.current b")).toHaveText("29");
});
test("the month overview shows both plans even when the shorter one was drawn first", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await clear(page);
  await date(page, 7).click();
  await name(page, "Florence");
  await page.getByLabel("Mint", { exact: true }).click();
  await date(page, 5).dragTo(date(page, 9));
  await name(page, "Italy");
  const jan = page.getByRole("button", { name: "Jan", exact: true });
  const bands = jan.locator("i").nth(6).locator("span");
  await expect(bands).toHaveCount(2);
  await expect(bands.first()).toHaveCSS("background-color", "rgb(22, 184, 141)");
  await expect(bands.last()).toHaveCSS("background-color", "rgb(57, 120, 250)");
  await expect(jan).toHaveAccessibleDescription(/overlapping on 1 day/);
});
test("dates expose today, free weekends and occupied lower lanes", async ({ page }) => {
  await expect(page.locator(".mark").first()).toHaveAccessibleDescription(/Blue.*Example/);
  await page.locator(".weekends").click();
  await expect(date(page, 2)).toHaveAccessibleDescription("Open weekend");
  await date(page, 7).dragTo(date(page, 9), { sourcePosition: { x: 10, y: 6 } });
  await name(page, "Flight");
  await expect(date(page, 9)).toHaveAccessibleName(/Add another plan/);
  await page.locator(".today").click();
  await expect(page.locator('.date[aria-current="date"]')).toHaveText("29");
});
test("a crowded export fits its full date key in columns", async ({ page }) => {
  const plans = Array.from({ length: 1000 }, (_, i) => ({
    id: i + 1,
    start: day(2027) + (i % 365),
    end: day(2027) + (i % 365),
    name: ["Yoga", "Late shift", "Daycare pickup"][i % 3],
    color: ["Blue", "Orange", "Mint"][i % 3],
    example: false,
  }));
  await page.evaluate(
    (plans) =>
      localStorage.setItem(
        "glance.planner",
        JSON.stringify({ year: 2027, plans, color: "Blue", dark: false, sound: false }),
      ),
    plans,
  );
  await page.reload();
  const download = page.waitForEvent("download");
  await page.locator(".export").click();
  const bytes = await readFile(await (await download).path());
  const w = bytes.readUInt32BE(16),
    h = bytes.readUInt32BE(20);
  expect(w).toBeGreaterThan(1920);
  expect(h).toBeLessThan(4 * w);
  expect(w * h).toBeLessThanOrEqual(16_000_000);
});
test("the editor leaves adjacent short marks readable in a crowded lane", async ({ page }) => {
  await clear(page);
  for (const n of [11, 12, 13]) {
    await date(page, n).click();
    await name(page, n === 12 ? "Yoga" : "Lunch");
  }
  const yoga = page.locator(".name").filter({ hasText: "Yoga" });
  expect(await yoga.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await page.locator(".mark").first().click();
  const edit = (await page.locator(".edit").boundingBox())!;
  const label = (await yoga.boundingBox())!;
  expect(label.y + label.height).toBeLessThan(edit.y);
});
test("exporting keeps the other toolbar controls anchored even on failure", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator(".year-view")).toBeVisible();
  await page.addStyleTag({
    content: ".export { font-family: Verdana, sans-serif; letter-spacing: 0.06em; }",
  });
  await page.evaluate(async () => {
    await document.fonts.ready;
    const gate = Promise.withResolvers<void>();
    window.addEventListener("finish-encoding", () => gate.resolve(), { once: true });
    HTMLCanvasElement.prototype.toBlob = (callback) => {
      void gate.promise.then(() => callback(null));
    };
  });
  const positions = () =>
    page.locator(".palette,.sound,.export,.export svg").evaluateAll((els) =>
      els.map((el) => {
        const { x, width } = el.getBoundingClientRect();
        return [x, width];
      }),
    );
  const initial = await positions();
  await page.locator(".export").click();
  await expect(page.locator(".export")).toBeDisabled();
  expect(await positions()).toEqual(initial);
  await page.evaluate(() => window.dispatchEvent(new Event("finish-encoding")));
  await expect(page.locator(".export")).toBeEnabled();
  await expect(page.getByRole("alert")).toContainText("Try again");
  expect(await positions()).toEqual(initial);
});
test("a failed export stays by Export through Undo until retry", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "May", exact: true }).click();
  await clear(page, "blue");
  await page.evaluate(() => {
    const original = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "toBlob")!;
    HTMLCanvasElement.prototype.toBlob = (callback) => {
      Object.defineProperty(HTMLCanvasElement.prototype, "toBlob", original);
      callback(null);
    };
  });
  const button = page.locator(".export");
  const error = page.getByRole("alert");
  await button.click();
  await expect(error).toContainText("Couldn’t download the PNG");
  const alert = (await error.boundingBox())!;
  expect(alert.y).toBeGreaterThan((await box(button)).y);
  expect(alert.y + alert.height).toBeLessThanOrEqual((await page.locator(".mini").boundingBox())!.y);
  await page.getByLabel("Undo clear").click();
  expect((await saved(page)).plans).toHaveLength(18);
  await expect(error).toBeVisible();
  await Promise.all([page.waitForEvent("download"), button.click()]);
  await expect(error).toHaveCount(0);
});
test("the full year exports as a high resolution PNG", async ({ page }) => {
  const download = page.waitForEvent("download");
  await page.locator(".export").click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("glance-2027.png");
  const bytes = await readFile(await file.path());
  expect(bytes.toString("ascii", 1, 4)).toBe("PNG");
  expect(bytes.readUInt32BE(16)).toBe(3840);
  expect(bytes.readUInt32BE(20)).toBeGreaterThan(2000);
});
test("PNG dates match the year grid, including highlighted weekends", async ({ page }) => {
  // Capture what goes into the download without depending on font rasterization.
  const labels = await page.evaluateHandle(() => {
    const drawn: { text: string; y: number; align: CanvasTextAlign; ink: string }[] = [];
    const proto = CanvasRenderingContext2D.prototype;
    const fill = Reflect.get(proto, "fillText");
    proto.fillText = function (...args) {
      const ink = typeof this.fillStyle === "string" ? this.fillStyle : "";
      drawn.push({ text: args[0], y: args[2], align: this.textAlign, ink });
      fill.apply(this, args);
    };
    return drawn;
  });
  const expected = monthRows(2027).flatMap(({ start, end }) =>
    Array.from({ length: end - start + 1 }, (_, i) => String(i + 1)),
  );
  for (const highlight of [false, true]) {
    if (highlight) {
      await page.getByLabel("Dark mode").click();
      await page.locator(".weekends").click();
    }
    const free = await page
      .locator("main")
      .evaluate((el) => getComputedStyle(el).getPropertyValue("--free-ink").trim());
    await Promise.all([page.waitForEvent("download"), page.locator(".export").click()]);
    const drawn = await labels.evaluate((items) => items.splice(0));
    const rows = new Set(drawn.filter(({ text }) => text === "1").map(({ y }) => y));
    const dates = drawn.filter(({ y }) => rows.has(y));
    expect(dates.map(({ text }) => text)).toEqual(expected);
    expect(dates.every(({ align }) => align === "center")).toBe(true);
    expect(dates.filter(({ ink }) => ink === free)).toHaveLength(highlight ? 72 : 0);
  }
});
test("footer buttons receive the first tap while a draft is open", async ({ page, isMobile }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const press = async (target: Locator) => (isMobile ? target.tap() : target.click());
  for (const selector of [".clear-trigger", ".weekends"]) {
    await press(date(page, 11));
    await expect(input(page)).toBeFocused();
    await press(page.locator(selector));
    await expect(input(page)).toHaveCount(0);
    if (selector === ".clear-trigger") {
      await expect(page.locator(".clear-options")).toBeVisible();
      await page.keyboard.press("Escape");
    } else await expect(page.locator(".weekends")).toHaveAttribute("aria-pressed", "true");
    await expect(date(page, 11)).not.toHaveClass(/marked/);
  }
});
test("switching to a date below an editor takes one tap", async ({ page, isMobile }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.getByRole("button", { name: "Feb", exact: true }).click();
  const pick = (n: number) => {
    const target = date(page, n, 1);
    const at = { position: { x: 16, y: 10 } };
    return isMobile ? target.tap(at) : target.click(at);
  };
  await pick(4);
  await expect(input(page)).toBeFocused();
  await pick(13);
  await expect(date(page, 13, 1)).toHaveClass(/selected/);
  await expect(input(page)).toBeFocused();
  await expect(date(page, 4, 1)).not.toHaveClass(/marked/);
  await input(page).fill("Train");
  await pick(18);
  await expect(date(page, 18, 1)).toHaveClass(/selected/);
  expect((await saved(page)).plans.at(-1)).toMatchObject({ name: "Train", start: day(2027, 1, 13) });
});
test("dismissing a draft cannot shift a horizontal drag into the next row", async ({
  page,
  isMobile,
}) => {
  await date(page, 6).click({ position: { x: 10, y: 6 } });
  const month = isMobile ? 0 : 1;
  const start = isMobile ? 11 : 7;
  const a = date(page, start, month);
  const b = date(page, start + 2, month);
  // WebKit shrinks the visual viewport while the label keyboard is open.
  await a.scrollIntoViewIfNeeded();
  const rect = (await a.boundingBox())!;
  const y = rect.y + rect.height - 4;
  await page.mouse.move(rect.x + 12, y);
  await page.mouse.down();
  await page.mouse.move((await box(b)).x, y, { steps: 10 });
  expect((await a.boundingBox())!.y).toBeCloseTo(rect.y, 0);
  await page.mouse.up();
  await name(page, "Train");
  expect((await saved(page)).plans.at(-1)).toMatchObject({
    start: day(2027, month, start),
    end: day(2027, month, start + 2),
  });
});
test("drag, type immediately, overlap via number, move, resize and cancel", async ({
  page,
  isMobile,
}) => {
  await clear(page);
  if (isMobile) {
    await date(page, 11).dragTo(date(page, 15));
    await name(page, "Train");
    expect((await saved(page)).plans[0]).toMatchObject({
      name: "Train",
      start: day(2027, 0, 11),
      end: day(2027, 0, 15),
    });
    await date(page, 13).tap({ position: { x: 12, y: 9 } });
    await name(page, "Lunch");
    await expect(page.locator(".mark")).toHaveCount(2);
    return;
  }
  await date(page, 6).dragTo(date(page, 2));
  await page.keyboard.type("Milan");
  await expect(input(page)).toHaveValue("Milan");
  await input(page).press("Enter");
  const milan = page.locator(".mark").filter({ hasText: "Milan" });
  await expect(milan).toHaveCount(1);
  await date(page, 4).click({ position: { x: 12, y: 9 } });
  await name(page, "Opera");
  const opera = page.locator(".mark").filter({ hasText: "Opera" });
  expect((await box(opera)).y).toBeGreaterThan((await box(milan)).y);
  await milan.dragTo(date(page, 12));
  let plans = (await saved(page)).plans;
  expect(plans[0]).toMatchObject({ start: day(2027, 0, 10), end: day(2027, 0, 14) });
  await milan.locator(".end").dragTo(date(page, 17));
  plans = (await saved(page)).plans;
  assert(plans[0]);
  expect(plans[0].end).toBe(day(2027, 0, 17));
  const a = await box(opera),
    b = await box(date(page, 22));
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await expect(page.locator(".preview")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.locator(".preview")).toHaveCount(0);
  expect((await saved(page)).plans).toEqual(plans);
  await date(page, 30).dragTo(date(page, 3, 1));
  await name(page, "Trip");
  const trip = page.locator(".mark").filter({ hasText: "Trip" });
  await expect(trip).toHaveCount(2);
  await trip.last().hover();
  await page.keyboard.press("Backspace");
  await expect(trip).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect(trip).toHaveCount(2);
  await page.keyboard.press("Control+z");
  await expect(trip).toHaveCount(0);
});
test("desktop and phone keep dates accessible and preserve the current edit across resize", async ({
  page,
  isMobile,
}) => {
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
  if (isMobile) {
    await page.getByRole("button", { name: "Mar", exact: true }).tap();
    await date(page, 20, 2).tap({ position: { x: 16, y: 8 } });
    await name(page, "Cherry blossoms");
    await expect(page.locator(".mark").filter({ hasText: "Cherry blossoms" })).toHaveCount(1);
  } else {
    await expect(page.locator(".date")).toHaveCount(365);
    expect(await page.evaluate(() => document.body.scrollHeight <= innerHeight)).toBe(true);
    await date(page, 13, 4).focus();
    await page.keyboard.press("ArrowRight");
    await expect(date(page, 14, 4)).toBeFocused();
    await page.keyboard.press("Enter");
    await input(page).fill("Dinner");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator(".mini")).toBeVisible();
    await expect(page.locator(".month")).toHaveText("May 2027");
    await expect(page.locator(".mark").filter({ hasText: "Dinner" })).toHaveCount(1);
  }
});
test("a late Today focus cannot close an editor opened in the same frame", async ({ page }) => {
  await page.evaluate(async () => {
    document.querySelector<HTMLElement>(".today")!.click();
    await Promise.resolve();
    document.querySelector<HTMLElement>(".date.current")!.click();
    await new Promise(requestAnimationFrame);
  });
  await expect(input(page)).toBeFocused();
});
test("one date stays tabbable across layouts and Today moves focus", async ({ page }) => {
  await date(page, 13).focus();
  for (const width of [1440, 390, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(page.locator(".date")).toHaveCount(width === 390 ? 31 : 365);
    await expect(page.locator('.date[tabindex="0"]')).toHaveCount(1);
    await expect(date(page, 13)).toBeFocused();
  }
  await page.locator(".today").click();
  await expect(page.locator(".date.current")).toBeFocused();
  await expect(page.locator(".date.current")).toBeInViewport();
});
test("nudging across a month preserves focus and undo follows the edit", async ({ page, isMobile }) => {
  await date(page, 31).click();
  await name(page, "Train");
  const train = page.locator(".mark").filter({ hasText: "Train" });
  await train.focus();
  await page.keyboard.press("ArrowRight");
  await expect(train).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(train).toHaveAttribute("title", /Feb 2/);
  if (isMobile) await page.getByRole("button", { name: "Aug", exact: true }).click();
  await page.getByLabel("Undo", { exact: true }).click();
  await expect(train).toHaveAttribute("title", /Feb 1/);
  await page.getByLabel("Undo", { exact: true }).click();
  await expect(train).toHaveAttribute("title", /Jan 31/);
  await page.getByLabel("Redo", { exact: true }).click();
  await expect(train).toHaveAttribute("title", /Feb 1/);
});
test("the Clear menu fits above its button even in a four-week month", async ({ page, isMobile }) => {
  for (const [width, height] of [
    [isMobile ? 1024 : 768, 768],
    [568, 320],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.getByRole("button", { name: "Feb", exact: true }).click();
    const clearButton = page.locator(".clear-trigger");
    await clearButton.click();
    const menu = page.locator(".clear-options");
    await expect(menu.locator("strong")).toBeInViewport({ ratio: 1 });
    const bounds = (await menu.boundingBox())!;
    expect(bounds.y + bounds.height).toBeLessThan((await clearButton.boundingBox())!.y);
    await page.getByLabel("Clear all plans").scrollIntoViewIfNeeded();
    await expect(page.getByLabel("Clear all plans")).toBeInViewport({ ratio: 0.99 });
    await page.keyboard.press("Escape");
  }
});
test("the toolbar stays aligned when editing adds a scrollbar", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 650 });
  await expect(page.locator(".year-view")).toBeVisible();
  await page.addStyleTag({ content: "::-webkit-scrollbar { width: 15px; }" });
  const positions = () =>
    page
      .locator(".palette,.export,.sheet")
      .evaluateAll((els) =>
        els.map((el) => [el.getBoundingClientRect().x, el.getBoundingClientRect().width]),
      );
  const before = await positions();
  await date(page, 11).click();
  await expect(input(page)).toBeFocused();
  expect(await page.evaluate(() => document.body.scrollHeight > innerHeight)).toBe(true);
  expect(await positions()).toEqual(before);
  await input(page).press("Escape");
  expect(await positions()).toEqual(before);
});
test("short windows keep the grid and actions in reach", async ({ page, isMobile }) => {
  if (!isMobile) {
    await page.setViewportSize({ width: 1366, height: 650 });
    await expect(page.locator("footer")).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 620, height: 840 });
    await expect(page.locator(".mini")).toBeVisible();
  }
  await page.setViewportSize({ width: isMobile ? 844 : 800, height: 390 });
  await page.getByRole("button", { name: "May", exact: true }).click();
  await expect(date(page, 1, 4)).toBeInViewport();
  await page.locator(".clear-trigger").click();
  await expect(page.getByLabel("Clear all plans")).toBeInViewport();
});
test("landscape weekdays stay above a scrolled editor and Tab reveals its actions", async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize({ width: isMobile ? 844 : 667, height: 390 });
  await date(page, 1).click();
  await input(page).fill("NYD");
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  const weekdays = page.locator(".weekdays");
  await expect
    .poll(() =>
      weekdays.locator("span").evaluateAll(
        (days) =>
          days.filter((el) => {
            const { x, y, width, height } = el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
          }).length,
      ),
    )
    .toBe(7);
  await page.keyboard.press("Tab");
  const done = page.getByLabel("Done", { exact: true });
  await expect(done).toBeFocused();
  const bar = (await weekdays.boundingBox())!;
  expect((await done.boundingBox())!.y).toBeGreaterThanOrEqual(bar.y + bar.height);
});
test("choosing a month on a short phone reveals the dates, including while picking", async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const choose = async (label: string) => {
    const month = page.getByRole("button", { name: label, exact: true });
    if (isMobile) await month.tap();
    else await month.click();
    await expect(page.locator(".calendar")).toBeInViewport({ ratio: 0.99 });
  };
  await choose("Jul");
  await date(page, 31, 6).click();
  await page.getByLabel(/Change end date/).click();
  await choose("Aug");
  await expect(date(page, 31, 7)).toBeInViewport({ ratio: 0.99 });
});
test("tablet months use the available height and keep all six weeks reachable", async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.getByRole("button", { name: "Aug", exact: true }).click();
  const mini = page.locator(".mini");
  const sheet = page.locator(".sheet");
  expect((await sheet.boundingBox())!.width).toBeGreaterThan(700);
  expect((await mini.locator("button").first().boundingBox())!.height).toBeGreaterThanOrEqual(32);
  await expect(date(page, 31, 7)).toBeInViewport({ ratio: 0.99 });
  await page.setViewportSize({ width: isMobile ? 1024 : 800, height: 768 });
  const left = (await mini.boundingBox())!;
  const right = (await sheet.boundingBox())!;
  expect(right.x).toBeGreaterThan(left.x + left.width);
  expect(right.height).toBeGreaterThan(450);
  expect(Math.abs(right.y + right.height - left.y - left.height)).toBeLessThan(1);
  await expect(page.locator("footer")).toBeInViewport({ ratio: 1 });
});
test("returning from year view keeps the month selected in the overview", async ({ page, isMobile }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.getByRole("button", { name: "Feb", exact: true }).click();
  await page.setViewportSize({ width: 1024, height: 768 });
  if (isMobile) await page.getByLabel("Year view").tap();
  await expect(page.locator(".date")).toHaveCount(365);
  if (isMobile) await page.getByLabel("Month view").tap();
  else await page.setViewportSize({ width: 768, height: 1024 });
  await expect(page.locator(".month")).toHaveText("Feb 2027");
});
test("a draft stays editable and visible through rotation and tablet layout changes", async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Jul", exact: true }).click();
  await date(page, 29, 6).click();
  for (const [width, height] of [
    [844, 390],
    [1024, 768],
    [1440, 900],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(input(page)).toBeFocused();
    await expect(page.locator(".edit")).toBeInViewport({ ratio: 0.99 });
    if (isMobile && width === 1024) {
      await expect(page.locator(".mini")).toBeVisible();
      await page.getByLabel("Year view").tap();
      await expect(page.locator(".date")).toHaveCount(365);
      await page.getByLabel("Month view").tap();
      await expect(page.locator(".month")).toHaveText("Jul 2027");
    }
  }
  await name(page, "Train");
  expect((await saved(page)).plans.at(-1)?.start).toBe(day(2027, 6, 29));
});
test("the footer resumes a stationary hover or focus when Undo expires", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-29T12:00Z") });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  const ski = page.locator(".mark").filter({ hasText: "Ski trip" });
  const details = page.locator(".inspect");
  for (const color of ["mint", "yellow"]) {
    await clear(page, color);
    if (color === "mint") await ski.hover();
    else {
      await page.keyboard.press("Tab");
      await ski.focus();
    }
    await expect(page.getByLabel("Undo clear")).toBeVisible();
    await expect(details).toBeHidden();
    await page.clock.fastForward(5300);
    await expect(details).toBeVisible();
    await expect(details).toContainText("Ski trip");
    await expect(details).toContainText(color === "mint" ? "Drag to move" : "Shift end");
  }
});
test("hover details and temporary messages share a stable footer", async ({ page, isMobile }) => {
  await page.setViewportSize({ width: isMobile ? 390 : 1024, height: isMobile ? 844 : 768 });
  await page.evaluate(() => document.fonts.ready);
  const bounds = () =>
    page
      .locator("footer,.hint,.clear-trigger")
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
  const initial = await bounds();
  if (!isMobile) {
    await page.locator(".mark").first().hover();
    await expect(page.locator(".inspect")).toContainText("Delete to remove");
    expect(await bounds()).toEqual(initial);
  }
  // Canvas encoding can take longer than the assertion timeout on busy
  // machines. The notice starts when the browser accepts the download.
  await Promise.all([page.waitForEvent("download"), page.locator(".export").click()]);
  await expect(page.locator(".feedback")).toHaveText("PNG downloaded");
  expect(await bounds()).toEqual(initial);
  await clear(page, "blue");
  await expect(page.getByLabel("Undo clear")).toBeVisible();
  expect(await bounds()).toEqual(initial);
});
test("the footer keeps instructions readable for long plans", async ({ page, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 1024, height: 740 });
  const plan = page.locator(".mark").first();
  await plan.click();
  await name(page, "Anniversary ".repeat(13));
  await plan.hover();
  const hint = page.locator(".hint");
  await expect(hint).toContainText("Delete to remove");
  expect(await hint.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  if (!isMobile) {
    await page.setViewportSize({ width: 1366, height: 650 });
    const center = (await box(page.locator(".sheet"))).x;
    expect(Math.abs((await box(hint)).x - center)).toBeLessThan(1);
    await expect(hint).toBeInViewport({ ratio: 1 });
  }
});
test("a press at the edge of Open weekends keeps its target", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => document.fonts.ready);
  const button = page.locator(".weekends");
  const before = (await button.boundingBox())!;
  await page.mouse.move(before.x + 1, before.y + before.height / 2);
  await page.mouse.down();
  await button.evaluate(async (el) => {
    await Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished));
  });
  expect(await button.boundingBox()).toEqual(before);
  await page.mouse.up();
  await expect(button).toHaveAttribute("aria-pressed", "true");
});
test("month rows stay still on press and reduced motion keeps controls still", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const month = page.locator(".mini button").first();
  for (const control of [month, page.locator(".swatch").first(), page.locator(".today")]) {
    await control.hover();
    await page.mouse.down();
    await expect(control).toHaveCSS("transform", "none");
    if (await control.locator(":scope > span").count())
      await expect(control.locator(":scope > span")).toHaveCSS("transform", "none");
    await page.mouse.up();
  }
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await month.hover();
  await page.mouse.down();
  await expect(month).toHaveCSS("transform", "none");
  await page.mouse.up();
});
test("forced colors retain blank marks, selection, focus and drag outlines", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Chromium emulates forced color palettes");
  await page.emulateMedia({ forcedColors: "active" });
  const start = date(page, 12);
  await start.press("Enter");
  await input(page).press("Enter");
  const fill = page.locator(".mark").filter({ hasText: /^$/ }).locator(".fill");
  await expect(fill).toHaveCSS("border-top-style", "solid");
  await expect(start).toBeFocused();
  expect(await start.evaluate((el) => getComputedStyle(el, "::before").outlineStyle)).toBe("dashed");
  const a = await box(date(page, 13));
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(a.x + 80, a.y);
  await expect(page.locator(".preview")).toHaveCSS("outline-style", "dashed");
  await page.mouse.up();
  await expect(page.locator(".selected .number")).toHaveCSS("outline-style", "dashed");
});
test("keyboard edits announce the affected plan and undo without reading hover hints", async ({
  page,
}) => {
  const announcement = page.locator(".announcement");
  await date(page, 13).focus();
  await expect(page.locator(".inspect")).toContainText("Arrow keys");
  await date(page, 13).press("Enter");
  await name(page, "Train");
  await expect(announcement).toContainText("Set Train, Wed, Jan 13");
  const train = page.locator(".mark").filter({ hasText: "Train" });
  await train.focus();
  await expect(page.locator(".inspect")).toContainText("Shift end");
  await train.press("ArrowRight");
  await expect(announcement).toContainText("Set Train, Thu, Jan 14");
  await train.press("Delete");
  await expect(announcement).toContainText("Removed Train");
  await page.keyboard.press("Control+z");
  await expect(announcement).toContainText("Undid edit in 2027");
});
test("the year controls and save status stay put with a fallback font", async ({ page }) => {
  const positions = () =>
    page.locator(".year button, .local, .examples, .clear-trigger").evaluateAll((buttons) =>
      buttons.map((button) => {
        const { x, y, height } = button.getBoundingClientRect();
        return [x, y, height];
      }),
    );
  await page.evaluate(() => document.fonts.ready);
  const loaded = await positions();
  for (const family of ["system-ui, sans-serif", "Verdana, sans-serif"]) {
    await page.addStyleTag({ content: `body { font-family: ${family} }` });
    expect(await positions()).toEqual(loaded);
  }
});
test("weekdays stay accessible without appearing on year-grid hover or focus", async ({
  page,
  isMobile,
}) => {
  for (const width of isMobile ? [320, 341, 390] : [900, 1300, 1301, 1700]) {
    await page.setViewportSize({ width, height: 900 });
    const wednesday = date(page, 13);
    await expect(wednesday).toHaveAccessibleName("Mark Jan 13, Wed");
    const center = await box(wednesday);
    expect(Math.abs(center.x - (await box(wednesday.locator("b"))).x)).toBeLessThan(1);
    if (!isMobile) {
      await wednesday.hover();
      await expect(wednesday).not.toHaveAttribute("title");
      await expect(page.getByRole("status")).toHaveText(
        "Click or drag to mark days · Type to add a label",
      );
      await expect(page.locator(".number small:visible")).toHaveCount(0);
      await wednesday.focus();
      await page.keyboard.press("ArrowRight");
      await expect(date(page, 14)).toBeFocused();
      await expect(page.locator(".number small:visible")).toHaveCount(0);
      continue;
    }
    await expect(page.locator(".weekdays span")).toHaveText([
      "Mon",
      "Tue",
      "Wed",
      "Thu",
      "Fri",
      "Sat",
      "Sun",
    ]);
    await expect(wednesday).toHaveText("13");
    expect(Math.abs(center.x - (await box(page.locator(".weekdays span").nth(2))).x)).toBeLessThan(1);
  }
});
test("the first Glance edit preserves a copy of the old calendar", async ({ page }) => {
  const previous = JSON.stringify({
    year: 2027,
    dark: true,
    color: "Mint",
    plans: [
      { id: 1, start: day(2027), end: day(2027), color: "Blue", name: "Original", example: false },
    ],
  });
  await page.evaluate((data) => localStorage.setItem("unbooked.planner", data), previous);
  await page.reload();
  await expect(page.locator("h1")).toHaveText("Glance");
  await expect(page.locator(".mark")).toHaveText("Original");
  await page.locator(".mark").click();
  await name(page, "Updated");
  expect(await page.evaluate(() => localStorage.getItem("unbooked.planner"))).toBe(previous);
  expect(await saved(page)).toMatchObject({ dark: true, color: "Mint", sound: false });
  await page.reload();
  await expect(page.locator(".mark")).toHaveText("Updated");
});
test("a save conflict fits between the controls and the first row", async ({ page, isMobile }) => {
  const sizes: [number, number][] = isMobile
    ? [
        [320, 568],
        [390, 844],
        [1024, 768],
      ]
    : [
        [840, 740],
        [900, 650],
        [1440, 900],
      ];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.reload();
    await expect(page.locator(".sheet")).toBeVisible();
    // Cover a wider fallback than the default font on macOS.
    await page.addStyleTag({ content: ".warning { font-family: Verdana, sans-serif; }" });
    await page.evaluate(() => document.fonts.ready);
    const positions = () =>
      page
        .locator("header button,.sheet,.mini,.clear-trigger")
        .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
    const before = await positions();
    await page.evaluate(() =>
      localStorage.setItem(
        "glance.planner",
        JSON.stringify({
          ...JSON.parse(localStorage.getItem("glance.planner") ?? "{}"),
          year: 2027,
          plans: [],
          color: "Blue",
          sound: false,
          dark: true,
        }),
      ),
    );
    await page.getByLabel("Rose", { exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("another tab");
    expect(await positions()).toEqual(before);
    const alert = (await page.locator(".warning").boundingBox())!;
    const palette = (await page.locator(".palette").boundingBox())!;
    expect(alert.y).toBeGreaterThanOrEqual(palette.y + palette.height);
    const first = (await page.locator(".mini,.calendar").first().boundingBox())!;
    expect(alert.y + alert.height).toBeLessThanOrEqual(first.y);
    await page.evaluate(() => localStorage.clear());
  }
});
test("the saving warning leaves Cancel and the weekday labels in reach", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 400 });
  await page.evaluate(() => localStorage.setItem("glance.planner", "bad data"));
  await page.reload();
  await date(page, 31).click();
  await page.getByLabel(/Change end date/).click();
  for (const size of [14, 18]) {
    await page.addStyleTag({ content: `.warning { font-size: ${size}px }` });
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await expect
      .poll(async () => {
        const [warning, picker, days] = await page
          .locator(".warning,.pick-date,.weekdays")
          .evaluateAll((els) => els.map((e) => e.getBoundingClientRect()));
        assert(warning && picker && days);
        return warning.bottom <= picker.top && picker.bottom <= days.top;
      })
      .toBe(true);
  }
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(input(page)).toBeFocused();
});
test("invalid saved data stays intact while editing", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem("glance.planner", "bad data"));
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Saving paused");
  await expect(page.locator("footer")).not.toContainText("Saved in this browser");
  await date(page, 10).click();
  await name(page, "Check");
  await page.locator("footer").scrollIntoViewIfNeeded();
  await expect(page.getByRole("alert")).toBeInViewport();
  expect(await page.evaluate(() => localStorage.getItem("glance.planner"))).toBe("bad data");
});

test("a stale tab warns before overwriting another tab's saved marks", async ({ page, context }) => {
  const other = await context.newPage();
  await other.clock.setFixedTime(new Date("2026-12-29T12:00:00Z"));
  await other.goto("/");
  await expect(other.locator("h2")).toHaveText("2027");
  await clear(other);
  await date(other, 20).click();
  await name(other, "Preserve this");
  await other.close();
  await clear(page);
  await expect(page.getByRole("alert")).toContainText("another tab");
  await expect(page.getByLabel("Undo clear")).toBeVisible();
  await page.reload();
  await expect(page.locator(".mark")).toHaveText("Preserve this");
});
