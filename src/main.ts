import "@fontsource-variable/inter";
import "./style.css";
import { Effect, Fiber, Layer, Scheduler } from "effect";
import { BrowserHost } from "effect/ui/html";
import { App } from "./app";
import { load } from "./browser";
import { Export } from "./export";
import { Sound } from "./sound";

// The browser may still substitute a locally installed Inter when an
// optional download finishes. Choose the UI font once, before first paint.
for (const face of document.fonts) {
  if (face.family === "Inter Variable") face.display = "optional";
}
let ready = false;
void document.fonts.load('14px "Inter Variable"', "Glance").then(
  (faces) => {
    ready = faces.length > 0;
  },
  () => {},
);
requestAnimationFrame(() => {
  if (!ready) document.body.style.fontFamily = "system-ui, sans-serif";
});

// A release can be immediately followed by typing. Flush queued pointer
// messages in microtasks so the inline field has focus before the next key.
const root = document.getElementById("app")!;
const initial = load();
root.replaceChildren();
const app = BrowserHost.mount(App, initial, root, { head: false }).pipe(
  Layer.provide([
    Export.layer,
    Sound.layer,
    Layer.succeed(Scheduler.Scheduler, new Scheduler.MixedScheduler("sync")),
  ]),
);
const fiber = Effect.runFork(Layer.launch(app));
if (import.meta.hot) import.meta.hot.dispose(() => Effect.runPromise(Fiber.interrupt(fiber)));
