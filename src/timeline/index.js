import { removeFollower, stopRemoval } from "../cleanup/remove-profile.js";
import { visibleProfile } from "../cleanup/visible.js";
import { ACCOUNT_EVENT, profile } from "../filters/accounts.js";
import { compile, reasonsFor } from "../filters/rules.js";
import { muteOnX } from "../mute/form.js";
import { listURL } from "../mute/word.js";
import { linkHandle, POST, postInfo } from "./post.js";
import { draw, notice } from "./ui.js";

const profiles = new Map();
const revealed = new Set();
const pending = new Set();
const viewerLink = '[data-testid="AppTabBar_Profile_Link"]';
let settings;
let viewer;
let active = false;
let scheduled = false;

function refresh(article) {
	if (!article.isConnected) return;
	const post = active && postInfo(article, settings.postWords.length);
	if (!post) {
		draw(article, null);
		return;
	}
	const user = profiles.get(post.handle);
	const reasons = reasonsFor({ ...post, user, viewer }, settings);
	const state = {
		...post,
		user,
		reasons,
		showStats: settings.badges && user,
		revealed: revealed.has(post.key),
	};
	draw(article, state, () => {
		if (revealed.has(post.key)) revealed.delete(post.key);
		else {
			if (revealed.size >= 500) revealed.delete(revealed.values().next().value);
			revealed.add(post.key);
		}
		refresh(article);
	});
}

function flush() {
	scheduled = false;
	let remaining = 20;
	for (const article of pending) {
		pending.delete(article);
		refresh(article);
		if (--remaining === 0) break;
	}
	schedule();
}

function schedule() {
	if (!scheduled && pending.size) {
		scheduled = true;
		requestAnimationFrame(flush);
	}
}

function queueAll() {
	if (!active) return;
	for (const article of document.querySelectorAll(POST)) pending.add(article);
	schedule();
}

// The event is page-controlled. Parse it as untrusted data for local display
// only, with no route from this event to storage or account actions.
document.addEventListener(ACCOUNT_EVENT, (event) => {
	if (typeof event.detail !== "string" || event.detail.length > 2000000) return;
	try {
		const records = JSON.parse(event.detail);
		if (!Array.isArray(records)) return;
		for (const record of records.slice(0, 1000)) {
			const user = profile(record);
			if (!user) continue;
			const previous = profiles.get(user.handle);
			if (previous) {
				for (const key of Object.keys(user)) user[key] ??= previous[key];
				profiles.delete(user.handle);
			}
			profiles.set(user.handle, user);
			if (profiles.size > 3000) profiles.delete(profiles.keys().next().value);
		}
		queueAll();
	} catch (error) {
		console.warn("XFun rejected invalid profile data.", error.name);
	}
});

const observer = new MutationObserver((records) => {
	if (!active) return;
	const current = linkHandle(document.querySelector(viewerLink));
	if (current !== viewer) {
		if (viewer && current) profiles.clear();
		viewer = current;
		queueAll();
	}
	for (const record of records) {
		const target =
			record.target.nodeType === Node.ELEMENT_NODE
				? record.target
				: record.target.parentElement;
		const article = target?.closest(POST);
		if (article) pending.add(article);
		for (const node of record.addedNodes) {
			if (node.nodeType !== Node.ELEMENT_NODE) continue;
			if (node.matches(POST)) pending.add(node);
			for (const child of node.querySelectorAll(POST)) pending.add(child);
		}
	}
	schedule();
});
observer.observe(document, {
	childList: true,
	subtree: true,
	characterData: true,
	attributes: true,
	attributeFilter: ["href", "data-testid"],
});

function update(source) {
	settings = compile(source);
	active = Boolean(
		settings.enabled &&
			(settings.minDays ||
				settings.minFollowers ||
				settings.maxRatio ||
				settings.profileWords.length ||
				settings.postWords.length ||
				settings.badges),
	);
	revealed.clear();
	if (active) {
		viewer = linkHandle(document.querySelector(viewerLink));
		queueAll();
	} else {
		for (const row of document.querySelectorAll(".xfun-row")) {
			const article = row.closest(POST);
			if (article) pending.add(article);
		}
		schedule();
	}
}

chrome.storage.onChanged.addListener((changes, area) => {
	if (area === "local" && changes.settings) update(changes.settings.newValue);
});
(async () => {
	try {
		const data = await chrome.storage.local.get("settings");
		if (!settings) update(data.settings);
	} catch (error) {
		console.error("XFun could not load filters.", error.message);
	}
})();

chrome.runtime.onMessage.addListener((message, sender, respond) => {
	if (sender.id !== chrome.runtime.id) return;
	switch (message.type) {
		case "cleanup-remove-follower":
			if (sender.url !== chrome.runtime.getURL("cleanup.html")) return;
			void (async () => {
				try {
					respond({ result: await removeFollower(message) });
				} catch (error) {
					respond({ error: error.message });
				}
			})();
			return true;
		case "cleanup-stop-removal":
			if (sender.url === chrome.runtime.getURL("cleanup.html")) stopRemoval();
			break;
		case "cleanup-view":
			respond(visibleProfile(message));
			break;
		case "status":
			respond({ hidden: document.querySelectorAll(".xfun-collapsed").length });
			break;
		case "notice":
			notice(message.message, message.ok);
			respond(true);
			break;
		case "mute-ready":
			respond(location.origin + location.pathname === listURL);
			break;
		case "mute-form":
			(async () => {
				try {
					respond(await muteOnX(message.word));
				} catch (error) {
					console.error("XFun mute failed.", error.message);
					respond({ ok: false, message: "Check X’s mute form." });
				}
			})();
			return true;
	}
});
