import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

const policy = readFileSync("public/_headers", "utf8").match(/Content-Security-Policy: (.+)/)![1];

export default defineConfig({
  build: { license: { fileName: "licenses.txt" } },
  preview: { headers: { "Content-Security-Policy": policy } },
});
