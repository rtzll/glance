import { Effect, Queue, Schema, Stream } from "effect";
import { Component, Mount } from "effect/ui";
import { clamp, clearYear, samePlans, type ClearTarget, type Mode, today } from "./calendar";
import { Book, initialBook, Msg, Snapshot, validBook, type Props } from "./model";

export const key = "glance.planner";
const recoveryKey = "glance.undoClear";
// Read the prototype's data until the first Glance save. Keep the original as a backup.
const stored = () => localStorage.getItem(key) ?? localStorage.getItem("unbooked.planner");
// The year needs 31 usable columns plus the month names and gutters.
const narrow = "(width < 820px)";
const smallScreen = `${narrow}, (any-pointer: coarse) and (width < 1366px)`;
const unavailable = "Storage unavailable. Edits won’t save.";
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(validBook));

export function readBook(now: number, read: () => string | null) {
  let text;
  try {
    text = read();
  } catch {
    return { book: initialBook(now), warning: unavailable };
  }
  if (text === null) return { book: initialBook(now), warning: "" };
  try {
    return { book: decode(text), warning: "" };
  } catch {
    return {
      book: { ...initialBook(now), plans: [] },
      warning: "Unreadable saved data. Saving paused.",
    };
  }
}
const decodeSnapshot = Schema.decodeUnknownSync(Schema.fromJsonString(Snapshot));
export function readRecovery(book: Book, read: () => string | null) {
  try {
    const text = read();
    if (!text) return;
    const snapshot = decodeSnapshot(text);
    const { plans, year, clear } = snapshot;
    if (
      !clear ||
      snapshot.destination !== undefined ||
      (snapshot.month !== undefined && (snapshot.month < 0 || snapshot.month > 11)) ||
      !Schema.is(validBook)({ ...book, year, plans })
    )
      return;
    // Never let an old tab's snapshot replace an intervening edit, even in another year.
    const { kept, count } = clearYear(plans, year, clear);
    if (count && samePlans(kept, book.plans)) return snapshot;
  } catch {
    // Corrupt or unavailable tab storage must not block normal local saves.
  }
}
let last: string | null = null;
export function load(): typeof Props.Type {
  const now = today(new Date());
  const saved = readBook(now, () => {
    last = stored();
    return last;
  });
  const recovery =
    last && !saved.warning && readRecovery(saved.book, () => sessionStorage.getItem(recoveryKey));
  return { ...saved, now, small: matchMedia(smallScreen).matches, ...(recovery ? { recovery } : {}) };
}

export const Store = Mount.makeStream(
  "Save",
  { args: { book: Book, recovery: Schema.NullOr(Snapshot) } },
  (_root: HTMLElement, _, changes) =>
    changes.pipe(
      Stream.drop(1),
      Stream.map(({ book, recovery }) => {
        try {
          if (stored() !== last) return "Changed in another tab. Reload first.";
          const value = JSON.stringify(book);
          localStorage.setItem(key, value);
          last = value;
        } catch {
          return unavailable;
        }
        try {
          if (recovery) sessionStorage.setItem(recoveryKey, JSON.stringify(recovery));
          else sessionStorage.removeItem(recoveryKey);
        } catch {
          // Undo still works in memory if this tab cannot keep a reload copy.
        }
        return "";
      }),
      Stream.filter(Boolean),
      Stream.map((warning) => Msg.Warning({ warning })),
    ),
);

export const Focus = Mount.make("EditInPlace", {}, (input: HTMLInputElement) =>
  Effect.sync(() => {
    input.focus({ preventScroll: true });
    input.select();
    input.closest(".edit")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    return Component.noop;
  }),
);

// A saving warning may wrap on a phone. Keep the date picker and weekdays
// immediately below it as the available width or text size changes.
export const WarningSize = Mount.make("WarningSize", {}, (warning: HTMLElement) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const style = warning.parentElement!.style;
      const observer = new ResizeObserver(() => {
        style.setProperty("--warning-height", `${warning.offsetHeight}px`);
      });
      observer.observe(warning);
      return () => {
        observer.disconnect();
        style.removeProperty("--warning-height");
      };
    }),
    (dispose) => Effect.sync(dispose),
  ).pipe(Effect.as(Component.noop)),
);

// Only measure while previewing a Clear option. The menu can cover an entire
// plan, and a plan spanning multiple rows should only be named once.
export const CoveredPlans = Mount.make("CoveredPlans", {}, (label: HTMLElement) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const planner = label.closest(".planner")!;
      const menu = planner.querySelector(".clear-options")!;
      const update = () => {
        const box = menu.getBoundingClientRect();
        const covered = new Map<string, string>();
        for (const mark of planner.querySelectorAll<HTMLElement>(".mark:not(.dim)")) {
          const r = mark.getBoundingClientRect();
          if (r.right > box.left && r.left < box.right && r.bottom > box.top && r.top < box.bottom)
            covered.set(
              mark.dataset.plan!,
              mark.querySelector(".name")?.textContent || mark.dataset.range!,
            );
        }
        const text = covered.size ? `Behind menu: ${[...covered.values()].join(", ")}` : "";
        if (label.textContent === text) return;
        label.textContent = text;
        label.title = text;
      };
      const observer = new ResizeObserver(update);
      observer.observe(menu);
      observer.observe(planner);
      window.addEventListener("scroll", update);
      return () => {
        observer.disconnect();
        window.removeEventListener("scroll", update);
      };
    }),
    (dispose) => Effect.sync(dispose),
  ).pipe(Effect.as(Component.noop)),
);

type Press = {
  pointer: number;
  x: number;
  y: number;
  anchor: number;
  id: number;
  mode: Mode;
  last: number | null;
  held: HTMLElement[];
};
function listen(root: HTMLElement, send: (msg: Msg) => void) {
  const events = new AbortController();
  const { signal } = events;
  const screen = matchMedia(smallScreen);
  const currentDay = '.date[tabindex="0"]';
  const historyButtons = ".undo:enabled,.redo:enabled";
  function resizeLayout() {
    cancel();
    const active = root.querySelector<HTMLElement>(
      ".date:focus,.mark:focus,.mini button:focus,.layout-toggle:focus",
    );
    if (active?.dataset.anchor) send(Msg.FocusDay({ date: Number(active.dataset.anchor) }));
    send(Msg.Screen({ small: screen.matches }));
    if (active)
      restoreFocus(active.dataset.plan ? `.mark[data-plan="${active.dataset.plan}"]` : currentDay);
  }
  screen.addEventListener("change", resizeLayout, { signal });
  matchMedia(narrow).addEventListener("change", resizeLayout, { signal });
  const reveal = () =>
    requestAnimationFrame(() => {
      // The same button can survive a layout change below the new fold.
      const active = root.querySelector(":focus-visible");
      const target = active?.closest(".edit") ?? active ?? root.querySelector(".edit");
      target?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  window.addEventListener("resize", reveal, { signal });
  window.visualViewport?.addEventListener("resize", reveal, { signal });
  let timer: number;
  function tick() {
    clearTimeout(timer);
    const now = new Date();
    send(Msg.Clock({ now: today(now) }));
    timer = window.setTimeout(
      tick,
      new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime() + 50,
    );
  }
  tick();
  document.addEventListener(
    "visibilitychange",
    () => {
      if (!document.hidden) tick();
    },
    { signal },
  );

  let press: Press | null = null;
  let suppress = false;
  const dateAt = (x: number, y: number) => {
    const rows = root.querySelectorAll<HTMLElement>(".track");
    for (const row of rows) {
      const box = row.getBoundingClientRect();
      if (y < box.top || y >= box.bottom) continue;
      const start = Number(row.dataset.first),
        end = Number(row.dataset.last);
      const col = Math.floor(((x - box.left) / box.width) * Number(row.dataset.cols));
      return clamp(start + col - Number(row.dataset.offset), start, end);
    }
    return null;
  };
  // The number belongs to the top color for hover, but still starts a new
  // plan on click. Lower lanes and overflow labels target their own plan.
  let hovered: HTMLElement | null = null;
  const focusedPlan = () => root.querySelector<HTMLElement>(".mark:focus-visible");
  function hoveredPlan() {
    if (!hovered?.isConnected) return null;
    if (hovered.matches(".mark")) return hovered;
    // The date button survives removal and undo. Resolve its current owner.
    const id = hovered.dataset.cover;
    return id ? hovered.parentElement!.querySelector<HTMLElement>(`.mark[data-plan="${id}"]`) : null;
  }
  function inspectHover() {
    const inspect = root.querySelector<HTMLElement>(".inspect");
    if (!inspect) return;
    const date = hovered?.isConnected && hovered.matches(".date") ? hovered : null;
    const focused = focusedPlan();
    const mark = focused ?? hoveredPlan();
    if (mark) {
      const action = date ? "Click to add another plan" : "Drag to move or resize";
      const details = document.createElement("span");
      const name = document.createElement("span");
      name.textContent = mark.querySelector(".name")?.textContent || (mark.title.split(" · ")[0] ?? "");
      const range = document.createElement("span");
      range.textContent = ` · ${mark.dataset.range}`;
      const keys = document.createElement("span");
      keys.textContent = focused
        ? "← → move · Alt start · Shift end · Delete to remove"
        : `${action} · Delete to remove`;
      details.append(name, range);
      inspect.replaceChildren(details, keys);
    } else if (!date && root.querySelector(".date:focus-visible")) {
      inspect.textContent = "Arrow keys to navigate · Enter to mark a day";
    } else inspect.replaceChildren();
  }
  const menu = () => root.querySelector<HTMLElement>(".clear-options:popover-open");
  function previewChoice(target: EventTarget | null) {
    const row = target instanceof Element ? target.closest<HTMLElement>("[data-clear]") : null;
    send(Msg.PreviewClear({ target: (row?.dataset.clear as ClearTarget | undefined) ?? null }));
  }
  // While navigating the menu with keys, preview exactly what Enter will clear.
  root.addEventListener(
    "pointerout",
    (e) => {
      if (
        e.target instanceof Element &&
        e.target.closest("[data-clear]") &&
        !root.querySelector("[data-clear]:focus")
      )
        previewChoice(e.relatedTarget);
    },
    { signal },
  );
  root.addEventListener(
    "pointerover",
    (e) => {
      if (
        e.pointerType !== "touch" &&
        e.target instanceof Element &&
        e.target.closest("[data-clear]") &&
        !root.querySelector("[data-clear]:focus")
      )
        previewChoice(e.target);
      hovered =
        e.pointerType === "mouse" && e.target instanceof Element
          ? e.target.closest<HTMLElement>(".date,.mark")
          : null;
      inspectHover();
    },
    { signal },
  );
  root.addEventListener(
    "pointerleave",
    () => {
      hovered = null;
      inspectHover();
    },
    { signal },
  );
  function release() {
    for (const row of press?.held ?? []) row.style.removeProperty("--held-height");
    press = null;
  }
  function cancel() {
    if (press) {
      suppress = true;
      if (press.last !== null) send(Msg.Cancel());
    }
    release();
  }
  root.addEventListener(
    "pointerdown",
    (e) => {
      if (!e.isPrimary) return cancel();
      if (e.button !== 0 || !(e.target instanceof Element)) return;
      suppress = false;
      const target = e.target.closest<HTMLElement>("button");
      if (target?.matches("[data-clear]")) target.focus({ preventScroll: true });
      // Focusing the footer on pointerdown would close the inline editor
      // and pull the button out from under the pointer before click.
      if (target?.matches(".weekends,.clear-trigger") && root.querySelector(".edit")) {
        e.preventDefault();
        return;
      }
      if (
        target?.matches(".swatch,.edit button,.sound,.layout-toggle") &&
        document.activeElement instanceof HTMLInputElement
      ) {
        e.preventDefault();
        return;
      }
      if (!target?.matches(".date,.mark") || target.closest(".picking")) return;
      const edge = e.target.getAttribute("data-edge");
      const mode: Mode =
        edge === "start" || edge === "end" ? edge : e.altKey && target.dataset.plan ? "copy" : "move";
      const anchor = dateAt(e.clientX, e.clientY);
      if (anchor === null) return;
      // Blurring an editor can remove a whole lane before the first move.
      // Keep both the hit areas and the drawn preview where the press began.
      const held = root.querySelector(".edit") ? [...root.querySelectorAll<HTMLElement>(".row")] : [];
      // On touch, the browser can focus the new day *after* pointerup.
      // Let Open or Preview finish the old edit so the row doesn't collapse
      // between the synthesized mousedown and click.
      if (held.length) e.preventDefault();
      const heights = held.map((row) => row.getBoundingClientRect().height);
      held.forEach((row, i) => row.style.setProperty("--held-height", `${heights[i]}px`));
      press = {
        held,
        pointer: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        id: Number(target.dataset.plan ?? 0),
        anchor,
        mode,
        last: null,
      };
    },
    { signal },
  );
  function move(e: PointerEvent) {
    if (!press || press.pointer !== e.pointerId) return;
    const date = dateAt(e.clientX, e.clientY);
    if (press.last === null) {
      const dx = Math.abs(e.clientX - press.x);
      const dy = Math.abs(e.clientY - press.y);
      if (e.pointerType === "touch") {
        // A finger resting near a boundary may lift over the next week.
        // Never retarget that tap. Vertical swipes belong to the browser.
        if (date !== press.anchor) suppress = true;
        if (dx < 12 || dx <= dy || date === press.anchor) return;
      } else if (Math.hypot(dx, dy) < 5) return;
      if (root.hasPointerCapture(e.pointerId) === false && e.buttons)
        root.setPointerCapture(e.pointerId);
      suppress = true;
    }
    if (date === null || date === press.last) return;
    press.last = date;
    send(Msg.Preview({ date, anchor: press.anchor, id: press.id, mode: press.mode }));
  }
  window.addEventListener("pointermove", move, { signal });
  window.addEventListener(
    "pointerup",
    (e) => {
      if (e.pointerId !== press?.pointer) return;
      move(e);
      if (press.last !== null) send(Msg.Drop());
      release();
    },
    { signal },
  );
  window.addEventListener("pointercancel", cancel, { signal });
  window.addEventListener("blur", cancel, { signal });
  function focusTarget(selector: string, fallback?: string) {
    const target =
      root.querySelector<HTMLElement>(selector) ??
      (fallback && root.querySelector<HTMLElement>(fallback)) ??
      root.querySelector<HTMLElement>(currentDay);
    if (target) target.focus();
  }
  function focusAfterNavigation(selector: string, fallback?: string) {
    const origin = document.activeElement;
    requestAnimationFrame(() => {
      // Enter can open a fresh editor before the navigation frame runs.
      // Never pull focus back out of it or away from another control.
      if (document.activeElement !== origin && document.activeElement !== document.body) return;
      if (!root.querySelector(".edit")) focusTarget(selector, fallback);
    });
  }
  function returnFromEdit(input: HTMLInputElement, anchor = input.dataset.anchor) {
    const day = `.date[data-date="${anchor}"]`;
    // A plan can span several weeks. Return to the segment we were editing
    // so the next Tab continues with the next plan in that row.
    if (input.hasAttribute("data-existing"))
      focusAfterNavigation(`.track:has(${day}) .mark[data-plan="${input.dataset.edit}"]`, day);
    else focusAfterNavigation(day);
  }
  root.addEventListener(
    "submit",
    (e) => {
      if (!(e.target instanceof HTMLFormElement)) return;
      const input = e.target.querySelector<HTMLInputElement>("[data-edit]");
      if (input) returnFromEdit(input);
    },
    { capture: true, signal },
  );
  // Capture before the UI host delegates clicks on #app. Browsers can
  // synthesize one after a touch drag, even when the pointer was captured.
  window.addEventListener(
    "click",
    (e) => {
      if (!(e.target instanceof Element) || !root.contains(e.target)) return;
      if (suppress && e.detail > 0) {
        e.stopImmediatePropagation();
        e.preventDefault();
        suppress = false;
      } else if (e.target.closest(".weekends,.clear-trigger")) {
        const input = root.querySelector<HTMLInputElement>("[data-edit]");
        if (input)
          send(Msg.Blur({ id: Number(input.dataset.edit), anchor: Number(input.dataset.anchor) }));
      } else if (e.target.closest(".endpoints")) {
        focusAfterNavigation(".date.selected");
      } else if (e.target.closest(".mini button")) {
        if (e.detail === 0 || root.querySelector(".picking")) focusAfterNavigation(currentDay);
        // A short phone may show only the first week below the overview.
        // Reveal the chosen month without scrolling the side-by-side layout.
        if (e.detail > 0)
          requestAnimationFrame(() => {
            const month = root.querySelector(".calendar");
            const mini = root.querySelector(".mini");
            if (!month || !mini || root.querySelector(".edit")) return;
            const box = month.getBoundingClientRect();
            if (box.top >= mini.getBoundingClientRect().bottom) {
              month.scrollIntoView({ block: box.height > window.innerHeight ? "start" : "nearest" });
            }
          });
      } else if (e.target.closest('.edit > button[type="button"]')) {
        const input = root.querySelector<HTMLInputElement>("[data-edit]");
        if (input) backToDay(Number(input.dataset.anchor));
      } else if (e.target.closest(".today")) {
        focusAfterNavigation(".date.current");
      } else if (e.detail === 0 && e.target.closest(".year .tool")) {
        restoreFocus(".year .tool:enabled", ".today");
      } else if (e.detail === 0 && e.target.closest(".undo,.redo")) {
        restoreFocus(historyButtons, ".today");
      } else if (e.target.closest("[data-clear],.cleared button")) {
        // After the last plan disappears, Undo replaces Clear as the
        // available action and stays visible while it has focus.
        if (e.detail === 0) restoreFocus(".clear-trigger:enabled", ".cleared button");
        // On phones the five-second message can wrap below a visible Clear.
        // Wait for the popover to close and leave pointer focus alone.
        if (e.target.closest("[data-clear]"))
          requestAnimationFrame(() =>
            root.querySelector(".hint.cleared")?.scrollIntoView({ block: "nearest" }),
          );
      }
    },
    { capture: true, signal },
  );

  // The palette and inline actions are part of the same edit, even though
  // the palette lives in the header. Leaving the group finishes it once.
  root.addEventListener(
    "focusout",
    (e) => {
      if (!(e.target instanceof Element)) return;
      // Chrome can blur the responsive switch when CSS hides it, before
      // the media query listener gets to inspect the focused control.
      if (e.target.matches(".layout-toggle") && !e.target.getClientRects().length) {
        restoreFocus(currentDay);
        return;
      }
      if (!e.target.closest(".edit,.swatch")) return;
      if (e.relatedTarget instanceof Element && e.relatedTarget.closest(".edit,.swatch")) return;
      const origin = e.target;
      const input = root.querySelector<HTMLInputElement>("[data-edit]");
      if (!input) return;
      queueMicrotask(() => {
        // A layout change can mount the replacement input before removing
        // the old one. Its focusout must not finish the new editor.
        if (origin.isConnected && input.isConnected)
          send(Msg.Blur({ id: Number(input.dataset.edit), anchor: Number(input.dataset.anchor) }));
      });
    },
    { signal },
  );
  root.addEventListener(
    "focusin",
    (e) => {
      if (e.target instanceof Element && !e.target.closest(".clear")) menu()?.hidePopover();
      // Tabbing to a plan takes precedence over a parked mouse.
      if (e.target instanceof HTMLElement && e.target.matches(".mark:focus-visible")) {
        hovered = null;
        inspectHover();
      }
      if (e.target instanceof HTMLElement && e.target.matches(".date"))
        send(Msg.FocusDay({ date: Number(e.target.dataset.date) }));
      inspectHover();
    },
    { signal },
  );
  function restoreFocus(selector: string, fallback?: string) {
    requestAnimationFrame(() => {
      // WebKit can leave the hidden popover option active after the
      // invoker becomes disabled. Respect any other focus move meanwhile.
      const active = document.activeElement;
      if (active === document.body || active?.matches(":disabled") || !active?.getClientRects().length)
        focusTarget(selector, fallback);
      inspectHover();
    });
  }
  function backToDay(anchor: number) {
    restoreFocus(`.date[data-date="${anchor}"]`);
  }
  window.addEventListener(
    "keydown",
    (e) => {
      const el = e.target;
      if (e.isComposing || !(el instanceof HTMLElement)) return;
      // Enter can move focus to another action (date → submit, Clear → Undo).
      // Only a new press should activate it, even inside the label input.
      if (e.key === "Enter" && e.repeat && root.contains(el)) {
        e.preventDefault();
        return;
      }
      if (press) {
        if (e.key === "Escape") cancel();
        if (["Enter", " ", "Backspace", "Delete"].includes(e.key) || e.key.startsWith("Arrow"))
          e.preventDefault();
        return;
      }
      const input = root.querySelector<HTMLInputElement>("[data-edit]");
      if (e.key === "Escape" && menu()) return;
      if (input && el.closest(".edit,.swatch")) {
        if (e.key === "Escape") {
          e.preventDefault();
          returnFromEdit(input, input.dataset.origin);
          send(Msg.Cancel());
          return;
        }
        if (e.key === "Tab") {
          // WebKit can skip ordinary buttons when tabbing. Keep a single
          // sequence with a native exit at either end.
          const controls = [...root.querySelectorAll<HTMLElement>(".swatch,.edit input,.edit button")];
          const next = controls[controls.indexOf(el) + (e.shiftKey ? -1 : 1)];
          if (next) {
            e.preventDefault();
            next.focus();
            // A partially visible button can be behind the sticky weekdays.
            next.closest(".edit")?.scrollIntoView({ block: "nearest", inline: "nearest" });
          }
        }
      }
      if (e.key === "Escape" && root.querySelector(".picking")) {
        e.preventDefault();
        send(Msg.StopPicking());
        return;
      }
      if (el instanceof HTMLInputElement) return;
      if ((e.metaKey || e.ctrlKey) && ["z", "y"].includes(e.key.toLowerCase())) {
        e.preventDefault();
        menu()?.hidePopover();
        send(e.shiftKey || e.key.toLowerCase() === "y" ? Msg.Redo() : Msg.Undo());
        if (el.matches(".undo,.redo")) restoreFocus(historyButtons, ".today");
        else if (el.closest("footer")) restoreFocus(".clear-trigger:enabled", ".weekends");
        else if (el.dataset.plan)
          restoreFocus(
            `.mark[data-plan="${el.dataset.plan}"]`,
            `.date[data-date="${el.dataset.anchor}"]`,
          );
        else restoreFocus(currentDay);
        return;
      }
      if (e.metaKey || e.ctrlKey || (!root.contains(el) && el !== document.body)) return;
      if (e.key === "Delete" || e.key === "Backspace") {
        if (
          e.altKey ||
          e.shiftKey ||
          e.defaultPrevented ||
          root.querySelector(".edit, .picking, :popover-open")
        )
          return;
        const mark = focusedPlan() ?? hoveredPlan() ?? el.closest<HTMLElement>(".mark");
        if (!mark) return;
        e.preventDefault();
        // Holding a key must never erase the next plan that slides under it.
        if (e.repeat) return;
        send(Msg.Remove({ id: Number(mark.dataset.plan) }));
        requestAnimationFrame(inspectHover);
        if (mark === el) backToDay(Number(mark.dataset.anchor));
        return;
      }
      const x = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
      const y = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
      const options = el.closest(".clear") && menu();
      // The final option is also the last control on the page. Tab can
      // leave for browser chrome without firing another focusin here.
      if (options && e.key === "Tab" && !e.shiftKey && el.matches('[data-clear="all"]')) {
        options.hidePopover();
        return;
      }
      if (options && y) {
        e.preventDefault();
        const rows = [...options.querySelectorAll<HTMLButtonElement>("button:not([hidden])")];
        const i = rows.findIndex((row) => row === el);
        const next = i < 0 && y < 0 ? rows.length - 1 : (i + y + rows.length) % rows.length;
        rows[next]?.focus();
        return;
      }
      if (el.matches(".date") && (x || y)) {
        e.preventDefault();
        const row = el.closest<HTMLElement>(".track")!;
        let date = Number(el.dataset.date) + x;
        if (y && row.dataset.cols === "7") date += y * 7;
        else if (y) {
          const other = (
            y < 0 ? row.parentElement?.previousElementSibling : row.parentElement?.nextElementSibling
          )?.querySelector<HTMLElement>(".track");
          if (!other) return;
          date = Math.min(
            Number(other.dataset.last),
            Number(other.dataset.first) + date - Number(row.dataset.first),
          );
        }
        root.querySelector<HTMLElement>(`.date[data-date="${date}"]`)?.focus();
      }
      if (!el.matches(".mark")) return;
      const id = Number(el.dataset.plan);
      if (x) {
        e.preventDefault();
        send(
          Msg.Nudge({
            id,
            anchor: Number(el.dataset.anchor),
            mode: e.shiftKey ? "end" : e.altKey ? "start" : "move",
            delta: x,
          }),
        );
        restoreFocus(`.mark[data-plan="${id}"]`);
      }
    },
    { signal },
  );
  return () => {
    clearTimeout(timer);
    events.abort();
  };
}
export const Interactions = Mount.makeStream("Interactions", {}, (root: HTMLElement) =>
  Stream.callback<Msg>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => listen(root, (message) => Queue.offerUnsafe(queue, message))),
      (detach) => Effect.sync(detach),
    ),
  ),
);
