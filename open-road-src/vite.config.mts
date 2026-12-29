import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";

/* Builds the endless driving game into /open-road/. Paths are relative, so the
   folder works at any address. */
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

const SITE = here("..");
const TYPES: Record<string, string> = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png", ".woff2": "font/woff2" };

export default defineConfig({
  // While developing, show the website's own images, fonts and pages too.
  plugins: [{
    name: "site-files",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = decodeURIComponent((req.url || "/").split("?")[0]); if (url === "/" || url.includes("..")) return next();
        let f = join(SITE, normalize(url)); if (existsSync(f) && statSync(f).isDirectory()) f = join(f, "index.html");
        const type = TYPES[extname(f)]; if (!type || url.startsWith("/src/") || url.startsWith("/node_modules/") || url.startsWith("/@") || !existsSync(f)) return next();
        res.setHeader("Content-Type", type); res.end(readFileSync(f));
      });
    },
  }],
  root: here("."),
  base: "./",
  publicDir: false,
  build: {
    outDir: here("../open-road"),
    emptyOutDir: true,
    target: "es2020",
    modulePreload: { polyfill: false },
    chunkSizeWarningLimit: 900,
  },
});
