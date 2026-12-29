import { Button } from "effect/ui/kit";
import {
  ArrowDownToLine,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Eraser,
  Moon,
  Redo2,
  Sun,
  Sunrise,
  Trash2,
  Undo2,
  Volume1,
  VolumeX,
  type IconNode,
} from "lucide";
import {
  colors,
  dateLabel,
  day,
  days,
  firstYear,
  inYear,
  lastYear,
  layout,
  matchesClear,
  monthRows,
  months,
  openWeekends,
  paint,
  palette,
  parts,
  rangeLabel,
  shortDate,
  weekday,
  weeks,
  type ClearTarget,
  type Plans,
  type Strip,
} from "./calendar";
import { Focus, Interactions, Store } from "./browser";
import { draft, live, Msg, recoveryFor, type H, type State } from "./model";
import { Export } from "./export";

function icon(h: H, paths: IconNode, size = 18) {
  return h.svg
    .attrs({
      viewBox: "0 0 24 24",
      width: String(size),
      height: String(size),
      stroke: "currentColor",
      fill: "none",
      "stroke-width": "1.9",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .children(
      paths.map(([tag, props]) =>
        h[tag as "path"].attrs(
          Object.fromEntries(Object.entries(props).map(([k, v]) => [k, String(v)])),
        ),
      ),
    );
}
function header(h: H, s: State) {
  const { year, dark, color, sound } = s.book;
  const active = s.editor?.plan.color ?? color;
  const tool = (label: string, paths: IconNode, action: Msg, disabled = false, title = label) =>
    Button(h, { onPress: action, props: { disabled } })
      .class("tool")
      .attrs({ "aria-label": label, title })
      .children(icon(h, paths));
  const undo = s.past.at(-1);
  const redo = s.future.at(-1);
  const busy = h.isRunning(Export);
  return h.header.children(
    h.h1.children(h.img.attrs({ src: "/glance.svg", width: "32", height: "32", alt: "" }), "Glance"),
    h.div
      .class("year")
      .children(
        tool("Previous year", ChevronLeft, Msg.Year({ year: year - 1 }), year <= firstYear),
        h.h2.attr("aria-live", "polite").children(String(year)),
        tool("Next year", ChevronRight, Msg.Year({ year: year + 1 }), year >= lastYear),
        Button(h, { onPress: Msg.Today() }).class("today").children("Today"),
      ),
    h.div
      .class("palette")
      .attrs({ role: "group", "aria-label": s.editor ? "Change plan color" : "Marker color" })
      .children(
        palette.map((value) =>
          h.button
            .class("swatch")
            .attrs({
              "aria-label": value,
              title: value,
              "aria-pressed": value === active ? "true" : "false",
            })
            .style({ color: colors[value].dot })
            .on("click", Msg.Color({ color: value }))
            .children(h.span),
        ),
      ),
    h.div.class("actions").children(
      tool(
        "Undo",
        Undo2,
        Msg.Undo(),
        !undo && (!s.editor || !!draft(s)),
        undo && !s.editor ? `Undo ${undo.clear ? "clear" : "edit"} in ${undo.year}` : "Undo",
      ),
      tool(
        "Redo",
        Redo2,
        Msg.Redo(),
        !redo,
        redo ? `Redo ${redo.clear ? "clear" : "edit"} in ${redo.year}` : "Redo",
      ),
      h.i.class("divider"),
      Button(h, { onPress: Msg.ToggleSound() })
        .class("tool", "sound")
        .attrs({
          "aria-label": "Sound",
          "aria-pressed": sound ? "true" : "false",
          title: sound ? "Mute marker sounds" : "Turn on marker sounds",
        })
        .children(icon(h, sound ? Volume1 : VolumeX)),
      tool(dark ? "Light mode" : "Dark mode", dark ? Sun : Moon, Msg.Theme()),
      Button(h, { onPress: Msg.Export(), props: { disabled: busy } })
        .class("export")
        .attrs({ title: "Download year as PNG", "aria-label": "Export PNG" })
        .children(icon(h, ArrowDownToLine, 17), h.span.children(busy ? "Exporting…" : "Export PNG")),
    ),
  );
}

type Row = ReturnType<typeof monthRows>[number];
const percent = (n: number, cols: number) => `${(n * 100) / cols}%`;

function stripView(h: H, s: State, row: Row, strip: Strip, lanes: number, cols: number) {
  const { plan: p, start, end, lane, space } = strip;
  const col = start - row.start + row.offset;
  const count = end - start + 1;
  const c = paint(p.color, s.book.dark);
  const editor =
    s.editor?.plan.id === p.id && s.editor.anchor >= start && s.editor.anchor <= end ? s.editor : null;
  const position = {
    left: percent(col, cols),
    width: percent(count, cols),
    top: `calc(var(--date-h) + (100% - var(--date-h) - 2px) * ${lane / lanes})`,
    height: `calc((100% - var(--date-h) - 2px) / ${lanes})`,
  };
  const label = `${p.name || p.color + " mark"} · ${rangeLabel(p.start, p.end)}`;
  const edge = (side: string) =>
    h.span.class("edge", side).attr("data-edge", side).attr("aria-hidden", "true");
  return [
    h.button
      .key(`mark-${p.id}`)
      .class(
        "mark",
        s.clearPreview && !matchesClear(p, s.clearPreview) ? "dim" : "",
        !lane ? "top" : "",
        editor ? "editing" : "",
        s.drag?.plan.id === p.id ? "moving" : "",
        start > p.start ? "continues" : "",
        end < p.end ? "more" : "",
      )
      .attrs({
        "data-plan": String(p.id),
        "data-anchor": String(start),
        "aria-label": label,
        "aria-keyshortcuts": "Delete Backspace",
        title: label,
      })
      .style({ ...position, color: c.ink })
      .on("click", Msg.Open({ anchor: start, id: p.id }))
      .children(
        h.span.class("fill").style({ background: c.fill }),
        h.span
          .class("name", strip.alignEnd ? "backward" : "")
          .style({ maxWidth: percent(space, count) })
          .children(p.name),
        start === p.start ? edge("start") : null,
        end === p.end ? edge("end") : null,
      ),
    editor
      ? h.div
          .key(`edit-${p.id}-${editor.anchor}`)
          .class("edit")
          .style({
            top: `calc(${position.top} + ${position.height} / 2)`,
            left: `min(${position.left}, 100% - var(--edit-w))`,
            background: c.fill,
            color: c.ink,
            borderColor: c.dot,
          })
          .children(
            h.input
              .attrs({
                "aria-label": "Plan name",
                placeholder: draft(s) ? "Add a label" : "Label (optional)",
                maxlength: "160",
                "data-edit": String(p.id),
                "data-anchor": String(editor.anchor),
                autocomplete: "off",
              })
              .value(p.name)
              .on("input", ({ value }) => Msg.Name({ name: value }))
              .on("blur", Msg.Blur({ id: p.id, anchor: editor.anchor }))
              .onMount(Focus()),
            !s.book.plans.some((plan) => plan.id === p.id)
              ? h.button
                  .attrs({
                    "aria-label": draft(s) ? "Keep without a label" : "Done",
                    title: "Done (Enter)",
                    tabindex: "-1",
                  })
                  .on("click", Msg.Finish({ id: p.id }))
                  .children(icon(h, Check, 17))
              : h.button
                  .attrs({ "aria-label": "Delete plan", title: "Delete plan", tabindex: "-1" })
                  .on("click", Msg.Remove({ id: p.id }))
                  .children(icon(h, Trash2, 16)),
          )
      : null,
  ];
}

function track(h: H, s: State, row: Row, plans: Plans, open: Set<number>) {
  const { label, start, end, offset } = row;
  const cols = s.small ? 7 : 31;
  const { strips, lanes } = layout(plans, start, end);
  const drag = s.drag?.plan;
  const nowInView =
    parts(s.now).getUTCFullYear() === s.book.year &&
    (!s.small || parts(s.now).getUTCMonth() === s.month);
  const tab = nowInView ? s.now : day(s.book.year, s.small ? s.month : 0);
  const dates = Array.from({ length: cols }, (_, i) => {
    const date = start + i - offset;
    if (date < start || date > end) return h.div.key(`skip-${i}`).class("skip");
    const dow = weekday(date);
    const marked = strips.find((strip) => strip.lane === 0 && date >= strip.start && date <= strip.end);
    const c =
      marked && (!s.clearPreview || matchesClear(marked.plan, s.clearPreview))
        ? paint(marked.plan.color, s.book.dark)
        : null;
    const hint = marked ? " · Add another plan" : "";
    return h.button
      .key(`day-${date}`)
      .class(
        "date",
        dow === 0 || dow === 6 ? "weekend" : "",
        date === s.now ? "current" : "",
        s.highlight && open.has(date) ? "free" : "",
        marked ? "marked" : "",
      )
      .attrs({
        "data-date": String(date),
        ...(marked ? { "data-cover": String(marked.plan.id) } : {}),
        "aria-label": `Mark ${shortDate(date)}, ${days[dow]}${hint}`,
        tabindex: tab === date ? "0" : "-1",
      })
      .on("click", Msg.Open({ anchor: date, id: 0 }))
      .children(
        h.span
          .class("number")
          .style(c ? { color: c.ink } : {})
          .children(
            h.b.children(String(parts(date).getUTCDate())),
            s.small ? [" ", h.small.children(days[dow])] : null,
          ),
      );
  });
  return h.div
    .key(`row-${start}`)
    .class("row")
    .style({ minHeight: `var(--held-height, calc(var(--date-h) + ${lanes * 23 + 3}px))` })
    .children(
      label ? h.h3.children(label) : null,
      h.div
        .class("track")
        .attrs({
          "data-first": String(start),
          "data-last": String(end),
          "data-cols": String(cols),
          "data-offset": String(offset),
        })
        .children(
          dates,
          strips.flatMap((strip) => stripView(h, s, row, strip, lanes, cols)),
          drag && drag.end >= start && drag.start <= end
            ? h.div.class("preview").style({
                left: percent(Math.max(drag.start, start) - start + offset, cols),
                width: percent(Math.min(drag.end, end) - Math.max(drag.start, start) + 1, cols),
                color: colors[drag.color].dot,
              })
            : null,
        ),
    );
}
function miniature(h: H, s: State, plans: Plans, open: Set<number>) {
  return h.nav
    .class("mini")
    .attr("aria-label", "Choose month")
    .children(
      monthRows(s.book.year).map(({ label, start, end }, month) =>
        h.button
          .attrs({ "aria-pressed": s.month === month ? "true" : "false", "aria-label": label })
          .on("click", Msg.Month({ month }))
          .children(
            h.b.children(label),
            Array.from({ length: end - start + 1 }, (_, i) => {
              const date = start + i;
              const p = plans.find((p) => p.start <= date && p.end >= date);
              return h.i
                .class(
                  p && s.clearPreview && !matchesClear(p, s.clearPreview) ? "dim" : "",
                  weekday(date) % 6 === 0 ? "weekend" : "",
                  s.highlight && open.has(date) ? "free" : "",
                  s.now === date ? "current" : "",
                )
                .style(p ? { background: colors[p.color].dot } : {});
            }),
          ),
      ),
    );
}

function clearMenu(h: H, year: number, visible: Plans, small: boolean) {
  const examples = visible.filter((plan) => plan.example).length;
  const reset = Msg.PreviewClear({ target: null });
  const row = (target: ClearTarget) => {
    const count = visible.filter((plan) => matchesClear(plan, target)).length;
    const label = target === "examples" ? "Examples" : target === "all" ? "All plans" : target;
    const preview = Msg.PreviewClear({ target });
    // Keep the invoker mounted through the click so the browser can dismiss the popover.
    return h.button
      .key(target)
      .attrs({
        ...(count ? {} : { hidden: "" }),
        "data-clear": target,
        "aria-label": `Clear ${label.toLowerCase()}`,
        "aria-description": `${count} plan${count === 1 ? "" : "s"} in ${year}`,
        popovertarget: "clear-options",
        popovertargetaction: "hide",
      })
      .on("pointerenter", ({ pointerType }) => (pointerType === "touch" ? reset : preview))
      .on("pointerleave", reset)
      .on("focus", preview)
      .on("blur", reset)
      .on("click", Msg.Clear({ target }))
      .children(
        target === "all"
          ? icon(h, Eraser, 15)
          : target === "examples"
            ? null
            : h.i.style({ background: colors[target].dot }),
        label,
        h.span.children(String(count)),
      );
  };
  return h.div.class("clear").children(
    examples
      ? h.span
          .class("examples")
          .children(`${examples} ${small ? "example" : "example plan"}${examples === 1 ? "" : "s"}`)
      : null,
    h.button
      .key("trigger")
      .class("clear-trigger")
      .attrs({
        title: `Clear plans from ${year}`,
        "aria-disabled": visible.length ? "false" : "true",
        ...(visible.length ? { popovertarget: "clear-options" } : {}),
      })
      .children(icon(h, Eraser, 15), "Clear", icon(h, ChevronUp, 14)),
    h.div
      .key("options")
      .class("clear-options")
      .attrs({ id: "clear-options", popover: "auto", role: "group", "aria-label": `Clear from ${year}` })
      .on("toggle", reset)
      .children(
        h.strong.children(`Clear from ${year}`),
        row("examples"),
        examples ? h.hr : null,
        palette.map(row),
        h.hr,
        row("all"),
      ),
  );
}

export function view(h: H, s: State) {
  const book = live(s);
  const { year, plans } = book;
  const visible = plans.filter(inYear(year));
  const storage =
    plans.length && plans.every((plan) => plan.example)
      ? "Saves in this browser"
      : "Saved in this browser";
  const pending = draft(s);
  const sheetPlans = pending ? [...plans, pending] : plans;
  const open = openWeekends(year, s.now, plans);
  const count = open.size / 2;
  const rows = s.small ? weeks(year, s.month) : monthRows(year);
  const selection = s.drag?.plan ?? s.editor?.plan;
  const message =
    s.warning ||
    s.notice?.text ||
    (pending
      ? `${dateLabel(pending.start)} · ${s.small ? "Tap ✓" : "Press Enter"} to keep without a label`
      : selection
        ? rangeLabel(selection.start, selection.end)
        : s.small
          ? `Tap or drag · ${storage}`
          : "Click or drag to mark days · Type to add a label");
  return h.main
    .attr("data-theme", book.dark ? "dark" : "light")
    .onMount(Interactions())
    .children(
      (s.warning ? h.div : h.div.onMount(Store({ book, recovery: recoveryFor(s, book) })))
        .class("planner")
        .children(
          header(h, s),
          s.small ? miniature(h, s, plans, open) : null,
          s.small ? h.h3.class("month").children(months[s.month], " ", String(year)) : null,
          h.section
            .class("sheet", s.highlight ? "highlight" : "", s.drag ? "dragging" : "")
            .attr("aria-label", `${year} planner`)
            .children(rows.map((row) => track(h, s, row, sheetPlans, open))),
          h.footer.children(
            h.button
              .class("weekends")
              .attrs({
                "aria-pressed": s.highlight ? "true" : "false",
                title: "Highlight weekends with no plans",
              })
              .on("click", Msg.Weekends())
              .children(icon(h, Sunrise), `${count} open weekend${count === 1 ? "" : "s"}`),
            h.span
              .class("hint", s.warning ? "warning" : "", !s.warning && s.notice?.undo ? "cleared" : "")
              .attr("role", "status")
              .children(
                h.span.children(message),
                !s.warning && s.notice?.undo
                  ? h.button.attr("aria-label", "Undo clear").on("click", Msg.Undo()).children("Undo")
                  : null,
                !s.warning && !s.notice && !selection ? h.span.class("inspect") : null,
              ),
            !s.warning && !s.small ? h.span.class("local").children(storage) : null,
            clearMenu(h, year, visible, s.small),
          ),
        ),
    );
}
