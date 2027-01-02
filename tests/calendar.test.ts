import { expect, test } from "bun:test";
import assert from "node:assert/strict";
import { adjust, day, layout, monthRows, openWeekends, parts, type Plan, weeks } from "../src/calendar";
import { readBook, readRecovery } from "../src/browser";
import { draft, finish, init, initialBook, live, Msg, recoveryFor, step } from "../src/model";

const now = day(2026, 11, 29);
const defaults = initialBook(now);
const state = init({ book: defaults, now, small: false, warning: "" });
const plan: Plan = {
  id: 1,
  start: day(2027, 0, 31),
  end: day(2027, 1, 3),
  color: "Mint",
  name: "Train",
  example: false,
};

test("phone and desktop cover each day exactly once, including leap day", () => {
  for (const year of [1900, 2000, 2027, 2028, 2100]) {
    let cursor = day(year);
    for (const [month, row] of monthRows(year).entries()) {
      expect(row.start).toBe(cursor);
      for (const week of weeks(year, month)) {
        expect(week.start).toBe(cursor);
        expect(week.end - week.start + week.offset).toBeLessThan(7);
        cursor = week.end + 1;
      }
      expect(row.end).toBe(cursor - 1);
    }
    expect(cursor).toBe(day(year + 1));
  }
  expect(parts(day(2028, 1, 29)).getUTCMonth()).toBe(1);
});
test("weekends are counted once, including a Sunday in the following year", () => {
  const sat = day(2022, 11, 31);
  expect(openWeekends(2022, day(2021), []).size / 2).toBe(53);
  expect(openWeekends(2022, sat, []).size / 2).toBe(1);
  expect(openWeekends(2022, sat, [{ ...plan, start: sat + 1, end: sat + 1 }]).size).toBe(0);
  expect(openWeekends(2022, sat + 2, []).size).toBe(0);
  expect(openWeekends(2027, now, []).size / 2).toBe(52);
  expect(openWeekends(2027, now, [plan, plan]).size / 2).toBe(51);
});
test("overlap creates a lane only where needed; a second segment is still the same plan", () => {
  const weekend = { ...plan, id: 2, start: plan.end, end: plan.end + 1 };
  const jan = layout([plan, weekend], day(2027), day(2027, 1) - 1);
  const feb = layout([plan, weekend], day(2027, 1), day(2027, 2) - 1);
  expect(jan.lanes).toBe(1);
  assert(jan.strips[0] && feb.strips[0]);
  expect(jan.strips[0].alignEnd).toBe(true);
  expect(feb.lanes).toBe(2);
  expect(feb.strips[0].plan).toBe(jan.strips[0].plan);
  expect(adjust(plan, "move", 5).end).toBe(plan.end + 5);
  expect(adjust(plan, "end", -10).end).toBe(plan.start);
  expect(adjust(plan, "start", 10).start).toBe(plan.end);
});
test("backward selection, typing and recoloring produce one undo entry", () => {
  const preview = step(state, Msg.Preview({ id: 0, anchor: plan.end, date: plan.start, mode: "move" }));
  expect(live(preview)).toBe(defaults);
  expect(step(preview, Msg.Cancel()).book).toBe(defaults);
  const edit = step(preview, Msg.Drop());
  const named = step(step(edit, Msg.Name({ name: "T" })), Msg.Name({ name: "Train" }));
  const colored = step(named, Msg.Color({ color: "Mint" }));
  expect(live(colored).plans.at(-1)).toEqual({ ...plan, id: 19 });
  const saved = finish(colored);
  expect(saved.past).toHaveLength(1);
  const undone = step(saved, Msg.Undo());
  expect(undone.book.plans).toEqual(defaults.plans);
  expect(step(undone, Msg.Redo()).book.plans).toEqual(saved.book.plans);
});
test("untouched days stay out of storage, history and export, including on a second click", () => {
  const first = step(state, Msg.Open({ anchor: plan.start, id: 0 }));
  const id = first.editor!.plan.id;
  expect(draft(first)?.start).toBe(plan.start);
  expect(live(first)).toBe(defaults);
  const second = step(first, Msg.Open({ anchor: plan.end, id: 0 }));
  expect(draft(second)?.start).toBe(plan.end);
  expect(second.past).toHaveLength(0);
  expect(step(second, Msg.Blur({ id, anchor: plan.start }))).toBe(second);
  expect(step(second, Msg.Export()).book).toBe(defaults);
  expect(step(second, Msg.Year({ year: 2028 })).book.plans).toEqual(defaults.plans);
  const named = step(second, Msg.Name({ name: "Away" }));
  expect(live(named).plans.at(-1)?.name).toBe("Away");
  expect(finish(step(named, Msg.Name({ name: " " }))).book).toBe(defaults);
  const saved = finish(named);
  const undone = step(saved, Msg.Undo());
  const skipped = finish(step(undone, Msg.Open({ anchor: plan.start, id: 0 })));
  expect(step(skipped, Msg.Redo()).book.plans).toEqual(saved.book.plans);
});
test("Enter, changing color and dragging a range each keep a blank mark", () => {
  const click = step(state, Msg.Open({ anchor: plan.start, id: 0 }));
  const id = click.editor!.plan.id;
  const accepted = step(click, Msg.Finish({ id }));
  const reopened = step(accepted, Msg.Open({ anchor: plan.start, id }));
  expect(finish(reopened).book.plans).toHaveLength(19);
  expect(finish(reopened).past).toHaveLength(1);
  expect(finish(step(click, Msg.Color({ color: defaults.color }))).book).toBe(defaults);
  const colored = step(click, Msg.Color({ color: "Mint" }));
  expect(live(colored).plans.at(-1)).toMatchObject({ name: "", color: "Mint" });
  expect(step(colored, Msg.Cancel()).book).toBe(defaults);
  const drag = (date: number) =>
    step(step(state, Msg.Preview({ id: 0, mode: "move", anchor: plan.start, date })), Msg.Drop());
  expect(finish(drag(plan.start)).book).toBe(defaults);
  const range = drag(plan.end);
  expect(live(range).plans.at(-1)).toMatchObject({ start: plan.start, end: plan.end, name: "" });
  expect(step(finish(range), Msg.Undo()).book.plans).toEqual(defaults.plans);
});
test("clear examples keeps user edits and color-only marks", () => {
  const edited = step(
    step(state, Msg.Open({ anchor: day(2027, 0, 5), id: 1 })),
    Msg.Name({ name: "Mine" }),
  );
  const blank = step(edited, Msg.Open({ anchor: day(2027, 0, 3), id: 0 }));
  const cleared = step(
    step(blank, Msg.Finish({ id: blank.editor!.plan.id })),
    Msg.Clear({ target: "examples" }),
  );
  expect(cleared.book.plans.map((p) => p.name)).toEqual(["Mine", ""]);
  expect(step(cleared, Msg.Undo()).book.plans.length).toBe(19);
});
test("a batch clear affects only matching dates in this year and undoes in one step", () => {
  const first = day(2027),
    next = day(2028);
  const plans = [
    plan,
    { ...plan, id: 2, start: first - 2, end: first },
    { ...plan, id: 3, start: next - 1, end: next + 1 },
    { ...plan, id: 4, start: first - 4, end: next + 4 },
    { ...plan, id: 5, color: "Blue" },
    { ...plan, id: 6, start: next, end: next + 6 },
  ] as const;
  const before = { ...state, book: { ...defaults, plans } };
  const cleared = step(before, Msg.Clear({ target: "Mint" }));
  expect(cleared.notice?.text).toBe("Cleared 4 plans");
  expect(cleared.book.plans).toEqual([
    { ...plans[1], end: first - 1 },
    { ...plans[2], start: next },
    { ...plans[3], end: first - 1 },
    { ...plans[3], start: next, id: 7 },
    plans[4],
    plans[5],
  ]);
  expect(step(cleared, Msg.Clear({ target: "Mint" }))).toBe(cleared);
  const undone = step(cleared, Msg.Undo());
  expect(undone.book.plans).toEqual(plans);
  expect(step(undone, Msg.Redo()).book).toEqual(cleared.book);
  const all = step(before, Msg.Clear({ target: "all" }));
  expect(all.book.plans).toEqual(cleared.book.plans.filter((p) => p.id !== 5));
  expect(step(all, Msg.Undo()).book.plans).toEqual(plans);
  const saved = JSON.stringify(recoveryFor(cleared, cleared.book));
  const nextYear = step(cleared, Msg.Year({ year: 2028 }));
  const recovery = readRecovery(nextYear.book, () => saved);
  expect(recovery?.plans).toEqual(plans);
  expect(readRecovery({ ...nextYear.book, plans: [] }, () => saved)).toBeUndefined();
});
test("undo and redo show the affected month after changing an endpoint across years", () => {
  const opened = step(state, Msg.Open({ anchor: day(2027, 0, 4), id: 1 }));
  const pick = step(opened, Msg.Pick({ edge: "start" }));
  const selected = step(step(pick, Msg.Today()), Msg.Open({ anchor: now, id: 0 }));
  const saved = finish(selected);
  const undo = step(step(saved, Msg.Year({ year: 2031 })), Msg.Undo());
  expect([undo.book.year, undo.month]).toEqual([2027, 0]);
  expect(undo.book.plans).toEqual(defaults.plans);
  const redo = step(undo, Msg.Redo());
  expect([redo.book.year, redo.month]).toEqual([2026, 11]);
  assert(redo.book.plans[0]);
  expect(redo.book.plans[0].start).toBe(now);
});
test("late export replies leave the current action intact", () => {
  const reply = Msg.ExportResult({ ok: true });
  const cleared = step(step(state, Msg.Export()), Msg.Clear({ target: "Blue" }));
  expect(step(cleared, reply)).toBe(cleared);
  const editing = step(cleared, Msg.Open({ anchor: plan.start, id: 0 }));
  expect(step(editing, reply)).toBe(editing);
  expect(step(state, reply).notice?.text).toBe("PNG downloaded");
  for (const active of [cleared, editing]) {
    const failed = step(active, Msg.ExportResult({ ok: false }));
    expect(failed).toEqual({ ...active, exportFailed: true });
    expect(step(failed, Msg.Export()).exportFailed).toBe(false);
  }
});
test("recovery requires a valid snapshot of a clear that matches the saved planner", () => {
  const empty = { ...defaults, plans: [] };
  const valid = { plans: [plan], clear: "all", year: 2027 } as const;
  for (const data of [
    { ...valid, year: 2028 },
    { ...valid, clear: "Blue" },
    { ...valid, plans: [] },
    { ...valid, plans: [plan, plan] },
    { ...valid, plans: [{ ...plan, id: -1 }] },
    { ...valid, plans: [{ ...plan, start: plan.end + 1 }] },
  ])
    expect(readRecovery(empty, () => JSON.stringify(data))).toBeUndefined();
  expect(readRecovery(empty, () => "{")).toBeUndefined();
  expect(
    readRecovery(empty, () => {
      throw new Error("blocked");
    }),
  ).toBeUndefined();
  expect(readRecovery(empty, () => JSON.stringify(valid))).toEqual(valid);
});
test("blocked and invalid storage remain distinguishable from a first visit", () => {
  expect(readBook(now, () => null).book).toEqual(defaults);
  expect(readBook(now, () => JSON.stringify(defaults)).book).toEqual(defaults);
  expect(
    readBook(now, () => {
      throw new Error();
    }).warning,
  ).toContain("unavailable");
  for (const bad of [
    "{",
    "null",
    JSON.stringify({ ...defaults, plans: [plan, plan] }),
    JSON.stringify({ ...defaults, plans: [{ ...plan, start: plan.end + 1 }] }),
  ]) {
    const result = readBook(now, () => bad);
    expect(result.warning).toContain("paused");
    expect(result.book.plans).toHaveLength(0);
  }
});
