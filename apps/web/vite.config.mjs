import { readFile } from "node:fs/promises";
import { defineConfig } from "vite";
import development from "./src/network/development.json" with { type: "json" };

const { sandbox } = development;

export default defineConfig(({ mode }) => {
  if (mode !== "sandbox" && mode !== "mainnet") {
    const proxy = {
      "/api/team": {
        target: "http://127.0.0.1:8552",
        configure(server) {
          server.on("proxyReq", (request) => request.removeHeader("cookie"));
        },
      },
    };
    return { server: { proxy }, preview: { proxy } };
  }
  return {
    envDir: mode === "mainnet" ? false : undefined,
    publicDir: false,
    build: { outDir: "node_modules/.payfold-" + mode, emptyOutDir: true },
    preview: { host: "127.0.0.1", port: sandbox.webPort, strictPort: true },
    plugins: [
      {
        name: "sandbox-public-assets",
        async generateBundle() {
          for (const fileName of ["fold-art.svg", "react-bits-license.txt"]) {
            const source = await readFile(
              new URL(`./public/${fileName}`, import.meta.url),
            );
            this.emitFile({ type: "asset", fileName, source });
          }
        },
      },
    ],
  };
});
