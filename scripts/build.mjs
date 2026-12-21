import { build } from "vite";
import { build as bundle } from "esbuild";
import fs from "node:fs";
await bundle({
  entryPoints: ["vendor/siwc/index.ts"],
  outfile: "electron/vendor/siwc.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  packages: "external",
  target: "node22",
});
fs.mkdirSync("electron/vendor", { recursive: true });

await build();
