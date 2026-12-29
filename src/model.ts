import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import type { Html } from "effect/ui/html";
import {
  adjust,
  clamp,
  ClearTarget,
  clearYear,
  Color,
  day,
  firstYear,
  lastYear,
  Mode,
  nextId,
  parts,
  rangeLabel,
  Plan,
  Plans,
  put,
  samePlans,
  sample,
} from "./calendar";

export const Book = Schema.Struct({
  year: Schema.Int,
  plans: Plans,
  dark: Schema.Boolean,
  color: Color,
  sound: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
});
export type Book = typeof Book.Type;
export const validBook = Book.check(
  Schema.makeFilter(
    (b) =>
      (b.year >= firstYear &&
        b.year <= lastYear &&
        new Set(b.plans.map((p) => p.id)).size === b.plans.length &&
        b.plans.every(
          (p) =>
            p.id > 0 &&
            p.id < Number.MAX_SAFE_INTEGER &&
            p.start <= p.end &&
            p.start >= day(firstYear) &&
            p.end < day(lastYear + 1) &&
            p.name.length <= 160,
        )) ||
      "Invalid year planner",
  ),
);

export function initialBook(now: number): Book {
  const date = parts(now);
  const year = date.getUTCFullYear() + Number(date.getUTCMonth() === 11);
  return { year, plans: sample(year), dark: false, color: "Blue", sound: false };
}
export const Snapshot = Schema.Struct({
  year: Schema.Int,
  month: Schema.optionalKey(Schema.Int),
  destination: Schema.optionalKey(Schema.Int),
  plans: Plans,
  clear: Schema.NullOr(ClearTarget),
});
const baseProps = {
  book: Book,
  now: Schema.Int,
  small: Schema.Boolean,
  warning: Schema.String,
};
export const Props = Schema.Struct({
  ...baseProps,
  recovery: Schema.optionalKey(Snapshot),
});
const Endpoint = Schema.Literals(["start", "end"]);
export const State = Schema.Struct({
  ...baseProps,
  cursor: Schema.Int,
  month: Schema.Int,
  highlight: Schema.Boolean,
  exportFailed: Schema.Boolean,
  announcement: Schema.String,
  clearPreview: Schema.NullOr(ClearTarget),
  past: Schema.Array(Snapshot),
  future: Schema.Array(Snapshot),
  editor: Schema.NullOr(
    Schema.Struct({
      plan: Plan,
      anchor: Schema.Int,
      origin: Schema.Int,
      keepBlank: Schema.Boolean,
      picking: Schema.optionalKey(Endpoint),
    }),
  ),
  drag: Schema.NullOr(Schema.Struct({ plan: Plan, creating: Schema.Boolean, anchor: Schema.Int })),
  notice: Schema.NullOr(
    Schema.Struct({ text: Schema.String, undo: Schema.Boolean, focused: Schema.Boolean }),
  ),
});
export type State = typeof State.Type;
export const Msg = UiSchema.TaggedEnum({
  Color: { color: Color },
  Theme: {},
  ToggleSound: {},
  Year: { year: Schema.Int },
  Today: {},
  Month: { month: Schema.Int },
  Screen: { small: Schema.Boolean },
  FocusDay: { date: Schema.Int },
  Clock: { now: Schema.Int },
  Warning: { warning: Schema.String },
  Weekends: {},
  PreviewClear: { target: Schema.NullOr(ClearTarget) },
  Clear: { target: ClearTarget },
  Undo: {},
  Redo: {},
  Open: { anchor: Schema.Int, id: Schema.Int },
  Pick: { edge: Endpoint },
  StopPicking: {},
  Name: { name: Schema.String },
  Blur: { id: Schema.Int, anchor: Schema.Int },
  Finish: { id: Schema.Int },
  Cancel: {},
  Remove: { id: Schema.Int },
  Preview: { id: Schema.Int, anchor: Schema.Int, date: Schema.Int, mode: Mode },
  Nudge: { id: Schema.Int, mode: Mode, delta: Schema.Int, anchor: Schema.optionalKey(Schema.Int) },
  Drop: {},
  Export: {},
  ExportResult: { ok: Schema.Boolean },
  FocusNotice: { focused: Schema.Boolean },
  Dismiss: {},
});
export type Msg = typeof Msg.Type;
export type H = Html.H<Msg>;

export function init({ recovery, ...props }: typeof Props.Type): State {
  return {
    ...props,
    cursor: props.now,
    month: props.book.year === parts(props.now).getUTCFullYear() ? parts(props.now).getUTCMonth() : 0,
    past: recovery ? [recovery] : [],
    future: [],
    editor: null,
    drag: null,
    notice: null,
    highlight: false,
    exportFailed: false,
    announcement: "",
    clearPreview: null,
  };
}
export function tabDate(s: State) {
  const first = day(s.book.year, s.small ? s.month : 0);
  const next = day(s.book.year, s.small ? s.month + 1 : 12);
  return [s.cursor, s.now].find((date) => date >= first && date < next) ?? first;
}

// Only the sheet sees a tentative day. Don't count, export or save it.
export function draft({ editor }: State) {
  return editor && !editor.keepBlank && !editor.plan.name.trim() ? editor.plan : null;
}

// Persist the live edit, but only record one undo step for a whole typing session.
export function live(s: State): Book {
  if (!s.editor || draft(s)) return s.book;
  return { ...s.book, plans: put(s.book.plans, s.editor.plan) };
}
function mark(book: Book, a: number, b: number): Plan {
  return {
    id: nextId(book.plans),
    start: Math.min(a, b),
    end: Math.max(a, b),
    color: book.color,
    name: "",
    example: false,
  };
}
function record(s: State, plans: Plans, clear: ClearTarget | null = null, destination?: number): State {
  const base = { ...s, editor: null, drag: null, notice: null };
  if (samePlans(s.book.plans, plans)) return base;
  // Each edit changes a single plan, except for a batch clear, which
  // already has its own status and undo action.
  const removed = plans.length < s.book.plans.length;
  const changed = clear
    ? undefined
    : removed
      ? s.book.plans.find((p, i) => plans[i]?.id !== p.id)
      : plans.find((p, i) => p !== s.book.plans[i]);
  // When moving an endpoint, the date we just chose may not exist on
  // the old plan. Undo should reveal the original, Redo the new date.
  const original = changed && s.book.plans.find((p) => p.id === changed.id);
  const anchor = s.editor?.anchor ?? s.drag?.anchor;
  const from = original && anchor !== undefined ? clamp(anchor, original.start, original.end) : anchor;
  const to =
    destination ??
    (changed && anchor !== undefined ? clamp(anchor, changed.start, changed.end) : undefined);
  const previous = {
    year: from === undefined ? s.book.year : parts(from).getUTCFullYear(),
    month: from === undefined ? s.month : parts(from).getUTCMonth(),
    plans: s.book.plans,
    clear,
    ...(to === undefined || to === from ? {} : { destination: to }),
  };
  const announcement = changed
    ? `${removed ? "Removed" : "Set"} ${changed.name || changed.color + " mark"}, ${rangeLabel(changed.start, changed.end)}.`
    : "";
  return {
    ...base,
    announcement,
    book: { ...s.book, plans },
    past: [...s.past.slice(-79), previous],
    future: [],
  };
}
// A live edit can reach storage before it reaches the undo stack.
export function recoveryFor(s: State, book: Book) {
  const last = s.past.at(-1);
  return last?.clear && samePlans(s.book.plans, book.plans) ? last : null;
}
export const finish = (s: State) => (s.editor ? record(s, live(s).plans) : s);
function revise(s: State, patch: Partial<Plan>): State {
  if (!s.editor) return s;
  const plan = { ...s.editor.plan, ...patch, example: false };
  const keepBlank = s.editor.keepBlank || plan.color !== s.editor.plan.color;
  return { ...s, editor: { ...s.editor, plan, keepBlank } };
}
function changeYear(state: State, year: number) {
  const s = state.editor?.picking ? state : finish(state);
  if (year === s.book.year) return s;
  return {
    ...s,
    book: { ...s.book, year: clamp(year, firstYear, lastYear) },
    drag: null,
    notice: null,
  };
}
export function step(s: State, m: Msg): State {
  const { book, editor, drag } = s;
  const { plans } = book;
  switch (m._tag) {
    case "Clock":
      return { ...s, now: m.now };
    case "FocusDay":
      return s.cursor === m.date ? s : { ...s, cursor: m.date };
    case "Screen": {
      // Carry the current month's tab stop into the year. Otherwise switching
      // back can resurrect a cursor from another month or default to January.
      const cursor = editor && !editor.picking ? editor.anchor : tabDate(s);
      return {
        ...s,
        cursor,
        small: m.small,
        drag: null,
        month: editor?.picking ? s.month : parts(cursor).getUTCMonth(),
      };
    }
    case "Warning":
      return { ...s, warning: m.warning };
    case "Color":
      if (editor?.plan.color === m.color) return s;
      return editor ? revise(s, { color: m.color }) : { ...s, book: { ...book, color: m.color } };
    case "Today":
      return {
        ...changeYear(s, parts(s.now).getUTCFullYear()),
        month: parts(s.now).getUTCMonth(),
        cursor: s.now,
      };
    case "Year":
      return changeYear(s, m.year);
    case "Month":
      return { ...(editor?.picking ? s : finish(s)), month: m.month, drag: null };
    case "Theme":
      return { ...s, book: { ...book, dark: !book.dark } };
    case "ToggleSound":
      return { ...s, book: { ...book, sound: !book.sound } };
    case "Weekends":
      return { ...s, highlight: !s.highlight };
    case "Pick": {
      if (!editor) return s;
      const cursor = editor.plan[m.edge];
      return {
        ...s,
        cursor,
        book: { ...book, year: parts(cursor).getUTCFullYear() },
        month: parts(cursor).getUTCMonth(),
        editor: { ...editor, picking: m.edge },
      };
    }
    case "StopPicking": {
      if (!editor?.picking) return s;
      const { anchor, origin, plan, keepBlank } = editor;
      return {
        ...s,
        book: { ...book, year: parts(anchor).getUTCFullYear() },
        month: parts(anchor).getUTCMonth(),
        editor: { anchor, origin, plan, keepBlank },
      };
    }
    case "Open": {
      if (editor?.picking) {
        const fixed = editor.picking === "start" ? editor.plan.end : editor.plan.start;
        const start = Math.min(fixed, m.anchor);
        const end = Math.max(fixed, m.anchor);
        const changed = start !== editor.plan.start || end !== editor.plan.end;
        const plan = changed ? { ...editor.plan, start, end, example: false } : editor.plan;
        return {
          ...s,
          editor: {
            anchor: m.anchor,
            origin: editor.origin,
            plan,
            keepBlank: editor.keepBlank || changed,
          },
        };
      }
      const base = finish(s);
      const plan =
        m.id === 0 ? mark(base.book, m.anchor, m.anchor) : base.book.plans.find((p) => p.id === m.id);
      return plan
        ? {
            ...base,
            editor: { plan, anchor: m.anchor, origin: m.anchor, keepBlank: m.id !== 0 },
            announcement: "",
            drag: null,
            notice: null,
          }
        : base;
    }
    case "Preview": {
      const base = finish(s);
      const original = base.book.plans.find((p) => p.id === m.id);
      if (m.id && !original) return base;
      let plan = original
        ? adjust(original, m.mode, m.date - m.anchor)
        : mark(base.book, m.anchor, m.date);
      if (m.mode === "copy") plan = { ...plan, id: nextId(base.book.plans) };
      return { ...base, drag: { plan, creating: !original, anchor: m.anchor }, notice: null };
    }
    case "Drop": {
      if (!drag) return s;
      if (!drag.creating) return record(s, put(plans, drag.plan));
      const { plan, anchor } = drag;
      return {
        ...s,
        editor: { plan, anchor, origin: anchor, keepBlank: plan.start !== plan.end },
        drag: null,
      };
    }
    case "Nudge": {
      const plan = plans.find((p) => p.id === m.id);
      if (!plan) return s;
      const moved = adjust(plan, m.mode, m.delta);
      const cursor = clamp(m.anchor ?? plan.start, moved.start, moved.end);
      const next = record(
        { ...s, month: parts(m.anchor ?? plan.start).getUTCMonth() },
        put(plans, moved),
        null,
        cursor,
      );
      return {
        ...next,
        cursor,
        month: parts(cursor).getUTCMonth(),
        book: { ...next.book, year: parts(cursor).getUTCFullYear() },
      };
    }
    case "Name":
      return revise(s, { name: m.name });
    case "Cancel": {
      const base = { ...s, editor: null, drag: null };
      if (!editor || editor.anchor === editor.origin) return base;
      // A discarded endpoint can be in a different month or year from
      // the button that opened the editor.
      const date = parts(editor.origin);
      return {
        ...base,
        cursor: editor.origin,
        month: date.getUTCMonth(),
        book: { ...book, year: date.getUTCFullYear() },
      };
    }
    case "Blur":
      return editor?.plan.id === m.id && editor.anchor === m.anchor && !editor.picking ? finish(s) : s;
    case "Finish":
      return editor?.plan.id === m.id ? record(s, put(plans, editor.plan)) : s;
    case "Remove":
      return record(
        s,
        plans.filter((p) => p.id !== m.id),
      );
    case "PreviewClear":
      return s.clearPreview === m.target ? s : { ...s, clearPreview: m.target };
    case "Clear": {
      const base = finish(s);
      const { kept, count } = clearYear(base.book.plans, book.year, m.target);
      if (!count) return base;
      return {
        ...record(base, kept, m.target),
        clearPreview: null,
        notice: { text: `Cleared ${count} plan${count === 1 ? "" : "s"}`, undo: true, focused: false },
      };
    }
    case "Undo":
    case "Redo": {
      const base = finish(s);
      const undo = m._tag === "Undo";
      const next = (undo ? base.past : base.future).at(-1);
      if (!next) return base;
      // Follow the edit back to its year, keeping current display and sound preferences.
      // Only a move across a boundary has two different views. Browsing
      // elsewhere before Undo must not change the destination of Redo.
      const inverse = {
        ...next,
        plans: base.book.plans,
        ...(next.destination === undefined
          ? {}
          : {
              year: parts(next.destination).getUTCFullYear(),
              month: parts(next.destination).getUTCMonth(),
              destination: day(next.year, next.month ?? 0),
            }),
      };
      return {
        ...base,
        book: { ...base.book, year: next.year, plans: next.plans },
        month: next.month ?? base.month,
        future: undo ? [...base.future, inverse] : base.future.slice(0, -1),
        past: undo ? base.past.slice(0, -1) : [...base.past, inverse],
        announcement: `${undo ? "Undid" : "Redid"} ${next.clear ? "clear" : "edit"} in ${next.year}.`,
        drag: null,
        notice: null,
      };
    }
    case "ExportResult":
      // Errors stay by Export until retry, even if the footer is busy with Undo.
      if (!m.ok) return { ...s, exportFailed: true };
      if (s.notice?.undo || editor || drag) return s;
      return { ...s, notice: { text: "PNG downloaded", undo: false, focused: false } };
    case "FocusNotice":
      return s.notice?.undo ? { ...s, notice: { ...s.notice, focused: m.focused } } : s;
    case "Dismiss":
      return s.notice?.focused ? s : { ...s, notice: null };
    case "Export":
      return { ...finish(s), exportFailed: false, notice: s.notice?.undo ? s.notice : null };
  }
}
