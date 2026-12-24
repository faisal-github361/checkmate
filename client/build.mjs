// بناء الواجهة بـ Bun: حزمة JS واحدة + CSS (Tailwind) + ملف WASM لمحرك
// Stockfish، كلها بأسماء مهشّرة تحت client/dist/assets، ثم توليد index.html
// من القالب بروابط الحزم الفعلية.

import tailwind from "bun-plugin-tailwind";
import { rmSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const root = join(import.meta.dir, "..");
const outdir = join(root, "client", "dist");

rmSync(outdir, { recursive: true, force: true });

const result = await Bun.build({
  entrypoints: [join(root, "client", "src", "main.tsx")],
  outdir,
  target: "browser",
  minify: true,
  sourcemap: "none",
  define: { "process.env.NODE_ENV": '"production"' },
  naming: {
    entry: "assets/[name]-[hash].[ext]",
    chunk: "assets/[name]-[hash].[ext]",
    asset: "assets/[name]-[hash].[ext]",
  },
  plugins: [tailwind],
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

const js = result.outputs.find((o) => o.kind === "entry-point" && o.path.endsWith(".js"));
const css = result.outputs.find((o) => o.path.endsWith(".css"));
if (!js) {
  console.error("build produced no JS entry");
  process.exit(1);
}

const tags = [
  css ? `<link rel="stylesheet" href="/assets/${basename(css.path)}" />` : "",
  `<script type="module" src="/assets/${basename(js.path)}"></script>`,
]
  .filter(Boolean)
  .join("\n    ");

const template = readFileSync(join(root, "client", "index.html"), "utf8");
writeFileSync(join(outdir, "index.html"), template.replace("<!--ENTRY-->", tags));

for (const output of result.outputs) {
  console.log(`built ${output.path.replace(`${root}/`, "")} (${(output.size / 1024).toFixed(0)} KB)`);
}
