import { Data, Effect, Schema } from "effect";
import { Command } from "effect/ui";
import { Color, Plan, type Plans, weekday } from "./calendar";
import type { Msg, State } from "./model";

const Marker = Schema.Struct({
  color: Color,
  kind: Schema.Literals(["tap", "day", "range", "undo"]),
  weekend: Schema.optionalKey(Schema.Boolean),
  harmony: Schema.optionalKey(Color),
});
const Note = Schema.Union([
  Schema.Struct({
    color: Color,
    kind: Schema.Literal("tick"),
    offsetDays: Schema.Int,
    weekend: Schema.Boolean,
    weekAccent: Schema.Boolean,
  }),
  Marker,
]);
type Note = typeof Note.Type;
const isWeekend = (date: number) => weekday(date) % 6 === 0;
const samePlan = Schema.toEquivalence(Plan);

function placed(
  plan: Plan,
  plans: Plans,
  kind: typeof Marker.Type.kind = plan.start === plan.end ? "day" : "range",
): Note {
  // Even a crowded day gets just one companion. Prefer a different color,
  // then the plan sharing the most days.
  let partner: Plan | undefined;
  let shared = 0;
  for (const other of plans) {
    if (other.id === plan.id) continue;
    const days = Math.min(plan.end, other.end) - Math.max(plan.start, other.start) + 1;
    if (days <= 0) continue;
    const different = other.color !== plan.color;
    const preferColor = partner?.color === plan.color && different;
    const samePriority = (partner?.color !== plan.color) === different;
    if (!partner || preferColor || (samePriority && days > shared)) {
      partner = other;
      shared = days;
    }
  }
  return {
    color: plan.color,
    kind,
    ...(plan.start === plan.end && isWeekend(plan.start) ? { weekend: true } : {}),
    ...(partner ? { harmony: partner.color } : {}),
  };
}

export function markerNote(before: State, msg: Msg, after: State): Note | undefined {
  if (!after.book.sound) return;
  if (after.drag) {
    if (msg._tag !== "Preview") return;
    // Tick when the highlighted dates change, including on the way back.
    // Ignore movement within a day and resizing past a clamped end.
    const { plan } = after.drag;
    const original = msg.id ? before.book.plans.find((p) => p.id === msg.id) : undefined;
    const previous = before.drag?.plan ?? original;
    if (plan.start === (previous?.start ?? msg.anchor) && plan.end === (previous?.end ?? msg.anchor))
      return;
    // Measure from the original grab, so reversing or skipping days always
    // gives the same pitch at the same date. Use the actual edge on resize.
    const edge = msg.mode === "end" ? "end" : "start";
    const offsetDays = original ? plan[edge] - original[edge] : msg.date - msg.anchor;
    const resizing = msg.mode === "start" || msg.mode === "end";
    const date = resizing ? plan[edge] : msg.anchor + offsetDays;
    // The anchor is day one. Moving a fixed-length mark counts weeks of travel.
    const days = !original || resizing ? plan.end - plan.start + 1 : Math.abs(offsetDays);
    return {
      kind: "tick",
      color: plan.color,
      offsetDays,
      weekend: isWeekend(date),
      weekAccent: days > 0 && days % 7 === 0,
    };
  }
  const active = before.editor?.plan.color ?? before.book.color;
  switch (msg._tag) {
    case "ToggleSound":
      return { kind: "tap", color: active };
    case "Color":
      if (msg.color === active) return;
      return after.editor
        ? placed(after.editor.plan, after.book.plans, "tap")
        : { kind: "tap", color: msg.color };
    case "Open":
      if (!msg.id && after.editor) return placed(after.editor.plan, after.book.plans);
      return;
    case "Drop":
      if (!before.drag) return;
      if (before.drag.creating) return placed(before.drag.plan, after.book.plans);
      if (before.book.plans !== after.book.plans)
        return placed(before.drag.plan, after.book.plans, "tap");
      return;
    case "Undo": {
      const undone = after.future.at(-1)?.plans;
      if (!undone || before.future === after.future) return;
      // History keeps unchanged plans in order. Include the restored plan
      // when undoing deletion; a batch undo still makes only one sound.
      const restored = after.book.plans;
      const [from, to] = undone.length >= restored.length ? [undone, restored] : [restored, undone];
      const changed = from.find((plan, i) => !to[i] || !samePlan(plan, to[i]));
      if (changed) return placed(changed, from, "undo");
      return;
    }
    default:
      return;
  }
}

// One octave of Token Split's D major pentatonic scale, left to right.
const steps = { Blue: 0, Mint: 2, Yellow: 4, Orange: 7, Rose: 9, Violet: 12 };
const hz = (semitones: number) => 293.665 * 2 ** (semitones / 12);
const duration = { tick: 0.04, tap: 0.085, day: 0.125, range: 0.175 };
const levels = { tick: 0.011, tap: 0.016, day: 0.026, range: 0.026 };

export function samples(note: Note, rate: number) {
  const { color, weekend } = note;
  const kind = note.kind === "undo" ? "tap" : note.kind;
  const accent = note.kind === "tick" && note.weekAccent;
  const length = accent ? 0.052 : duration[kind];
  const data = new Float32Array(Math.round(rate * length));
  // Start the ticks a fifth above the color. The first step is about 0.7
  // semitones; even a year-long drag stays within five semitones either way.
  const days = note.kind === "tick" ? note.offsetDays : 0;
  const bend = (5 * days) / (6 + Math.abs(days));
  const frequency = hz(steps[color] + bend) * (kind === "tick" ? 1.5 : 1);
  // Felt softens the strike. A whole week gets a little more low resonance
  // and a longer tail, including when it lands on a weekend.
  const level = levels[kind] * (weekend ? 0.82 : 1);
  const attack = weekend ? 0.006 : 0.004;
  const brightness = weekend ? 0.18 : 1;
  const octave = accent ? 0.42 : 0.22;
  function mallet(pitch: number, weight: number, delay = 0) {
    const start = Math.round(delay * rate);
    for (let i = start; i < data.length; i++) {
      const t = (i - start) / rate;
      const phase = 2 * Math.PI * pitch * (t - 0.0008 * (1 - Math.exp(-t / 0.009)));
      const edge = Math.min(1, t / attack, (data.length - 1 - i) / (rate * 0.008));
      const body = Math.sin(phase) + octave * Math.sin(phase / 2);
      const strike = 0.2 * Math.sin(phase * 2.01) + 0.09 * Math.sin(phase * 4.02);
      data[i] =
        (data[i] ?? 0) +
        level *
          weight *
          edge *
          (body * Math.exp((-5 * t) / length) + brightness * strike * Math.exp(-t / 0.012));
    }
  }
  if (note.kind !== "tick" && note.harmony) {
    // Give matching colors a fifth. Spread neighboring notes an octave
    // apart to avoid beating, and share the original volume between voices.
    const other = steps[note.harmony];
    const interval = Math.abs(other - steps[color]);
    const companion = interval === 0 ? frequency * 1.5 : hz(interval === 2 ? other - 12 : other);
    mallet(frequency, 0.68);
    mallet(companion, 0.32, 0.007);
  } else mallet(frequency, 1);
  return note.kind === "undo" ? data.reverse() : data;
}

class SoundError extends Data.TaggedError("SoundError")<{ cause: unknown }> {}

export class Sound extends Command.Service<Sound>()("Glance/Sound", {
  args: { note: Schema.NullOr(Note) },
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      let context: AudioContext | undefined;
      let lastTick = -Infinity;
      let lastNote = -Infinity;
      const close = () => {
        void context?.close().catch(() => {});
        context = undefined;
        lastTick = lastNote = -Infinity;
      };
      document.addEventListener("visibilitychange", close);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          document.removeEventListener("visibilitychange", close);
          close();
        }),
      );

      return ({ note }) =>
        Effect.tryPromise({
          try: async (signal) => {
            if (!note) return close();
            if (document.hidden) return;
            const start = performance.now();
            // Skip rapid crossings instead of queuing ticks. The last tick
            // must never swallow the note on pointer release.
            const tick = note.kind === "tick";
            if (start - lastNote < 60 || (tick && start - lastTick < 60)) return;
            const ctx = (context ??= new AudioContext({ latencyHint: "interactive" }));
            if (ctx.state !== "running") await ctx.resume();
            // A blocked or interrupted resume must never replay an old gesture.
            if (signal.aborted || ctx !== context || performance.now() - start > (tick ? 60 : 180))
              return;
            const data = samples(note, ctx.sampleRate);
            const buffer = ctx.createBuffer(1, data.length, ctx.sampleRate);
            buffer.copyToChannel(data, 0);
            const source = ctx.createBufferSource();
            source.buffer = buffer;
            source.connect(ctx.destination);
            // Separate the two attacks if the pointer crosses a date and
            // releases in the same frame.
            const now = performance.now();
            const gap = Math.max(0, lastTick + 8 - now);
            source.start(ctx.currentTime + gap / 1000);
            if (tick) lastTick = now;
            else lastNote = now + gap;
          },
          catch: (cause) => new SoundError({ cause }),
        }).pipe(Effect.ignore);
    }),
  );
}
