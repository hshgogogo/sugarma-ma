// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - tanstackStart, viteReact, tailwindcss, tsConfigPaths, cloudflare (build-only),
//     componentTagger (dev-only), VITE_* env injection, @ path alias, React/TanStack dedupe,
//     error logger, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... } }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

const semiNoExternal = [/@douyinfe\/semi-/, "date-fns", "date-fns-tz"];

export default defineConfig({
  vite: {
    server: {
      proxy: {
        '/api': {
          target: 'http://localhost:4000',
          changeOrigin: true,
        },
      },
    },
    optimizeDeps: {
      include: [
        "@douyinfe/semi-ui",
        "@douyinfe/semi-icons",
        "@douyinfe/semi-foundation",
        "date-fns-tz",
      ],
    },
    ssr: {
      noExternal: semiNoExternal,
    },
    plugins: [
      {
        name: "semi-ssr-fix",
        enforce: "pre",
        resolveId(source, importer, options) {
          if (!options.ssr) return null;

          // Fix date-fns v2-style deep imports from Semi Foundation
          if (source.startsWith("date-fns/") && source.endsWith("/index.js")) {
            const mapped = source.replace(/\/index\.js$/, "");
            return this.resolve(mapped, importer, { ...options, skipSelf: true });
          }
          return null;
        },
      },
      {
        name: "date-fns-tz-cjs-interop",
        enforce: "pre",
        resolveId(source, importer, options) {
          if (!options.ssr) return null;
          // Intercept bare "date-fns-tz" import and resolve to a virtual module
          if (source === "date-fns-tz") {
            return "\0virtual:date-fns-tz";
          }
          return null;
        },
        load(id, options) {
          if (!options?.ssr) return null;
          if (id === "\0virtual:date-fns-tz") {
            // Provide ESM wrapper for the CJS date-fns-tz package
            return `
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const mod = require("date-fns-tz");
export const format = mod.format;
export const formatInTimeZone = mod.formatInTimeZone;
export const getTimezoneOffset = mod.getTimezoneOffset;
export const toDate = mod.toDate;
export const utcToZonedTime = mod.utcToZonedTime;
export const zonedTimeToUtc = mod.zonedTimeToUtc;
export default mod;
`;
          }
          return null;
        },
      },
    ],
  },
});
