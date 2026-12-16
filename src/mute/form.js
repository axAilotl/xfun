import { addPath, listURL, normalizeWord } from "./word.js";

function waitFor(check, timeout) {
	return new Promise((resolve, reject) => {
		const observer = new MutationObserver(inspect);
		const timer = setTimeout(() => {
			observer.disconnect();
			reject(new Error("X did not show the expected control."));
		}, timeout);
		function inspect() {
			const result = check();
			if (!result) return;
			observer.disconnect();
			clearTimeout(timer);
			resolve(result);
		}
		observer.observe(document, {
			childList: true,
			subtree: true,
			attributes: true,
			characterData: true,
		});
		inspect();
	});
}

function onList() {
	return location.origin + location.pathname === listURL;
}

function listed(word) {
	if (!onList()) return false;
	const entries = document.querySelectorAll(
		'a[href^="/settings/muted_keywords/"], a[href^="/settings/edit_muted_keyword/"], section [role="link"]:has(button, [role="button"])',
	);
	return Array.from(entries).some(
		(entry) =>
			entry.innerText.split("\n")[0].trim().toLowerCase() ===
			word.toLowerCase(),
	);
}

// Only the worker can request this, and only in the new tab it just opened.
// Stop if the user takes over. Never retry a submission or report a click as a save.
export async function muteOnX(value) {
	const word = normalizeWord(value);
	if (!word || !onList())
		return {
			ok: false,
			message: "Couldn’t open X’s muted words. Check that you’re signed in.",
		};
	const events = new AbortController();
	let takenOver = false;
	const takeOver = () => {
		takenOver = true;
	};
	for (const name of ["visibilitychange", "pointerdown", "keydown"]) {
		document.addEventListener(name, takeOver, {
			once: true,
			capture: true,
			signal: events.signal,
		});
	}
	let submitted = false;
	try {
		const add = await waitFor(
			() => onList() && document.querySelector(`a[href="${addPath}"]`),
			8000,
		);
		if (takenOver) return { ok: false, message: "Finish muting in the X tab." };
		if (listed(word))
			return { ok: true, message: `“${word}” is already muted on X.` };
		add.click();
		const input = await waitFor(
			() =>
				location.pathname === addPath &&
				document.querySelector('input[name="keyword"]'),
			5000,
		);
		if (
			takenOver ||
			input.value ||
			input.disabled ||
			input.readOnly ||
			(input.maxLength > 0 && word.length > input.maxLength)
		) {
			return { ok: false, message: "Review the word in X’s mute form." };
		}
		// X uses a controlled input. Send the same input event as a keyboard edit.
		Object.getOwnPropertyDescriptor(
			HTMLInputElement.prototype,
			"value",
		).set.call(input, word);
		input.dispatchEvent(new Event("input", { bubbles: true }));
		const save = await waitFor(
			() =>
				document.querySelector(
					'[data-testid="settingsDetailSave"]:not([disabled]):not([aria-disabled="true"])',
				),
			3000,
		);
		if (
			takenOver ||
			location.pathname !== addPath ||
			!input.isConnected ||
			input.value !== word ||
			!save.isConnected
		) {
			return { ok: false, message: "Check X’s mute form before saving." };
		}
		submitted = true;
		save.click();
		await waitFor(() => listed(word), 7000);
		return { ok: true, keepOpen: takenOver, message: `Muted “${word}” on X.` };
	} catch (error) {
		console.warn("XFun mute form:", error.message);
		return {
			ok: false,
			message: submitted
				? "Couldn’t verify the save. Check the muted words tab."
				: "Couldn’t fill the form. Check the X tab and finish there.",
		};
	} finally {
		events.abort();
	}
}
