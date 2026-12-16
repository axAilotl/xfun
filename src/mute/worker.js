import { listURL, normalizeWord } from "./word.js";

const menuId = "mute-on-x";
chrome.runtime.onInstalled.addListener(async () => {
	try {
		await chrome.contextMenus.removeAll();
		chrome.contextMenus.create(
			{
				id: menuId,
				title: "Mute “%s” on X",
				contexts: ["selection"],
				documentUrlPatterns:
					chrome.runtime.getManifest().content_scripts[0].matches,
			},
			() => {
				if (chrome.runtime.lastError)
					console.error("XFun menu:", chrome.runtime.lastError.message);
			},
		);
	} catch (error) {
		console.error("XFun menu:", error.message);
	}
});

async function showResult(tabId, result) {
	try {
		await chrome.tabs.sendMessage(tabId, {
			type: "notice",
			message: result.message,
			ok: result.ok,
		});
	} catch (error) {
		// The original tab may have navigated away from X.
		console.warn("XFun could not display the timeline notice:", error.message);
	}
}

async function submit(tabId, word) {
	const deadline = Date.now() + 10000;
	// Wait for a receiver separately so we send the write request exactly once.
	while (Date.now() < deadline) {
		try {
			const ready = await chrome.tabs.sendMessage(tabId, {
				type: "mute-ready",
			});
			if (!ready) break;
			if ((await chrome.tabs.get(tabId)).active)
				return { ok: false, message: "Finish muting in the X tab." };
			return chrome.tabs.sendMessage(tabId, { type: "mute-form", word });
		} catch (error) {
			if (!error.message.includes("Receiving end does not exist")) throw error;
			await new Promise((resolve) => setTimeout(resolve, 150));
		}
	}
	return {
		ok: false,
		message: "Couldn’t load X’s mute list. Check that you’re signed in.",
	};
}

async function quickMute(value, sourceId) {
	const word = normalizeWord(value);
	if (!word)
		return {
			ok: false,
			message: "Choose a single word or phrase up to 140 characters.",
		};
	const tab = await chrome.tabs.create({
		url: listURL,
		active: false,
		openerTabId: sourceId,
	});
	const result = await submit(tab.id, word);
	if (result?.ok && !result.keepOpen) {
		// Never close a tab the user has taken over or navigated elsewhere.
		try {
			const current = await chrome.tabs.get(tab.id);
			if (
				!current.active &&
				(await chrome.tabs.sendMessage(tab.id, { type: "mute-ready" }))
			) {
				await chrome.tabs.remove(tab.id);
			}
		} catch (error) {
			console.warn("XFun left the mute tab alone:", error.message);
		}
	}
	return (
		result ?? {
			ok: false,
			message: "Couldn’t confirm the mute. Check the X tab.",
		}
	);
}

async function run(value, sourceId) {
	let result;
	try {
		result = await quickMute(value, sourceId);
	} catch (error) {
		console.warn("XFun mute:", error.message);
		result = {
			ok: false,
			message: "Mute interrupted. Check your X muted words.",
		};
	}
	await showResult(sourceId, result);
	return result;
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
	if (info.menuItemId === menuId && tab?.id)
		void run(info.selectionText, tab.id);
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
	if (
		message?.type !== "quick-mute" ||
		sender.url !== chrome.runtime.getURL("popup.html")
	)
		return;
	(async () => {
		try {
			const [tab] = await chrome.tabs.query({
				active: true,
				currentWindow: true,
			});
			respond(await run(message.word, tab.id));
		} catch (error) {
			console.error("XFun could not start quick mute:", error.message);
			respond({ ok: false, message: "Open X and try again." });
		}
	})();
	return true;
});
