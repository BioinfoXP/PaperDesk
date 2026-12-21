import { build } from "electron-builder";
import path from "node:path";
import fs from "node:fs";
const version = JSON.parse(fs.readFileSync("package.json", "utf8")).version;
// Reuse the installed Electron runtime; packaging itself needs no extra downloads.
await build({
  config: {
    electronDist: path.resolve("node_modules/electron/dist"),
    directories: { output: `.build/v${version}` },
    publish: null,
  },
  publish: "never",
  win: ["dir"],
});
// Copy build output over the application files; never clear a live data directory.
fs.mkdirSync(path.resolve(`release/v${version}`), { recursive: true });
fs.cpSync(path.resolve(`.build/v${version}/win-unpacked`), path.resolve(`release/v${version}/win-unpacked`), { recursive: true });
