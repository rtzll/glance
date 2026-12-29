import "@fontsource-variable/inter";
import "./style.css";
import { Effect, Fiber, Layer, Scheduler } from "effect";
import { BrowserHost } from "effect/ui/html";
import { App } from "./app";
import { load } from "./browser";
import { Export } from "./export";
import { Sound } from "./sound";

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
