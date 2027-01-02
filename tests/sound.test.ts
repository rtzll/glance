import { expect, test } from "bun:test";
import assert from "node:assert/strict";
import { readBook } from "../src/browser";
import { day, palette, type Plans } from "../src/calendar";
import { init, initialBook, Msg, step } from "../src/model";
import { markerNote, samples } from "../src/sound";

const now = day(2027);
const plain = { weekend: false, weekAccent: false };
function player(plans: Plans = []) {
  const book = { ...initialBook(now), sound: true, plans };
  let state = init({ now, book, small: false, warning: "" });
  return (msg: Msg) => {
    const before = state;
    state = step(before, msg);
    return markerNote(before, msg, state);
  };
}

test("existing saves open quietly and keep their plans", () => {
  const { plans, color, year, dark } = initialBook(now);
  const previous = JSON.stringify({ plans, color, year, dark });
  expect(readBook(now, () => previous)).toEqual({
    book: { plans, color, year, dark, sound: false },
    warning: "",
  });
});

test("enabling sound during a drag stays quiet until another action", () => {
  const state = init({ now, book: initialBook(now), small: false, warning: "" });
  const preview = step(state, Msg.Preview({ id: 0, anchor: now + 4, date: now, mode: "move" }));
  const enabled = step(preview, Msg.ToggleSound());
  expect(markerNote(preview, Msg.ToggleSound(), enabled)).toBeUndefined();
  expect(markerNote(enabled, Msg.Drop(), step(enabled, Msg.Drop()))).toEqual({
    color: "Blue",
    kind: "range",
    harmony: "Blue",
  });
});

test("drag ticks follow changes to the marked dates in either direction", () => {
  let state = init({ now, book: { ...initialBook(now), plans: [] }, small: false, warning: "" });
  const send = (msg: Msg) => {
    const before = state;
    state = step(before, msg);
    return markerNote(before, msg, state);
  };
  expect(send(Msg.Color({ color: "Mint" }))).toBeUndefined();
  expect(send(Msg.ToggleSound())).toEqual({ color: "Mint", kind: "tap" });
  expect(send(Msg.Color({ color: "Mint" }))).toBeUndefined();
  expect(send(Msg.Open({ anchor: now, id: 0 }))).toEqual({ color: "Mint", kind: "day" });
  expect(send(Msg.Name({ name: "One day" }))).toBeUndefined();
  expect(send(Msg.Color({ color: "Rose" }))).toEqual({ color: "Rose", kind: "tap" });
  const id = state.editor!.plan.id;
  expect(send(Msg.Finish({ id }))).toBeUndefined();
  expect(send(Msg.Open({ anchor: now, id }))).toBeUndefined();
  expect(send(Msg.Cancel())).toBeUndefined();
  const drag = (id: number, days: number) =>
    send(Msg.Preview({ id, anchor: now, date: now + days, mode: "move" }));
  expect(drag(id, 0)).toBeUndefined();
  expect(send(Msg.Drop())).toBeUndefined();
  expect(drag(id, 1)).toMatchObject({ color: "Rose", kind: "tick", offsetDays: 1, weekend: true });
  expect(send(Msg.Drop())).toEqual({ color: "Rose", kind: "tap", weekend: true });
  expect(send(Msg.Preview({ id, anchor: now + 1, date: now, mode: "end" }))).toBeUndefined();
  expect(send(Msg.Cancel())).toBeUndefined();
  expect(drag(0, 0)).toBeUndefined();
  for (const days of [1, 2, 1, 0, -1, 31, 60]) {
    expect(drag(0, days)).toMatchObject({ color: "Mint", kind: "tick", offsetDays: days });
    expect(drag(0, days)).toBeUndefined();
  }
  expect(send(Msg.Drop())).toEqual({ color: "Mint", kind: "range", harmony: "Rose" });
  expect(send(Msg.Cancel())).toBeUndefined();
  expect(send(Msg.ToggleSound())).toBeUndefined();
  expect(drag(0, 3)).toBeUndefined();
  expect(send(Msg.Drop())).toBeUndefined();
  expect(send(Msg.Open({ anchor: now, id: 0 }))).toBeUndefined();
});

test("resizing tracks the moving edge and stops at the opposite edge", () => {
  const book = { ...initialBook(now), sound: true };
  const plan = book.plans[0];
  assert(plan);
  for (const mode of ["start", "end"] as const) {
    let state = init({ now, book, small: false, warning: "" });
    const anchor = plan[mode];
    const resize = (days: number) => {
      const msg = Msg.Preview({ id: plan.id, anchor, date: anchor + days, mode });
      const before = state;
      state = step(before, msg);
      return markerNote(before, msg, state);
    };
    for (const offsetDays of [1, 2, 1, 0, -1]) {
      expect(resize(offsetDays)).toMatchObject({ color: plan.color, kind: "tick", offsetDays });
    }
    const limit = (mode === "start" ? plan.end : plan.start) - anchor;
    expect(resize(limit * 2)).toMatchObject({ color: plan.color, kind: "tick", offsetDays: limit });
    expect(resize(limit * 3)).toBeUndefined();
  }
});

test("week accents count both endpoints, across months and in reverse", () => {
  const send = player();
  const anchor = day(2027, 0, 25); // Monday
  const drag = (days: number) => send(Msg.Preview({ id: 0, anchor, date: anchor + days, mode: "move" }));
  expect(drag(5)).toMatchObject({ weekend: true, weekAccent: false });
  expect(drag(6)).toMatchObject({ weekend: true, weekAccent: true });
  expect(drag(7)).toMatchObject({ weekend: false, weekAccent: false });
  expect(drag(13)).toMatchObject({ weekend: true, weekAccent: true });
  expect(drag(-6)).toMatchObject({ weekend: false, weekAccent: true });
  expect(drag(-7)).toMatchObject({ weekend: false, weekAccent: false });
  send(Msg.Cancel());
  expect(send(Msg.Open({ anchor: now + 1, id: 0 }))).toEqual({
    kind: "day",
    color: "Blue",
    weekend: true,
  });
});

test("resizing accents a full week; moving a week-long plan only accents a week of travel", () => {
  const [first] = initialBook(now).plans;
  assert(first);
  const plan = { ...first, start: now, end: now + 6 };
  const send = player([plan]);
  const move = (offset: number) =>
    send(Msg.Preview({ id: plan.id, anchor: now, date: now + offset, mode: "move" }));
  expect(move(1)).toMatchObject({ weekAccent: false, weekend: true });
  expect(move(7)).toMatchObject({ weekAccent: true, weekend: false });
  send(Msg.Cancel());
  const resize = (date: number) =>
    send(Msg.Preview({ id: plan.id, anchor: plan.end, date, mode: "end" }));
  expect(resize(now + 12)).toMatchObject({ weekAccent: false });
  expect(resize(now + 13)).toMatchObject({ weekAccent: true });
});

test("overlaps play one companion, excluding self and preferring the longest different color", () => {
  const [first] = initialBook(now).plans;
  assert(first);
  const send = player([
    { ...first, id: 1, color: "Blue", start: now, end: now + 8 },
    { ...first, id: 2, color: "Mint", start: now, end: now + 1 },
    { ...first, id: 3, color: "Rose", start: now + 3, end: now + 6 },
  ]);
  expect(send(Msg.Open({ id: 0, anchor: now }))).toEqual({
    kind: "day",
    color: "Blue",
    harmony: "Mint",
  });
  expect(send(Msg.Color({ color: "Mint" }))).toEqual({ kind: "tap", color: "Mint", harmony: "Blue" });
  send(Msg.Cancel());
  send(Msg.Preview({ id: 0, anchor: now, date: now + 9, mode: "move" }));
  expect(send(Msg.Drop())).toEqual({ kind: "range", color: "Blue", harmony: "Rose" });
  send(Msg.Cancel());
  send(Msg.Preview({ id: 3, anchor: now + 3, date: now + 8, mode: "move" }));
  expect(send(Msg.Drop())).toEqual({ kind: "tap", color: "Rose", harmony: "Blue" });
  send(Msg.Preview({ id: 3, anchor: now + 8, date: now + 9, mode: "move" }));
  expect(send(Msg.Drop())).toEqual({ kind: "tap", color: "Rose" });
});

test("undo reverses the edited color's tap, including overlap and deletion", () => {
  const send = player();
  expect(send(Msg.Undo())).toBeUndefined();
  send(Msg.Open({ id: 0, anchor: now }));
  send(Msg.Finish({ id: 1 }));
  send(Msg.Color({ color: "Violet" }));
  send(Msg.Open({ id: 0, anchor: now }));
  send(Msg.Finish({ id: 2 }));
  send(Msg.Color({ color: "Mint" }));
  const undo = { kind: "undo", color: "Violet", harmony: "Blue" } as const;
  expect(send(Msg.Undo())).toEqual(undo);
  expect(send(Msg.Redo())).toBeUndefined();
  send(Msg.Remove({ id: 2 }));
  expect(send(Msg.Undo())).toEqual(undo);
  expect(samples(undo, 48000)).toEqual(samples({ ...undo, kind: "tap" }, 48000).reverse());
  send(Msg.ToggleSound());
  expect(send(Msg.Undo())).toBeUndefined();
});

test("felt softens a weekly accent and chords share the volume of a single mark", () => {
  const energy = (data: Float32Array) => data.reduce((sum, value) => sum + value * value, 0);
  for (const color of palette) {
    const tick = { ...plain, kind: "tick", color, offsetDays: 6 } as const;
    const wood = samples(tick, 48000);
    const felt = samples({ ...tick, weekend: true }, 48000);
    const week = samples({ ...tick, weekAccent: true }, 48000);
    const both = samples({ ...tick, weekend: true, weekAccent: true }, 48000);
    expect(energy(felt)).toBeLessThan(energy(wood));
    expect(energy(both)).toBeLessThan(energy(week));
    expect(energy(both)).toBeGreaterThan(energy(felt));
    expect(week.length).toBeGreaterThan(wood.length);
    expect(Math.max(...week.map(Math.abs))).toBeLessThan(0.01);
    const single = samples({ color, kind: "day" }, 48000);
    for (const harmony of palette) {
      const chord = samples({ color, harmony, kind: "day" }, 48000);
      expect(energy(chord)).toBeLessThan(energy(single));
      expect(Math.max(...chord.map(Math.abs))).toBeLessThan(0.032);
    }
  }
});

test("each color rises from earlier to later dates without getting shrill on long drags", () => {
  for (const color of palette) {
    const periods = [-365, -7, -2, -1, 0, 1, 2, 7, 365].map((offsetDays) => {
      const wave = samples({ ...plain, kind: "tick", color, offsetDays }, 48000);
      expect(Math.max(...wave.map(Math.abs))).toBeLessThan(0.01);
      return wave.findIndex((value, i) => value >= 0 && (wave[i - 1] ?? 0) < 0);
    });
    const first = periods[0];
    assert(first !== undefined);
    let previous = first;
    for (const period of periods.slice(1)) {
      expect(period).toBeLessThan(previous);
      previous = period;
    }
    expect(first / previous).toBeLessThan(2);
  }
});

test("all six colors stay below −30 dBFS and fade to silence in under 180 ms", () => {
  for (const rate of [44100, 48000]) {
    for (const kind of ["tick", "tap", "day", "range"] as const) {
      let previousPitch = 0;
      for (const color of palette) {
        const data = samples(
          kind === "tick" ? { ...plain, kind, color, offsetDays: 0 } : { kind, color },
          rate,
        );
        const peak = Math.max(...data.map(Math.abs));
        expect(peak).toBeGreaterThan(kind === "tick" ? 0.005 : 0.01);
        expect(20 * Math.log10(peak)).toBeLessThan(kind === "tick" ? -40 : -30);
        expect(data.length / rate).toBeLessThan(0.18);
        const first = data[0],
          last = data.at(-1);
        assert(first !== undefined && last !== undefined);
        expect(Math.abs(first) + Math.abs(last)).toBe(0);
        const cycles = data.filter((x, i) => {
          const previous = data[i - 1];
          return x > 0 && previous !== undefined && previous <= 0;
        }).length;
        const pitch = (cycles * rate) / data.length;
        expect(pitch).toBeGreaterThan(previousPitch);
        previousPitch = pitch;
      }
    }
  }
});
