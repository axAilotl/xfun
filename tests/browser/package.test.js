import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { unzipSync } from "fflate";

test("ZIP contains exactly the loadable build, with correctly sized Chrome icons", async () => {
	const { version } = JSON.parse(await readFile("package.json", "utf8"));
	const files = unzipSync(await readFile(`dist/xfun-${version}.zip`));
	const manifest = JSON.parse(new TextDecoder().decode(files["manifest.json"]));
	assert.equal(manifest.manifest_version, 3);
	assert.deepEqual(manifest.permissions, [
		"storage",
		"contextMenus",
		"sidePanel",
	]);
	const entries = [
		"manifest.json",
		manifest.action.default_popup,
		manifest.background.service_worker,
		manifest.side_panel.default_path,
		"cleanup.js",
		"cleanup.css",
		"popup.css",
		"popup.js",
		...Object.values(manifest.icons),
		...manifest.content_scripts.flatMap((script) => [
			...script.js,
			...(script.css ?? []),
		]),
	];
	assert.deepEqual(Object.keys(files).sort(), entries.sort());
	for (const entry of entries)
		assert.deepEqual(
			Buffer.from(files[entry]),
			await readFile(`dist/xfun/${entry}`),
		);
	for (const [size, path] of Object.entries(manifest.icons)) {
		const icon = Buffer.from(files[path]);
		assert.equal(icon.readUInt32BE(16), Number(size));
		assert.equal(icon.readUInt32BE(20), Number(size));
	}
});
