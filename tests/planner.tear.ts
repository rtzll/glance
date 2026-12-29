import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import { Schema } from "effect";
import { day, inYear, layout, openWeekends, samePlans, weekday } from "../src/calendar";
import { readBook, readRecovery } from "../src/browser";
import {
  init,
  initialBook,
  live,
  Msg,
  recoveryFor,
  step,
  tabDate,
  validBook,
  type State,
} from "../src/model";
import { markerNote } from "../src/sound";

const start = day(2028, 1, 25);
const open = () => ({
  s: init({ now: start, book: { ...initialBook(start), plans: [] }, small: false, warning: "" }),
});
type Action = Msg | { _tag: "Reload" };
const planner = host<ReturnType<typeof open>, Action, void, State>({
  open,
  observe: (app) => app.s,
  act(app, msg) {
    if (msg._tag !== "Reload") {
      app.s = step(app.s, msg);
      return;
    }
    const { now, small } = app.s;
    const snapshot = live(app.s);
    const { book, warning } = readBook(now, () => JSON.stringify(snapshot));
    const recovery = readRecovery(book, () => JSON.stringify(recoveryFor(app.s, snapshot)));
    app.s = init({ now, small, book, warning, ...(recovery ? { recovery } : {}) });
  },
});
type Last = { before: State; msg: Action } | null;
export default test<Action, { last: Last }, { planner: typeof planner }>({
  id: "marks",
  hosts: { planner },
  maxSteps: 35,
  state: () => ({ last: null }),
  choices({ snapshots: { planner: s } }) {
    const a: Action[] = [Msg.ToggleSound(), { _tag: "Reload" }, Msg.Screen({ small: !s.small })];
    const first = day(s.book.year, 1, 25);
    const dates = [first, first + 1, first + 4, first + 5, first + 8, first + 10];
    if (s.drag) {
      a.push(Msg.Drop(), Msg.Cancel());
      if (s.drag.creating) {
        for (const date of dates) {
          a.push(Msg.Preview({ id: 0, anchor: s.drag.anchor, date, mode: "move" }));
        }
      }
    } else if (s.editor?.picking) {
      a.push(
        Msg.StopPicking(),
        Msg.Month({ month: 2 }),
        Msg.Open({ anchor: first + 9, id: 0 }),
        Msg.Open({ anchor: first, id: 0 }),
      );
    } else if (s.editor) {
      const {
        plan: { id },
        anchor,
      } = s.editor;
      a.push(
        Msg.Name({ name: "Holiday" }),
        Msg.Name({ name: "" }),
        Msg.Pick({ edge: "start" }),
        Msg.Pick({ edge: "end" }),
        Msg.Color({ color: "Rose" }),
        Msg.Finish({ id }),
        Msg.Blur({ id, anchor }),
        Msg.Open({ id: 0, anchor: first + 1 }),
        Msg.Cancel(),
        Msg.Remove({ id }),
      );
    } else {
      a.push(
        Msg.Month({ month: 6 }),
        Msg.Undo(),
        Msg.Redo(),
        Msg.Clock({ now: s.now + 1 }),
        Msg.Year({ year: s.book.year === 2028 ? 2029 : 2028 }),
      );
      const visible = s.book.plans.filter(inYear(s.book.year));
      if (visible.length) {
        a.push(Msg.Clear({ target: "all" }), Msg.Clear({ target: visible[0].color }));
      }
      if (s.past.at(-1)?.clear) a.push({ _tag: "Reload" }, Msg.Undo(), Msg.Theme());
      for (const date of dates) {
        a.push(
          Msg.Open({ id: 0, anchor: date }),
          Msg.Preview({ id: 0, anchor: first + 4, date, mode: "move" }),
        );
      }
      for (const { id, start: anchor } of visible) {
        a.push(Msg.Open({ id, anchor }), Msg.Remove({ id }));
        a.push(Msg.Nudge({ id, mode: "move", delta: 1, anchor }));
        for (const mode of ["move", "start", "end", "copy"] as const) {
          a.push(Msg.Preview({ id, mode, anchor, date: anchor + (mode === "start" ? -1 : 1) }));
        }
      }
    }
    return a.map((action) => choice(action));
  },
  act({ state, hosts, snapshots }, msg) {
    state.last = { before: snapshots.planner, msg };
    hosts.planner.send(msg);
  },
  check(ctx) {
    const {
      state: { last },
      snapshots: { planner: s },
    } = ctx;
    const book = live(s);
    assert(Schema.is(validBook)(book), "valid local save");
    const tab = tabDate(s);
    assert(
      tab >= day(book.year, s.small ? s.month : 0) && tab < day(book.year, s.small ? s.month + 1 : 12),
      "tab stop in view",
    );
    if (s.editor)
      assert(
        s.editor.plan.start <= s.editor.anchor && s.editor.anchor <= s.editor.plan.end,
        "editor remains on its plan",
      );
    const first = day(book.year, 1, 25);
    const { strips, lanes } = layout(book.plans, first, first + 12);
    if (lanes > 1) ctx.collect("overlap");
    for (const a of strips)
      for (const b of strips) {
        if (a.lane !== b.lane || a.start >= b.start) continue;
        const right = a.alignEnd ? a.end : a.start + a.space - 1;
        const left = b.alignEnd ? b.end - b.space + 1 : b.start;
        assert(right < left, "each label has clear space");
      }
    const open = openWeekends(book.year, s.now, book.plans);
    assert(
      book.plans.every((p) => ![...open].some((date) => p.start <= date && date <= p.end)),
      "booked weekends excluded",
    );
    if (!last) return;
    if (last.msg._tag === "Reload") {
      expect(book, "reload keeps exactly the visible edit").toEqual(live(last.before));
      const prior = last.before.past.at(-1);
      if (prior?.clear && samePlans(last.before.book.plans, book.plans)) {
        ctx.collect("reload after clear");
        const undo = step(s, Msg.Undo());
        expect(undo.book.plans, "restore from tab storage").toEqual(prior.plans);
        assert(undo.book.year === prior.year, "show the restored year");
        assert(undo.past.length === 0, "only one recovery snapshot");
      } else assert(!s.past.length, "do not replace more recent edits");
      return;
    }
    if (last.msg._tag === "Year") {
      expect(s.past, "navigation preserves undo").toEqual(last.before.past);
      if (s.past.at(-1)?.clear) ctx.collect("year change after clear");
    }
    const note = markerNote(last.before, last.msg, s);
    if (last.msg._tag === "Screen") {
      expect(s.editor, "resizing keeps the editor").toEqual(last.before.editor);
      if (last.before.small && !s.editor) {
        const back = step(s, Msg.Screen({ small: true }));
        assert(back.month === last.before.month, "return to the month the user was viewing");
      }
    }
    if (last.msg._tag === "Open" && last.before.editor?.picking) {
      ctx.collect("tap to resize");
      assert(s.editor?.anchor === last.msg.anchor, "follow chosen endpoint");
    } else if (last.msg._tag === "Open" && !last.msg.id) {
      expect(book.plans, "single click is temporary").toEqual(live(last.before).plans);
    }
    if (last.msg._tag === "Clear") {
      const { target } = last.msg;
      const prior = last.before.book.plans;
      const visible = inYear(book.year);
      const kept = prior.filter((p) => !visible(p) || (target !== "all" && p.color !== target));
      expect(book.plans, "clear removes only the chosen group").toEqual(kept);
      expect(step(s, Msg.Undo()).book.plans, "one undo restores the entire batch").toEqual(prior);
      if (prior.length - kept.length > 1) ctx.collect("batch clear");
    }
    if (!book.sound) assert(!note, "muted actions are silent");
    if (s.drag && note) {
      assert(last.msg._tag === "Preview" && note.kind === "tick", "only ticks while dragging");
      assert(note.color === s.drag.plan.color, "tick matches the marker");
      if (s.drag.creating) {
        const { start, end } = s.drag.plan;
        const dow = weekday(last.msg.date);
        assert(note.weekend === (dow === 0 || dow === 6), "felt follows the touched date");
        assert(note.weekAccent === ((end - start + 1) % 7 === 0), "accent follows complete weeks");
        if (note.weekAccent) ctx.collect("week accent");
        assert(
          note.offsetDays === last.msg.date - s.drag.anchor,
          "pitch follows the date, even after skipped days",
        );
      }
    }
    if (last.msg._tag === "ToggleSound") {
      assert(last.before.book.sound !== book.sound, "sound preference changes");
      assert(samePlans(book.plans, live(last.before).plans), "sound preserves active marks");
    }
    if (last.msg._tag === "Cancel" && last.before.editor) {
      const { anchor, origin } = last.before.editor;
      if (anchor !== origin) assert(tab === origin, "cancel returns to the original date");
    }
    if (last.msg._tag === "Cancel" || s.drag)
      assert(samePlans(s.book.plans, last.before.book.plans), "preview is reversible");
    if (last.msg._tag === "Undo" && last.before.past.length) {
      if (book.sound) assert(note?.kind === "undo", "undo makes one reverse tap");
      expect(step(s, Msg.Redo()).book.plans, "undo then redo").toEqual(last.before.book.plans);
    }
  },
});
