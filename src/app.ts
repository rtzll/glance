import { Effect, Schema } from "effect";
import { Command } from "effect/ui";
import { Html } from "effect/ui/html";
import { Export } from "./export";
import { init, live, Msg, Props, State, step } from "./model";
import { markerNote, Sound } from "./sound";
import { view } from "./view";

const dismiss = Command.make("Dismiss", { mode: "switch", args: { undo: Schema.Boolean } }, ({ undo }) =>
  Effect.sleep(undo ? "5 seconds" : "2500 millis").pipe(Effect.as(Msg.Dismiss())),
);
export const App = Html.component({
  name: "Glance",
  props: Props,
  model: State,
  message: Msg,
}).make({
  init: ({ props }) => init(props),
  update: ($, m) => {
    const next = step($.model, m);
    if (m._tag === "Export")
      return $.set(next).run(
        Export.make({ book: live(next), now: next.now, highlight: next.highlight }).pipe(
          Command.map((ok) => Msg.ExportResult({ ok })),
        ),
      );
    if (next.notice && !next.notice.focused && next.notice !== $.model.notice)
      return $.set(next).run(dismiss.make({ undo: next.notice.undo }));
    const note = markerNote($.model, m, next);
    if (note || m._tag === "ToggleSound") return $.set(next).run(Sound.make({ note: note ?? null }));
    return next;
  },
  view,
});
