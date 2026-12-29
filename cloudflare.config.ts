import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "glance",
    compatibilityDate: "2026-12-29",
    domains: ["glance.christianrotzoll.com"],
    workersDev: false,
    previewUrls: false,
    observability: {
      enabled: true,
      redactQueryString: true,
      headSamplingRate: 0.1,
      traces: { enabled: true, headSamplingRate: 0.01 },
    },
  },
});
