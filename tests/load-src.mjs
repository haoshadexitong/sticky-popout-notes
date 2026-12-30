import * as fs from "fs";
import * as path from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { buildSync } from "esbuild";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const CACHE_DIR = path.join(__dirname, ".cache");

export function loadTsModule(relativeSrcPath) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const entry = path.join(ROOT_DIR, relativeSrcPath);
  const safeName = relativeSrcPath.replace(/[\\/]/g, "__").replace(/\.ts$/, ".mjs");
  const outFile = path.join(CACHE_DIR, safeName);

  buildSync({
    entryPoints: [entry],
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node20",
    external: ["obsidian"],
    outfile: outFile
  });

  return import(`${pathToFileURL(outFile).href}?t=${Date.now()}`);
}

export { ROOT_DIR };
