import { build } from "esbuild";
import { cp, mkdir, rm } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const outdir = path.join(root, "dist");

await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });

const options = {
  bundle: true,
  target: "chrome120",
  platform: "browser",
  define: { process: "undefined" },
  minify: true,
  outdir,
  sourcemap: false,
  logLevel: "info"
};
await build({
  ...options,
  format: "esm",
  entryPoints: {
    "background/service-worker": "src/background/service-worker.ts",
    "popup/popup": "src/popup/popup.ts",
    "preview/preview": "src/preview/preview.ts",
    "preview/optimizer-worker": "src/preview/optimizer-worker.ts"
  }
});
// Both scripts are injected as classic scripts into the same isolated world.
// Without a function scope their minified top-level names overwrite each other.
await build({
  ...options,
  format: "iife",
  entryPoints: {
    "page/page-agent": "src/page/page-agent.ts",
    "editor/editor": "src/editor/editor-controller.ts"
  }
});


await mkdir(path.join(outdir, "licenses"), { recursive: true });

await Promise.all([
  cp("manifest.json", path.join(outdir, "manifest.json")),
  cp("_locales", path.join(outdir, "_locales"), { recursive: true }),
  cp("icons", path.join(outdir, "icons"), { recursive: true }),
  cp("assets/fonts", path.join(outdir, "fonts"), { recursive: true }),
  cp("assets/core-js-LICENSE.txt", path.join(outdir, "licenses/core-js-mit.txt")),
  cp("src/popup/popup.html", path.join(outdir, "popup/popup.html")),
  cp("src/popup/popup.css", path.join(outdir, "popup/popup.css")),
  cp("src/preview/preview.html", path.join(outdir, "preview/preview.html")),
  cp("src/preview/preview.css", path.join(outdir, "preview/preview.css")),
  mkdir(path.join(outdir, "licenses"), { recursive: true }).then(() =>
    Promise.all([
      cp("node_modules/pdfjs-dist/LICENSE", path.join(outdir, "licenses/pdfjs-apache-2.0.txt")),
      cp("node_modules/pdf-lib/LICENSE.md", path.join(outdir, "licenses/pdf-lib-mit.txt"))
    ])
  )
]);
