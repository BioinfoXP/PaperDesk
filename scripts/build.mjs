import { build } from "vite";
import { build as bundle } from "esbuild";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

for (const name of fs.readdirSync("electron")) {
  if (!name.endsWith(".cjs") && !name.endsWith(".js")) continue;
  execFileSync(process.execPath, ["--check", path.join("electron", name)], {
    stdio: "inherit",
  });
}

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
