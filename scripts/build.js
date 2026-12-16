import { mkdir, readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";
import { zipSync } from "fflate";

const manifest = JSON.parse(await readFile("src/manifest.json", "utf8"));
const pkg = JSON.parse(await readFile("package.json", "utf8"));
if (manifest.version !== pkg.version) throw new Error("Version mismatch");

const assets = {
	"manifest.json": "src/manifest.json",
	"cleanup.html": "src/cleanup/panel.html",
	"cleanup.css": "src/cleanup/panel.css",
	"popup.html": "src/popup/popup.html",
	"popup.css": "src/popup/popup.css",
	"timeline.css": "src/timeline/timeline.css",
};
for (const icon of Object.values(manifest.icons)) assets[icon] = `src/${icon}`;
const files = {};
for (const [name, path] of Object.entries(assets))
	files[name] = await readFile(path);

const result = await build({
	entryPoints: {
		worker: "src/mute/worker.js",
		timeline: "src/timeline/index.js",
		observe: "src/timeline/observe.js",
		cleanup: "src/cleanup/panel.js",
		popup: "src/popup/popup.js",
	},
	bundle: true,
	write: false,
	outdir: "dist/xfun",
	format: "iife",
	target: `chrome${manifest.minimum_chrome_version}`,
	legalComments: "none",
});
for (const file of result.outputFiles)
	files[file.path.split(/[\\/]/).pop()] = file.contents;

await mkdir("dist/xfun/icons", { recursive: true });
for (const [name, data] of Object.entries(files))
	await writeFile(`dist/xfun/${name}`, data);
await writeFile(
	`dist/xfun-${manifest.version}.zip`,
	zipSync(files, { mtime: new Date(2025, 0, 1) }),
);
console.log(
	`Load dist/xfun unpacked or extract dist/xfun-${manifest.version}.zip`,
);
