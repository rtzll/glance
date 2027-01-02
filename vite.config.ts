import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";

const policy = "Content-Security-Policy";

// During a rollout, the HTML and a subsequent script request can reach
// different Worker versions. Ship everything needed to start in one response.
const planner: Plugin = {
  name: "inline-planner",
  apply: "build",
  generateBundle: {
    order: "post",
    handler(_, bundle) {
      const page = bundle["index.html"];
      const scripts = Object.values(bundle).filter((file) => file.type === "chunk");
      const [entry] = scripts;
      if (
        page?.type !== "asset" ||
        typeof page.source !== "string" ||
        scripts.length !== 1 ||
        !entry?.isEntry ||
        entry.imports.length ||
        entry.dynamicImports.length
      )
        return this.error("Expected one self-contained planner module");

      const tag = /<script type="module"[^>]* src="([^"]+)"><\/script>/;
      if (
        page.source.match(tag)?.[1] !== `/${entry.fileName}` ||
        !page.source.includes("</body>") ||
        /<\/script|<!--/i.test(entry.code)
      )
        this.error("Cannot safely inline the planner module");

      // Put the loading status before the large module for slow connections.
      // Keep Vite's output file for pages loaded just before the switch.
      page.source = page.source
        .replace(tag, "")
        .replace("</body>", () => `<script type="module">${entry.code}</script></body>`);

      const hash = createHash("sha256").update(entry.code).digest("base64");
      const headers = readFileSync("public/_headers", "utf8");
      if (!headers.includes(`${policy}:`)) this.error("Missing script policy");
      this.emitFile({
        type: "asset",
        fileName: "_headers",
        source: headers.replace(`${policy}:`, `${policy}: script-src 'sha256-${hash}';`),
      });
    },
  },
};

export default defineConfig(({ isPreview }) => ({
  plugins: [planner],
  build: { license: { fileName: "licenses.txt" } },
  preview: {
    headers: isPreview
      ? { [policy]: readFileSync("dist/_headers", "utf8").match(/Content-Security-Policy: (.+)/)![1] }
      : {},
  },
}));
