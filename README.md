# Glance

**Your entire year on one page.** Drag across dates to sketch a trip, add a second plan inside it and see how many weekends you still have free.

[Open Glance](https://glance.christianrotzoll.com/) · [Run locally](#run-locally)

![Drawing a two-week trip around a weekend in Florence](docs/demo.webp)

## Try it

Glance opens with editable examples. The count beside **Clear** shows how many are untouched. Try dragging the **Italian summer** trip to a different week, then select **Clear → Examples**. Your edited trip stays.

- **Mark dates.** Drag across days to keep a range. A single click previews a day. Type a label, change color, press Enter or tap ✓ to keep it. Escape cancels.
- **Edit in place.** Click a mark to rename or recolor it. Drag the middle to move it, drag either end to resize it, or hold Option/Alt while dragging to copy it.
- **Overlap plans.** Click the date number above a mark to add another plan. Labels can extend into empty space. The color shows the actual dates.
- **Find a free weekend.** Click the open weekend count to highlight Saturday–Sunday pairs with both days free. A weekend belongs to the year of its Saturday.
- **Remove a plan.** Hover over its color and press Delete or Backspace, or click it and use the trash icon. This removes the whole plan, even across months.
- **Clear a group.** Preview the counts by color, then clear untouched examples, one color or all plans. Only dates in the displayed year change. One **Undo** restores the whole group.
- **Export PNG.** Download the whole year with a key for labels that didn't fit.

On a phone, tap a month in the overview. Two bands on a day mean plans overlap. Tap a date or an existing plan, then tap the start or end date below the label. Choose a new date in any week, month or year. You can also drag horizontally across days. Swipe vertically to scroll, or pinch to zoom. On larger touchscreens, the calendar button switches between month and year views.

On your first visit in December, Glance opens next year. **Today** returns to the current date.

Sound starts off. Turn on the speaker and drag slowly from Monday through Sunday. Weekends sound softer, every seventh day gets a warmer tick, and overlapping colors play a chord.

### Keyboard

- Tab through the toolbar to the calendar. The dates share one Tab stop. Use the arrow keys to move between dates and Enter to mark one. In month view, Enter on a month takes you to its dates.
- While editing, Shift+Tab reaches the colors. Space selects a color. Tab returns to the label and reaches the inline actions. Enter in the label saves, even when blank. Escape cancels and returns to the date or plan you started from.
- Tab to a plan and press Left/Right to move it, Alt+Left/Right to adjust its start, Shift+Left/Right to adjust its end, or Delete to remove it.
- Press Enter on **Clear** and use Tab or Up/Down to preview the choices. Escape closes the list. Clearing the last plan puts focus on **Undo**, which stays available while focused.
- ⌘/Ctrl+Z undoes an edit and Shift+⌘/Ctrl+Z redoes it. Both take you back to the year you edited. While typing, these shortcuts edit the text.

If Safari skips buttons, use Option+Tab or enable **Press Tab to highlight each item on a webpage** in Safari’s Advanced settings.

## Where your plans live

Glance saves plans and preferences in `localStorage` for this browser and site address. It doesn't send your calendar to a server, connect to another calendar or sync across devices. Clearing site data removes your plans. You can't import a PNG to restore them.

If you clear plans by mistake, use **Undo**. Glance keeps one recovery copy in the tab’s `sessionStorage` until your next plan edit. You can undo that clear even after reloading the tab. If tab storage is unavailable, reloading loses undo history.

## Run locally

Use Bun 1.5, Node 24 or later and `just`.

```sh
just setup
just run
```

Open [localhost:5187](http://localhost:5187). `just setup` installs the locked packages and the Playwright browser engines. Without `just`, run `bun install --frozen-lockfile` and `bun run dev`.

## Check it

- `just check` runs formatting checks, type-aware linting, TypeScript, unit tests, 100 seeded Tear scenarios, a production build and Playwright in desktop Chromium and emulated mobile WebKit. The scenarios mix editing, range selection, layout changes, cancellation, clearing, year changes, reloads and undo. Chromium also checks touch gestures and forced colors.
- `just stress 42` runs 2,500 scenarios with the given seed. Tear prints a replay command on failure.
- `just fmt` formats the project and `just lint` runs type-aware Oxlint with the Effect rules. `just test` runs the unit tests alone. `just build` writes a static site to `dist/`.
- `just previews` uses Chromium and `img2webp` from libwebp to recreate the share cards, touch icon and silent README loop from sample plans. The loop records real interactions with a drawn pointer.
- `just dry-run` builds the site and checks the Cloudflare deployment locally.

To check a fresh checkout without `just`, install the browser engines once, then run both suites:

```sh
bunx playwright install --only-shell chromium webkit
bun run check
bun run test:e2e
```

To host your own copy, serve `dist/` at the site root. Change the canonical and social URLs in `index.html` and the domain in `cloudflare.config.ts`. Update the expected site URL in `tests/release.e2e.ts` and run `bun run test:e2e tests/release.e2e.ts` before deploying.

## License and credits

[MIT](LICENSE). Built with [Effect UI](https://effect.website/), [Lucide](https://lucide.dev/) icons and [Inter](https://rsms.me/inter/) served locally. The build includes their license notices in `dist/licenses.txt`. The optional marker sounds use the same pentatonic scale as [Token Split](https://github.com/rtzll/token-split).
