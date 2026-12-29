import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import { Schema } from "effect";
import { day, layout, openWeekends, samePlans, weekday } from "../src/calendar";
import { init, initialBook, live, Msg, step, validBook, type State } from "../src/model";
import { markerNote } from "../src/sound";

const start = day(2028, 1, 25);
const open = () => ({
  s: init({ now: start, book: { ...initialBook(start), plans: [] }, small: false, warning: "" }),
});
const planner = host<ReturnType<typeof open>, Msg, void, State>({
  open,
  observe: (app) => app.s,
  act(app, msg) {
    app.s = step(app.s, msg);
  },
});
type Last = { before: State; msg: Msg } | null;
export default test<Msg, { last: Last }, { planner: typeof planner }>({
  id: "marks",
  hosts: { planner },
  maxSteps: 35,
  state: () => ({ last: null }),
  choices({ snapshots: { planner: s } }) {
    const a: Msg[] = [Msg.ToggleSound()];
    const dates = [start, start + 1, start + 4, start + 5, start + 8, start + 10];
    if (s.drag) {
      a.push(Msg.Drop(), Msg.Cancel());
      if (s.drag.creating) {
        for (const date of dates) {
          a.push(Msg.Preview({ id: 0, anchor: s.drag.anchor, date, mode: "move" }));
        }
      }
    } else if (s.editor) {
      const {
        plan: { id },
        anchor,
      } = s.editor;
      a.push(
        Msg.Name({ name: "Holiday" }),
        Msg.Name({ name: "" }),
        Msg.Color({ color: "Rose" }),
        Msg.Finish({ id }),
        Msg.Blur({ id, anchor }),
        Msg.Open({ id: 0, anchor: start + 1 }),
        Msg.Cancel(),
        Msg.Remove({ id }),
      );
    } else {
      a.push(Msg.Undo(), Msg.Redo(), Msg.Clock({ now: s.now + 1 }));
      if (s.book.plans.length) {
        a.push(Msg.Clear({ target: "all" }), Msg.Clear({ target: s.book.plans[0].color }));
      }
      for (const date of dates) {
        a.push(
          Msg.Open({ id: 0, anchor: date }),
          Msg.Preview({ id: 0, anchor: start + 4, date, mode: "move" }),
        );
      }
      for (const { id, start: anchor } of s.book.plans) {
        a.push(Msg.Open({ id, anchor }), Msg.Remove({ id }));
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
    const { strips, lanes } = layout(book.plans, start, start + 12);
    if (lanes > 1) ctx.collect("overlap");
    for (const a of strips)
      for (const b of strips) {
        if (a.lane !== b.lane || a.start >= b.start) continue;
        const right = a.alignEnd ? a.end : a.start + a.space - 1;
        const left = b.alignEnd ? b.end - b.space + 1 : b.start;
        assert(right < left, "each label has clear space");
      }
    const open = openWeekends(2028, s.now, book.plans);
    assert(
      book.plans.every((p) => ![...open].some((date) => p.start <= date && date <= p.end)),
      "booked weekends excluded",
    );
    if (!last) return;
    const note = markerNote(last.before, last.msg, s);
    if (last.msg._tag === "Open" && !last.msg.id) {
      expect(book.plans, "single click is temporary").toEqual(live(last.before).plans);
    }
    if (last.msg._tag === "Clear") {
      const { target } = last.msg;
      const prior = last.before.book.plans;
      const kept = prior.filter((p) => target !== "all" && p.color !== target);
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
    if (last.msg._tag === "Cancel" || s.drag)
      assert(samePlans(s.book.plans, last.before.book.plans), "preview is reversible");
    if (last.msg._tag === "Undo" && last.before.past.length) {
      if (book.sound) assert(note?.kind === "undo", "undo makes one reverse tap");
      expect(step(s, Msg.Redo()).book.plans, "undo then redo").toEqual(last.before.book.plans);
    }
  },
});
