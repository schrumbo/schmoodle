import esbuild from "esbuild";
import sveltePlugin from "esbuild-svelte";
import { copyFile, rename } from "node:fs/promises";
import { existsSync } from "node:fs";

const production = process.argv[2] === "production";

const obsidianLayout = {
  name: "obsidian-layout",
  setup(build) {
    build.onEnd(async (result) => {
      if (result.errors.length > 0) return;
      if (existsSync("dist/main.css")) await rename("dist/main.css", "dist/styles.css");
      await copyFile("manifest.json", "dist/manifest.json");
    });
  },
};

const context = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  outdir: "dist",
  format: "cjs",
  platform: "browser",
  target: "es2022",
  external: ["obsidian", "electron", "@codemirror/*", "@lezer/*"],
  conditions: ["svelte", "browser"],
  mainFields: ["svelte", "browser", "module", "main"],
  minify: production,
  sourcemap: production ? false : "inline",
  logLevel: "warning",
  plugins: [
    sveltePlugin({ compilerOptions: { css: "external", dev: !production } }),
    obsidianLayout,
  ],
});

if (production) {
  await context.rebuild();
  await context.dispose();
} else {
  await context.watch();
}
