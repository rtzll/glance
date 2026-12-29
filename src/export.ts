import { Effect, Schema } from "effect";
import { Command } from "effect/ui";
import { HtmlFiles } from "effect/ui/html";
import { days, layout, monthRows, paint, rangeLabel, weekday } from "./calendar";
import { Book } from "./model";

// The poster uses the same month slices, lanes and label boundaries as the
// editor, independent of the screen width or selected month on a phone.
export async function poster({ year, plans, dark }: Book) {
  await document.fonts.ready;
  const rows = monthRows(year).map((row) => ({ ...row, ...layout(plans, row.start, row.end) }));
  const width = 1920,
    left = 118,
    top = 106,
    cw = 57;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Missing canvas context");
  const font = (size: number, weight = 550) => `${weight} ${size}px "Inter Variable", sans-serif`;
  ctx.font = font(17, 650);
  const notes = new Set<string>();
  const lines = rows.map((row) =>
    row.strips.map((strip) => {
      const text = strip.plan.name;
      const space = strip.space * cw - 12;
      if (ctx.measureText(text).width <= space) return text;
      notes.add(`${rangeLabel(strip.plan.start, strip.plan.end)}: ${text}`);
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
  const height = top + rows.reduce((n, row) => n + 38 + row.lanes * 36, 0) + 42 + keyRows * 28;
  const scale = Math.min(2, Math.sqrt(16_000_000 / (width * height)), 16000 / height);
  canvas.width = Math.floor(width * scale);
  canvas.height = Math.floor(height * scale);
  ctx.scale(scale, scale);
  const paper = dark ? "#1b1d22" : "#ffffff",
    ink = dark ? "#eff1f6" : "#181c24";
  const quiet = dark ? "#adb5c4" : "#697383",
    border = dark ? "#363942" : "#dce1e8";
  ctx.fillStyle = paper;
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
  text(String(year), 38, 57, ink, 46, 730);
  text("Glance", 1755, 57, quiet, 24, 630);
  let y = top;
  rows.forEach((row, r) => {
    const h = 38 + row.lanes * 36;
    text(row.label, 40, y + h / 2, ink, 21, 670);
    for (let d = row.start; d <= row.end; d++) {
      const x = left + (d - row.start) * cw;
      ctx.fillStyle = weekday(d) % 6 === 0 ? (dark ? "#272c37" : "#f0f3f9") : paper;
      ctx.fillRect(x, y, cw, h);
      ctx.strokeStyle = border;
      ctx.strokeRect(x + 0.5, y + 0.5, cw, h);
    }
    row.strips.forEach(({ start, end, plan, lane }) => {
      ctx.fillStyle = paint(plan.color, dark).fill;
      ctx.beginPath();
      ctx.roundRect(
        left + (start - row.start) * cw + 2,
        y + (lane ? 34 + lane * 36 : 3),
        (end - start + 1) * cw - 4,
        lane ? 34 : 65,
        7,
      );
      ctx.fill();
    });
    for (let d = row.start; d <= row.end; d++) {
      const x = left + (d - row.start) * cw;
      const strip = row.strips.find((b) => b.start <= d && b.end >= d && !b.lane);
      const color = strip && paint(strip.plan.color, dark).ink;
      text(String(d - row.start + 1), x + 7, y + 18, color || ink, 16, 600);
      text(days[weekday(d)].slice(0, 2), x + 32, y + 18, color || quiet, 12);
    }
    row.strips.forEach(({ start, end, plan, lane, alignEnd }, i) => {
      const x = alignEnd ? left + (end - row.start + 1) * cw - 7 : left + (start - row.start) * cw + 7;
      ctx.textAlign = alignEnd ? "right" : "left";
      text(lines[r][i], x, y + 51 + lane * 36, paint(plan.color, dark).ink, 17, 650);
      ctx.textAlign = "left";
    });
    y += h;
  });
  for (const [i, note] of Array.from(notes).entries()) {
    const column = Math.floor(i / keyRows);
    text(note, 40 + column * columnWidth, y + 28 * ((i % keyRows) + 1), ink, 16, 500, columnWidth - 24);
  }
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("PNG failed")))),
  );
}

export class Export extends Command.Service<Export>()("Glance/Export", {
  args: { book: Book },
  success: Schema.String,
}) {
  static readonly layer = this.toLayer(({ book }) =>
    Effect.gen(function* () {
      const blob = yield* Effect.tryPromise(() => poster(book));
      yield* HtmlFiles.download(new File([blob], `glance-${book.year}.png`, { type: "image/png" }));
      return "PNG downloaded";
    }).pipe(Effect.catchCause(() => Effect.succeed("Couldn’t download the PNG. Try again."))),
  );
}
