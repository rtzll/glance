import { Button } from "effect/ui/kit";
import {
  ArrowDownToLine,
  CalendarDays,
  Grid3x3,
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
import { CoveredPlans, Focus, Interactions, Store, WarningSize } from "./browser";
import { draft, live, Msg, recoveryFor, tabDate, type H, type State } from "./model";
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
  const idleLabel = "Export PNG";
  const busyLabel = "Exporting…";
  return h.header.children(
    h.h1.children(h.img.attrs({ src: "/glance.svg", width: "32", height: "32", alt: "" }), "Glance"),
    h.div
      .class("year")
      .children(
        tool("Previous year", ChevronLeft, Msg.Year({ year: year - 1 }), year <= firstYear),
        h.h2.attr("aria-live", "polite").children(String(year)),
        tool("Next year", ChevronRight, Msg.Year({ year: year + 1 }), year >= lastYear),
        Button(h, { onPress: Msg.Today() }).class("today").children(h.span.children("Today")),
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
            .on("click", Msg.Color({ color: value }))
            .children(h.span.style({ color: colors[value].dot })),
        ),
      ),
    h.div.class("actions").children(
      h.button
        .class("tool", "layout-toggle")
        .attrs({
          "aria-label": s.small ? "Year view" : "Month view",
          title: s.small ? "Year view" : "Month view",
        })
        .on("click", Msg.Screen({ small: !s.small }))
        .children(icon(h, s.small ? Grid3x3 : CalendarDays)),
      tool(
        "Undo",
        Undo2,
        Msg.Undo(),
        !undo && (!s.editor || !!draft(s)),
        undo && !s.editor ? `Undo ${undo.clear ? "clear" : "edit"} in ${undo.year}` : "Undo",
      ).class("undo"),
      tool(
        "Redo",
        Redo2,
        Msg.Redo(),
        !redo,
        redo ? `Redo ${redo.clear ? "clear" : "edit"} in ${redo.year}` : "Redo",
      ).class("redo"),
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
      Button(h, { onPress: Msg.Export(), props: { disabled: busy, focusableWhenDisabled: true } })
        .class("export")
        .attrs({
          title: "Download year as PNG",
          "aria-label": idleLabel,
          "aria-busy": busy ? "true" : "false",
        })
        .children(
          icon(h, ArrowDownToLine, 17),
          h.span
            .attr("data-alternate", busy ? idleLabel : busyLabel)
            .children(busy ? busyLabel : idleLabel),
        ),
    ),
  );
}

type Row = ReturnType<typeof monthRows>[number];
const percent = (n: number, cols: number) => `${(n * 100) / cols}%`;

function stripView(
  h: H,
  s: State,
  row: Row,
  strip: Strip,
  lanes: number,
  cols: number,
  editLane: number,
) {
  const { plan: p, start, end, lane, space } = strip;
  const col = start - row.start + row.offset;
  const count = end - start + 1;
  const c = paint(p.color, s.book.dark);
  const editor = lane === editLane && s.editor?.plan.id === p.id ? s.editor : null;
  const existing = editor && s.book.plans.some((plan) => plan.id === p.id);
  // Only the active lane grows to fit the editor. Other plans keep their rhythm.
  const unit = `((100% - var(--date-h) - 2px - var(--extra)) / ${lanes})`;
  const position = {
    left: percent(col, cols),
    width: percent(count, cols),
    top: `calc(var(--date-h) + ${unit} * ${lane} + ${lane > editLane ? "var(--extra)" : "0px"})`,
    height: `calc(${unit} + ${editor ? "var(--extra)" : "0px"})`,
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
        ...(s.editor?.picking ? { inert: "" } : {}),
        "data-anchor": String(start),
        "data-range": rangeLabel(p.start, p.end),
        "aria-label": label,
        "aria-description": [
          p.name && p.color,
          p.example && "Example",
          "Enter to edit. Left or Right to move. Alt adjusts the start, Shift the end.",
        ]
          .filter(Boolean)
          .join(". "),
        ...(p.example ? { "data-example": "" } : {}),
        "aria-keyshortcuts": "Delete Backspace",
        title: label,
      })
      .style({ ...position, color: c.ink })
      .on("click", Msg.Open({ anchor: start, id: p.id }))
      .children(
        h.span.class("fill").style({ background: c.fill }),
        h.span
          .class("name", strip.alignEnd ? "backward" : "", space === 1 ? "compact" : "")
          .style({ maxWidth: percent(space, count) })
          .children(p.name),
        start === p.start ? edge("start") : null,
        end === p.end ? edge("end") : null,
      ),
    editor
      ? h.form
          .key(`edit-${p.id}-${editor.anchor}`)
          .class("edit")
          .attr("aria-label", existing ? "Edit plan" : "New plan")
          .on("submit", Msg.Finish({ id: p.id }))
          .style({
            top: `calc(${position.top} + (${position.height} + var(--label-gap)) / 2)`,
            left: `min(${percent(editor.anchor - row.start + row.offset, cols)}, 100% - var(--edit-w))`,
            background: c.fill,
            color: c.ink,
          })
          .children(
            h.label.class("visually-hidden").attr("for", "plan-name").children("Plan name"),
            h.input
              .attrs({
                id: "plan-name",
                name: "plan-name",
                placeholder: draft(s) ? "Add a label" : "Label (optional)",
                maxlength: "160",
                "data-edit": String(p.id),
                "data-anchor": String(editor.anchor),
                "data-origin": String(editor.origin),
                ...(existing ? { "data-existing": "" } : {}),
                "aria-description": `${rangeLabel(p.start, p.end)}. Shift+Tab to change color. Enter to finish. Escape to cancel.`,
                enterkeyhint: "done",
                autocomplete: "off",
              })
              .value(p.name)
              .on("input", ({ value }) => Msg.Name({ name: value }))
              .onMount(Focus()),
            !existing
              ? h.button
                  .attrs({
                    type: "submit",
                    "aria-label": draft(s) ? "Keep without a label" : "Done",
                    title: "Done (Enter)",
                  })
                  .children(icon(h, Check, 17))
              : h.button
                  .attrs({ type: "button", "aria-label": "Delete plan", title: "Delete plan" })
                  .on("click", Msg.Remove({ id: p.id }))
                  .children(icon(h, Trash2, 16)),
            s.small
              ? h.div.class("endpoints").children(
                  h.button
                    .attrs({ type: "button", "aria-label": `Change start date, ${dateLabel(p.start)}` })
                    .on("click", Msg.Pick({ edge: "start" }))
                    .children(shortDate(p.start)),
                  icon(h, ChevronRight, 14),
                  h.button
                    .attrs({ type: "button", "aria-label": `Change end date, ${dateLabel(p.end)}` })
                    .on("click", Msg.Pick({ edge: "end" }))
                    .children(shortDate(p.end)),
                )
              : null,
          )
      : null,
  ];
}

function track(h: H, s: State, row: Row, plans: Plans, open: Set<number>) {
  const { label, start, end, offset } = row;
  const cols = s.small ? 7 : 31;
  const { strips, lanes: occupied } = layout(plans, start, end);
  // Clearing an overlap used to redistribute the spare height across
  // every month. Keep its lanes for as long as Clear is the last edit,
  // including when the Undo notice expires or the tab reloads.
  const previous = s.past.at(-1);
  const lanes =
    previous?.clear && previous.year === s.book.year
      ? Math.max(occupied, layout(previous.plans, start, end).lanes)
      : occupied;
  const drag = s.drag?.plan;
  const picking = s.editor?.picking;
  const editing = s.editor && !picking && s.editor.anchor >= start && s.editor.anchor <= end;
  const editLane = editing
    ? (strips.find((strip) => strip.plan.id === s.editor?.plan.id)?.lane ?? -1)
    : -1;
  // Only the top lane paints behind the numbers. A lower lane can be
  // completely covered by the label field, so tint its full span here.
  const coveredRange = editLane > 0 ? s.editor?.plan : undefined;
  // At the narrowest column size the field can cover eight dates.
  // Keep nearby labels in a separate line above it, including at row ends.
  const anchor = s.editor?.anchor;
  const crowded =
    editing &&
    anchor !== undefined &&
    strips.some(
      (strip) =>
        strip.lane === editLane &&
        strip.plan.id !== s.editor?.plan.id &&
        strip.start < anchor + 8 &&
        strip.end > anchor - 8,
    );
  const tab = tabDate(s);
  const dates = Array.from({ length: cols }, (_, i) => {
    const date = start + i - offset;
    if (date < start || date > end) return h.div.key(`skip-${i}`).class("skip");
    const dow = weekday(date);
    const marked = strips.find((strip) => strip.lane === 0 && date >= strip.start && date <= strip.end);
    const c =
      marked && (!s.clearPreview || matchesClear(marked.plan, s.clearPreview))
        ? paint(marked.plan.color, s.book.dark)
        : null;
    const occupied = marked || strips.some((strip) => date >= strip.start && date <= strip.end);
    const hint = occupied ? " · Add another plan" : "";
    const selected = coveredRange
      ? date >= coveredRange.start && date <= coveredRange.end
      : date === (picking ? s.editor?.plan[picking] : anchor);
    return h.button
      .key(`day-${date}`)
      .class(
        "date",
        dow === 0 || dow === 6 ? "weekend" : "",
        date === s.now ? "current" : "",
        selected ? "selected" : "",
        s.highlight && open.has(date) ? "free" : "",
        marked ? "marked" : "",
      )
      .attrs({
        "data-date": String(date),
        ...(date === s.now ? { "aria-current": "date" } : {}),
        ...(s.highlight && open.has(date) ? { "aria-description": "Open weekend" } : {}),
        ...(marked ? { "data-cover": String(marked.plan.id) } : {}),
        "aria-label": picking
          ? `Set ${picking} to ${dateLabel(date)}`
          : `Mark ${shortDate(date)}, ${days[dow]}${hint}`,
        tabindex: tab === date ? "0" : "-1",
      })
      .on("click", Msg.Open({ anchor: date, id: 0 }))
      .children(
        h.span
          .class("number")
          .style(c ? { color: c.ink } : {})
          .children(h.b.children(String(parts(date).getUTCDate()))),
      );
  });
  return h.div
    .key(`row-${start}`)
    .class("row", editing ? "editing-row" : "", crowded ? "crowded" : "")
    .style({ minHeight: `var(--held-height, calc(var(--date-h) + ${lanes * 24 + 2}px + var(--extra)))` })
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
          strips.flatMap((strip) => stripView(h, s, row, strip, lanes, cols, editLane)),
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
      monthRows(s.book.year).map(({ label, start, end }, month) => {
        const { strips } = layout(plans, start, end);
        const cells = Array.from({ length: end - start + 1 }, (_, i) => {
          const date = start + i;
          return strips
            .filter((strip) => strip.start <= date && date <= strip.end)
            .sort((a, b) => a.lane - b.lane);
        });
        const overlaps = cells.filter((cell) => cell.length > 1).length;
        return h.button
          .attrs({
            "aria-pressed": s.month === month ? "true" : "false",
            "aria-label": label,
            "aria-description": `${strips.length} plan${strips.length === 1 ? "" : "s"}${overlaps ? `, overlapping on ${overlaps} ${overlaps === 1 ? "day" : "days"}` : ""}`,
          })
          .on("click", Msg.Month({ month }))
          .children(
            h.b.children(label),
            cells.map((cell, i) => {
              const date = start + i;
              const bands = s.clearPreview
                ? cell.filter(({ plan }) => matchesClear(plan, s.clearPreview!))
                : cell;
              return h.i
                .class(
                  cell.length && !bands.length ? "dim" : "",
                  weekday(date) % 6 === 0 ? "weekend" : "",
                  s.highlight && open.has(date) ? "free" : "",
                  s.now === date ? "current" : "",
                )
                .children(
                  (bands.length ? bands : cell)
                    .slice(0, 2)
                    .map(({ plan }) => h.span.style({ background: colors[plan.color].dot })),
                );
            }),
          );
      }),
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
          .children(
            h.b.children(String(examples)),
            ` ${small ? "example" : "example plan"}${examples === 1 ? "" : "s"}`,
          )
      : null,
    h.button
      .key("trigger")
      .class("clear-trigger")
      .disabled(!visible.length)
      .attrs({
        title: `Clear plans from ${year}`,
        ...(visible.length ? { popovertarget: "clear-options" } : {}),
      })
      .children(icon(h, Eraser, 15), "Clear", icon(h, ChevronUp, 14)),
    h.div
      .key("options")
      .class("clear-options")
      .attrs({ id: "clear-options", popover: "auto", role: "group", "aria-label": `Clear from ${year}` })
      // The opening event can arrive after the first focus or hover.
      .on("toggle", ({ open }) => (open ? undefined : reset))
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
  const alert = [s.warning, s.exportFailed && "Couldn’t download the PNG. Try again."]
    .filter(Boolean)
    .join(" ");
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
  const picking = s.editor?.picking;
  const guidance =
    picking && selection
      ? `Choose ${picking} date · ${rangeLabel(selection.start, selection.end)}`
      : pending
        ? `${dateLabel(pending.start)} · ${s.small ? "Tap ✓" : "Press Enter"} to keep without a label`
        : selection
          ? rangeLabel(selection.start, selection.end)
          : s.small
            ? s.warning
              ? "Tap or drag to mark days"
              : `Tap or drag · ${storage}`
            : "Click or drag to mark days · Type to add a label";
  return h.main
    .class(s.small ? "month-view" : "year-view")
    .attr("data-theme", book.dark ? "dark" : "light")
    .onMount(Interactions())
    .children(
      (s.warning ? h.div : h.div.onMount(Store({ book, recovery: recoveryFor(s, book) })))
        .class("planner")
        .children(
          header(h, s),
          alert
            ? h.div
                .key("alert")
                .class("warning", s.warning ? "" : "export-error")
                .attr("role", "alert")
                .onMount(WarningSize())
                .children(alert)
            : null,
          s.small ? miniature(h, s, plans, open) : null,
          h.div
            .key("calendar")
            .class("calendar")
            .children(
              s.small ? h.h3.class("month").children(months[s.month], " ", String(year)) : null,
              picking
                ? h.div
                    .class("pick-date")
                    .children(
                      h.span.attr("aria-live", "polite").children(`Choose ${picking} date`),
                      h.button.on("click", Msg.StopPicking()).children("Cancel"),
                    )
                : null,
              s.small
                ? h.div
                    .class("weekdays")
                    .attr("aria-hidden", "true")
                    .children([...days.slice(1), days[0]].map((label) => h.span.children(label)))
                : null,
              h.section
                .class(
                  "sheet",
                  s.highlight ? "highlight" : "",
                  s.drag ? "dragging" : "",
                  picking ? "picking" : "",
                )
                .attrs({
                  "aria-label": `${year} planner`,
                  "aria-description":
                    "Use arrow keys to navigate dates, Enter to mark a day and Tab to reach plans.",
                })
                .children(rows.map((row) => track(h, s, row, sheetPlans, open))),
            ),
          h.footer.children(
            h.button
              .class("weekends")
              .attrs({
                "aria-pressed": s.highlight ? "true" : "false",
                title: "Highlight weekends with no plans",
              })
              .on("click", Msg.Weekends())
              .children(
                icon(h, Sunrise),
                h.span.children(h.b.children(String(count)), ` open weekend${count === 1 ? "" : "s"}`),
              ),
            h.span
              .class("hint", s.notice?.undo ? "cleared" : "")
              .attrs({ role: "status", "aria-live": s.notice ? "polite" : "off" })
              .children(
                s.notice
                  ? h.span.class("feedback").children(
                      h.span.children(s.notice.text),
                      s.notice.undo
                        ? h.button
                            .attr("aria-label", "Undo clear")
                            .on("focus", Msg.FocusNotice({ focused: true }))
                            .on("blur", Msg.FocusNotice({ focused: false }))
                            .on("click", Msg.Undo())
                            .children("Undo")
                        : null,
                    )
                  : h.span.children(guidance),
                s.clearPreview
                  ? h.span
                      .key(`covered-${s.clearPreview}`)
                      .class("covered")
                      .attr("aria-live", "polite")
                      .onMount(CoveredPlans())
                  : null,
                // Keep tracking hover and keyboard focus while a message is
                // visible. A stationary pointer won't send another event.
                !selection
                  ? h.span
                      .key("inspect")
                      .class("inspect")
                      .attrs({
                        "aria-live": "off",
                        ...(s.notice || s.clearPreview ? { hidden: "" } : {}),
                      })
                  : null,
              ),
            h.div
              .class("manage")
              .children(
                !s.warning && !s.small ? h.span.class("local").children(storage) : null,
                clearMenu(h, year, visible, s.small),
              ),
          ),
          h.span
            .class("announcement")
            .attrs({ "aria-live": "polite", "aria-atomic": "true" })
            .children(s.announcement),
        ),
    );
}
