import { Schema } from "effect";

// Use whole civil days throughout. Local time only enters through today().
const ms = 86400000;
export const day = (year: number, month = 0, date = 1) => Date.UTC(year, month, date) / ms;
export const today = (now: Date) => day(now.getFullYear(), now.getMonth(), now.getDate());
export const parts = (date: number) => new Date(date * ms);
export const weekday = (date: number) => (((date + 4) % 7) + 7) % 7;
export const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
export const days = "Sun Mon Tue Wed Thu Fri Sat".split(" ");
export const shortDate = (date: number) =>
  `${months[parts(date).getUTCMonth()]} ${parts(date).getUTCDate()}`;
export const dateLabel = (date: number) => `${days[weekday(date)]}, ${shortDate(date)}`;
export function rangeLabel(start: number, end: number) {
  if (start === end) return dateLabel(start);
  const across = parts(start).getUTCFullYear() !== parts(end).getUTCFullYear();
  const label = (n: number) => (across ? `${shortDate(n)}, ${parts(n).getUTCFullYear()}` : shortDate(n));
  return `${label(start)} – ${label(end)} · ${end - start + 1} days`;
}

export const colors = {
  Blue: { dot: "#3978fa", fill: "#c5dcff", ink: "#0c439e", dark: "#214880", light: "#d8e9ff" },
  Mint: { dot: "#16b88d", fill: "#afeed8", ink: "#005c46", dark: "#105747", light: "#bffbe6" },
  Yellow: { dot: "#ffbf27", fill: "#ffe799", ink: "#795000", dark: "#674e12", light: "#fff1bd" },
  Orange: { dot: "#fc8441", fill: "#ffd1b2", ink: "#973909", dark: "#743a20", light: "#ffe1c9" },
  Rose: { dot: "#f55a80", fill: "#ffc9d9", ink: "#9b1d49", dark: "#772e4b", light: "#ffdfeb" },
  Violet: { dot: "#9364f6", fill: "#ddcfff", ink: "#5826aa", dark: "#4e377e", light: "#ecdeff" },
};
export const palette = Object.keys(colors) as (keyof typeof colors)[];
export const Color = Schema.Literals(palette);
export type Color = typeof Color.Type;
export function paint(color: Color, dark: boolean) {
  const c = colors[color];
  return { dot: c.dot, fill: dark ? c.dark : c.fill, ink: dark ? c.light : c.ink };
}
export const Plan = Schema.Struct({
  id: Schema.Int,
  start: Schema.Int,
  end: Schema.Int,
  name: Schema.String,
  color: Color,
  example: Schema.Boolean,
});
export type Plan = typeof Plan.Type;
export const Plans = Schema.Array(Plan);
export type Plans = typeof Plans.Type;
export const samePlans = Schema.toEquivalence(Plans);
export const firstYear = 1900;
export const lastYear = 2199;
export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export function sample(year: number): Plans {
  const items: [number, number, number, string, Color][] = [
    [1, 4, 8, "Ski trip", "Blue"],
    [1, 23, 24, "Leipzig", "Mint"],
    [2, 12, 15, "Lisbon", "Orange"],
    [3, 5, 5, "Dad’s birthday", "Rose"],
    [3, 20, 28, "Japan", "Violet"],
    [4, 9, 12, "Hiking", "Mint"],
    [4, 24, 25, "Race", "Yellow"],
    [5, 6, 9, "Copenhagen", "Blue"],
    [5, 21, 23, "Wedding", "Rose"],
    [6, 14, 18, "Design week", "Yellow"],
    [7, 3, 16, "Italian summer", "Orange"],
    [7, 10, 12, "Florence", "Rose"],
    [8, 20, 23, "Festival", "Violet"],
    [9, 3, 5, "Camping", "Mint"],
    [9, 25, 26, "Run", "Yellow"],
    [10, 11, 17, "Portugal", "Blue"],
    [11, 5, 7, "Prague", "Violet"],
    [12, 22, 30, "Home for Christmas", "Mint"],
  ];
  return items.map(([m, a, b, name, color], i) => ({
    id: i + 1,
    start: day(year, m - 1, a),
    end: day(year, m - 1, b),
    name,
    color,
    example: true,
  }));
}

export const put = (plans: Plans, plan: Plan): Plans =>
  plans.some((p) => p.id === plan.id)
    ? plans.map((p) => (p.id === plan.id ? plan : p))
    : [...plans, plan];

export const nextId = (plans: Plans) => plans.reduce((id, p) => Math.max(p.id + 1, id), 1);
export const ClearTarget = Schema.Union([Color, Schema.Literals(["examples", "all"])]);
export type ClearTarget = typeof ClearTarget.Type;

export const matchesClear = (p: Plan, target: ClearTarget) =>
  target === "all" || (target === "examples" ? p.example : p.color === target);

export function inYear(year: number) {
  const first = day(year),
    next = day(year + 1);
  return (p: Plan) => p.start < next && p.end >= first;
}

export function clearYear(plans: Plans, year: number, target: ClearTarget) {
  const visible = inYear(year);
  const first = day(year),
    next = day(year + 1);
  const kept: Plan[] = [];
  let count = 0,
    id = nextId(plans);
  for (const plan of plans) {
    if (!visible(plan) || !matchesClear(plan, target)) {
      kept.push(plan);
      continue;
    }
    count++;
    // Keep dates outside this year. Only a plan spanning the entire year splits.
    if (plan.start < first) kept.push({ ...plan, end: first - 1 });
    if (plan.end >= next) kept.push({ ...plan, start: next, id: plan.start < first ? id++ : plan.id });
  }
  return { kept, count };
}

export const Mode = Schema.Literals(["move", "start", "end", "copy"]);
export type Mode = typeof Mode.Type;
export function adjust(p: Plan, mode: Mode, delta: number): Plan {
  const lo = day(firstYear),
    hi = day(lastYear + 1) - 1;
  const shift = clamp(delta, lo - p.start, hi - p.end);
  const start =
    mode === "start" ? clamp(p.start + delta, lo, p.end) : mode === "end" ? p.start : p.start + shift;
  const end =
    mode === "end" ? clamp(p.end + delta, p.start, hi) : mode === "start" ? p.end : p.end + shift;
  return start === p.start && end === p.end && mode !== "copy"
    ? p
    : { ...p, start, end, example: false };
}

// Each row clips longer plans without splitting the underlying record.
// Labels may borrow unused room in their lane; the fill never leaves its dates.
export type Strip = {
  plan: Plan;
  start: number;
  end: number;
  lane: number;
  space: number;
  alignEnd: boolean;
};
export function layout(plans: Plans, start: number, end: number) {
  const strips: Strip[] = [];
  const tails: Strip[] = [];
  const visible = plans
    .filter((p) => p.end >= start && p.start <= end)
    .sort((a, b) => a.start - b.start || b.end - a.end || a.id - b.id);
  for (const plan of visible) {
    let lane = 0;
    let tail = tails[lane];
    while (tail && tail.end >= plan.start) tail = tails[++lane];
    const from = Math.max(start, plan.start);
    if (tail) tail.space = from - tail.start;
    const strip = {
      plan,
      start: from,
      end: Math.min(plan.end, end),
      lane,
      space: end - from + 1,
      alignEnd: false,
    };
    tails[lane] = strip;
    strips.push(strip);
  }
  // Let a short mark near the right edge use the empty cells to its left.
  // Split a shared gap so neighbouring labels never run into each other.
  const previous: Strip[] = [];
  for (const strip of strips) {
    const prev = previous[strip.lane];
    const gap = strip.start - (prev ? prev.end + 1 : start);
    const spare = prev && !prev.alignEnd ? Math.floor(gap / 2) : gap;
    const reverse = strip.end - strip.start + 1 + spare;
    if (strip.space < 4 && reverse > strip.space) {
      if (prev && !prev.alignEnd) prev.space -= spare;
      strip.alignEnd = true;
      strip.space = reverse;
    }
    previous[strip.lane] = strip;
  }
  return { strips, lanes: Math.max(tails.length, 1) };
}

export function monthRows(year: number) {
  return months.map((label, month) => ({
    label,
    start: day(year, month),
    end: day(year, month + 1) - 1,
    offset: 0,
  }));
}
export function weeks(year: number, month: number) {
  const row = monthRows(year)[month];
  if (!row) throw new RangeError("Invalid month");
  const { start, end } = row;
  const monday = start - ((weekday(start) + 6) % 7);
  const rows = [];
  for (let i = monday; i <= end; i += 7) {
    rows.push({
      label: "",
      start: Math.max(i, start),
      end: Math.min(i + 6, end),
      offset: Math.max(start - i, 0),
    });
  }
  return rows;
}

// A weekend belongs to the year of its Saturday. Either day can book it.
export function openWeekends(year: number, now: number, plans: Plans) {
  const open = new Set<number>();
  const first = day(year);
  for (let sat = first + (6 - weekday(first)); sat < day(year + 1); sat += 7) {
    if (sat + 1 < now || plans.some((p) => p.start <= sat + 1 && p.end >= sat)) continue;
    open.add(sat);
    open.add(sat + 1);
  }
  return open;
}
