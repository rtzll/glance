import { Data, Effect, Schema } from "effect";
import { Command } from "effect/ui";
import { HtmlFiles } from "effect/ui/html";
import { layout, monthRows, openWeekends, paint, rangeLabel, shortDate, weekday } from "./calendar";
import { Book } from "./model";

// The poster uses the same month slices, lanes and label boundaries as the
// editor, independent of the screen width or selected month on a phone.
export async function poster({ year, plans, dark }: Book, now: number, highlight: boolean) {
  // Read the same theme as the grid before an async wait can change it.
  const style = getComputedStyle(document.querySelector("main")!);
  const color = (name: string) => style.getPropertyValue(`--${name}`).trim();
  const page = color("page"),
    paper = color("paper"),
    border = color("rule");
  const ink = color("ink"),
    quiet = color("muted"),
    dateInk = color("text");
  const weekend = color("weekend"),
    weekendDate = color("weekend-date"),
    today = color("today");
  const free = color("free"),
    freeInk = color("free-ink"),
    freeRule = color("free-rule");
  const family = style.fontFamily;
  await document.fonts.ready;
  const open = highlight ? openWeekends(year, now, plans) : new Set<number>();
  const rows = monthRows(year).map((row) => ({ ...row, ...layout(plans, row.start, row.end) }));
  const width = 1920,
    left = 118,
    top = 106,
    cw = 57;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Missing canvas context");
  const font = (size: number, weight = 550) => `${weight} ${size}px ${family}`;
  ctx.font = font(17, 650);
  const notes = new Set<string>();
  const lines = rows.map((row) =>
    row.strips.map((strip) => {
      const text = strip.plan.name;
      const space = strip.space * cw - 12;
      if (ctx.measureText(text).width <= space) return text;
      const { start, end } = strip.plan;
      notes.add(`${start === end ? shortDate(start) : rangeLabel(start, end)}: ${text}`);
      const chars = Array.from(text);
      while (chars.length && ctx.measureText(chars.join("") + "…").width > space) chars.pop();
      return chars.join("") + "…";
    }),
  );
  // A single, tall key can force the entire poster to scale down. Fill
  // columns in date order, leaving room for the widest entry and a gutter.
  ctx.font = font(16, 500);
  const keyWidth = width - 80;
  let widest = 0;
  for (const note of notes) widest = Math.max(widest, ctx.measureText(note).width);
  const columns = Math.max(
    1,
    Math.min(Math.floor(notes.size / 6), Math.floor((keyWidth + 24) / (widest + 24))),
  );
  const keyRows = Math.ceil(notes.size / columns);
  const columnWidth = (keyWidth + 24) / columns;
  const gridHeight = rows.reduce((n, row) => n + 38 + row.lanes * 36, 0);
  const height = top + gridHeight + 42 + keyRows * 28;
  const scale = Math.min(2, Math.sqrt(16_000_000 / (width * height)), 16000 / height);
  canvas.width = Math.floor(width * scale);
  canvas.height = Math.floor(height * scale);
  ctx.scale(scale, scale);
  ctx.fillStyle = page;
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = "middle";
  const text = (
    value: string,
    x: number,
    y: number,
    color: string,
    size: number,
    weight = 550,
    max = width,
  ) => {
    ctx.fillStyle = color;
    ctx.font = font(size, weight);
    ctx.fillText(value, x, y, max);
  };
  const hatch = (x: number, y: number, h: number, kind: "skip" | "free") => {
    const skip = kind === "skip";
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, cw, h);
    ctx.clip();
    ctx.fillStyle = skip ? page : free;
    ctx.globalAlpha = skip ? 0.6 : 0.45;
    ctx.fillRect(x, y, cw, h);
    ctx.globalAlpha = skip ? 0.6 : 1;
    ctx.strokeStyle = skip ? border : free;
    ctx.beginPath();
    for (let i = 0; i < cw + h; i += skip ? 8.5 : 10) {
      ctx.moveTo(x + i, y);
      ctx.lineTo(x + i - h, y + h);
    }
    ctx.stroke();
    ctx.restore();
  };
  text(String(year), 38, 57, ink, 46, 730);
  ctx.textAlign = "right";
  text("Glance", width - 38, 57, quiet, 24, 630);
  ctx.textAlign = "left";
  const margin = width - left - 31 * cw;
  const grid = new Path2D();
  grid.roundRect(margin, top, width - 2 * margin, gridHeight, 20);
  ctx.save();
  ctx.clip(grid);
  ctx.fillStyle = paper;
  ctx.fill(grid);
  let y = top;
  rows.forEach((row, r) => {
    const h = 38 + row.lanes * 36;
    text(row.label, margin + 18, y + h / 2, ink, 20, 630);
    for (let d = row.start; d < row.start + 31; d++) {
      const x = left + (d - row.start) * cw;
      if (d > row.end) {
        hatch(x, y, h, "skip");
      } else if (open.has(d)) {
        hatch(x, y, h, "free");
        ctx.fillStyle = freeRule;
        ctx.fillRect(x, y + h - 4, cw, 4);
      } else if (weekday(d) % 6 === 0) {
        ctx.fillStyle = weekend;
        ctx.fillRect(x, y, cw, h);
      }
      ctx.fillStyle = border;
      ctx.fillRect(x, y, 1, h);
    }
    ctx.fillRect(margin, y, width - 2 * margin, 1);
    row.strips.forEach(({ start, end, plan, lane }) => {
      ctx.fillStyle = paint(plan.color, dark).fill;
      const continues = plan.start < start,
        more = plan.end > end;
      const x = left + (start - row.start) * cw + (continues ? 0 : 2);
      const right = left + (end - row.start + 1) * cw - (more ? 0 : 2);
      ctx.beginPath();
      ctx.roundRect(x, y + (lane ? 36 + lane * 36 : 3), right - x, lane ? 35 : 68, [
        continues ? 0 : 8,
        more ? 0 : 8,
        more ? 0 : 8,
        continues ? 0 : 8,
      ]);
      ctx.fill();
    });
    ctx.textAlign = "center";
    for (let d = row.start; d <= row.end; d++) {
      const x = left + (d - row.start + 0.5) * cw;
      const strip = row.strips.find((b) => b.start <= d && b.end >= d && !b.lane);
      let tint = weekday(d) % 6 === 0 ? weekendDate : dateInk;
      if (strip) tint = paint(strip.plan.color, dark).ink;
      if (open.has(d)) tint = freeInk;
      if (d === now) {
        ctx.fillStyle = today;
        ctx.beginPath();
        ctx.arc(x, y + 18, 14, 0, 2 * Math.PI);
        ctx.fill();
        tint = "#fff";
      }
      text(String(d - row.start + 1), x, y + 18, tint, 17);
    }
    row.strips.forEach(({ start, end, plan, lane, alignEnd }, i) => {
      const x = alignEnd ? left + (end - row.start + 1) * cw - 7 : left + (start - row.start) * cw + 7;
      ctx.textAlign = alignEnd ? "right" : "left";
      const line = lines[r]?.[i];
      if (line === undefined) throw new Error("Missing plan label");
      text(line, x, y + 53 + lane * 36, paint(plan.color, dark).ink, 17, 650);
    });
    ctx.textAlign = "left";
    y += h;
  });
  ctx.restore();
  ctx.strokeStyle = border;
  ctx.stroke(grid);
  for (const [i, note] of Array.from(notes).entries()) {
    const column = Math.floor(i / keyRows);
    text(note, 40 + column * columnWidth, y + 28 * ((i % keyRows) + 1), ink, 16, 500, columnWidth - 24);
  }
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("PNG failed")))),
  );
}

class PosterError extends Data.TaggedError("PosterError")<{ cause: unknown }> {}

export class Export extends Command.Service<Export>()("Glance/Export", {
  args: { book: Book, now: Schema.Int, highlight: Schema.Boolean },
  success: Schema.Boolean,
}) {
  static readonly layer = this.toLayer(({ book, now, highlight }) =>
    Effect.gen(function* () {
      const blob = yield* Effect.tryPromise({
        try: () => poster(book, now, highlight),
        catch: (cause) => new PosterError({ cause }),
      });
      yield* HtmlFiles.download(new File([blob], `glance-${book.year}.png`, { type: "image/png" }));
      return true;
    }).pipe(Effect.catchCause(() => Effect.succeed(false))),
  );
}
