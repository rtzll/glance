default:
    @just --list

setup:
    bun install --frozen-lockfile
    bunx playwright install --only-shell chromium webkit

run:
    bun run dev

fmt:
    bunx --bun oxfmt --write .

lint:
    bunx --bun effect-tsgo oxlint --type-aware --deny-warnings .

check:
    bun run check
    bun run test:e2e

build:
    bun run build

previews: build
    node scripts/previews.ts
    cp public/preview.png public/apple-touch-icon.png dist/

dry-run: build
    bun run deploy --dry-run

test:
    bun test

stress seed="23":
    bun run --bun tear test tests/*.tear.ts --seed {{quote(seed)}} --runs 2500
