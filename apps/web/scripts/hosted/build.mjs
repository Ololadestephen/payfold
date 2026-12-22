import { build } from "vite";
import { rolldown } from "rolldown";
import { mkdtemp, copyFile } from "node:fs/promises";
import { resolve } from "node:path";
const target = await mkdtemp(resolve("node_modules/.payfold-fly-"));
await build({
  configFile: false,
  envDir: false,
  root: "src/hosted",
  publicDir: false,
  build: {
    outDir: target + "/site",
    rollupOptions: { input: resolve("src/hosted/pilot.html") },
  },
});
const server = await rolldown({
  input: "scripts/hosted/start.mjs",
  platform: "node",
});
await server.write({
  file: target + "/server.mjs",
  format: "esm",
  codeSplitting: false,
});
await server.close();
for (const file of ["fly.toml", "Dockerfile"])
  await copyFile("scripts/hosted/" + file, target + "/" + file);
console.log("Pilot directory", target);
