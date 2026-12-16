import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { listURL } from "../src/mute/word.js";

test("the X selection menu forwards one phrase and leaves an active form untouched", async (t) => {
	const manifest = JSON.parse(await readFile("src/manifest.json", "utf8"));
	const listeners = {};
	const event = (name) => ({
		addListener(handler) {
			listeners[name] = handler;
		},
	});
	let menu,
		active = false;
	const tabs = [];
	const submissions = [];
	const notices = [];
	const removed = [];
	const chrome = {
		runtime: {
			getManifest: () => manifest,
			onInstalled: event("install"),
			onMessage: event("message"),
			getURL: (path) => `chrome-extension://example/${path}`,
		},
		contextMenus: {
			removeAll: async () => {},
			create(item, callback) {
				menu = item;
				callback();
			},
			onClicked: event("select"),
		},
		tabs: {
			async create(options) {
				tabs.push(options);
				return { id: 92 };
			},
			async get() {
				return { active };
			},
			async remove(id) {
				removed.push(id);
			},
			async sendMessage(id, message) {
				if (message.type === "notice") {
					notices.push({ id, ...message });
					return true;
				}
				assert.equal(id, 92);
				if (message.type === "mute-ready") return true;
				submissions.push(message);
				return { ok: true, message: "confirmed" };
			},
		},
	};
	globalThis.chrome = chrome;
	t.after(() => {
		Reflect.deleteProperty(globalThis, "chrome");
	});
	await import("../src/mute/worker.js");
	await listeners.install();
	assert.deepEqual(menu.contexts, ["selection"]);
	assert.deepEqual(
		menu.documentUrlPatterns,
		manifest.content_scripts[0].matches,
	);
	const selected = { menuItemId: menu.id, selectionText: "  select me  " };
	listeners.select(selected, { id: 11 });
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(tabs, [{ url: listURL, active: false, openerTabId: 11 }]);
	assert.deepEqual(submissions, [{ type: "mute-form", word: "select me" }]);
	assert.deepEqual(removed, [92]);
	assert.equal(notices[0].id, 11);
	assert.equal(notices[0].ok, true);
	active = true;
	listeners.select(selected, { id: 11 });
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(submissions.length, 1);
	assert.equal(removed.length, 1);
	assert.equal(notices[1].ok, false);
	assert.equal(
		listeners.message(
			{ type: "quick-mute", word: "untrusted" },
			{ url: "https://x.com/" },
			assert.fail,
		),
		undefined,
	);
	assert.equal(tabs.length, 2);
});
