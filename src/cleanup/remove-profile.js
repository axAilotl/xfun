import { profileControls } from "./visible.js";

const visible = (node) => node.getClientRects().length > 0;
function one(selector, scope = document, match = () => true) {
	const nodes = [...scope.querySelectorAll(selector)].filter(
		(node) => visible(node) && match(node),
	);
	return nodes.length === 1 ? nodes[0] : null;
}

function waitFor(get, signal, timeout = 8000) {
	return new Promise((resolve, reject) => {
		function finish(value, error) {
			observer.disconnect();
			clearTimeout(timer);
			signal.removeEventListener("abort", abort);
			if (error) reject(error);
			else resolve(value);
		}
		function abort() {
			finish(null, Error("Removal paused."));
		}
		function check() {
			const value = get();
			if (value) finish(value);
		}
		const observer = new MutationObserver(check);
		const timer = setTimeout(
			() =>
				finish(null, Error("X did not show the expected profile or control.")),
			timeout,
		);
		signal.addEventListener("abort", abort, { once: true });
		observer.observe(document, {
			childList: true,
			subtree: true,
			attributes: true,
			characterData: true,
		});
		if (signal.aborted) abort();
		else check();
	});
}

let current;
export function stopRemoval() {
	current?.abort();
}

export async function removeFollower({ row, owner, verify = false }) {
	if (current || location.origin !== "https://x.com")
		throw Error("The X profile is unavailable.");
	const controller = new AbortController();
	current = controller;
	const { signal } = controller;
	const stop = (event) => {
		if (event.isTrusted) controller.abort();
	};
	for (const event of ["pointerdown", "keydown", "visibilitychange"])
		document.addEventListener(event, stop, { capture: true, signal });
	const ready = () => {
		const profile = profileControls(row);
		return profile?.target && profile.viewer ? profile : null;
	};
	function checkOwner(profile) {
		if (
			!profile ||
			signal.aborted ||
			profile.viewer !== owner ||
			profile.profile === owner
		)
			throw Error("The signed-in account or target profile changed.");
	}
	try {
		const profile = await waitFor(ready, signal);
		checkOwner(profile);
		if (verify) {
			if (profile.follows)
				throw Error("X still shows this account as a follower.");
			return "removed";
		}
		if (!profile.follows) return "not-follower";
		const menu = one('[data-testid="userActions"]', profile.area);
		if (!menu || menu.getAttribute("aria-expanded") === "true")
			throw Error("X’s profile menu is unavailable.");
		menu.click();
		const remove = await waitFor(
			() =>
				one(
					'[role="menuitem"]',
					document,
					(item) => item.innerText.trim() === "Remove this follower",
				),
			signal,
		);
		checkOwner(ready());
		if (!ready()?.follows || !remove.isConnected)
			throw Error("The follower state changed before removal.");
		// X can apply the menu action immediately or open a confirmation.
		remove.click();
		const next = await waitFor(() => {
			const fresh = ready();
			if (fresh && fresh.viewer === owner && !fresh.follows) return "changed";
			const dialog = one('[role="dialog"],[role="alertdialog"]');
			if (!dialog || !/remove (this )?follower/i.test(dialog.innerText))
				return null;
			return one(
				'[data-testid="confirmationSheetConfirm"]',
				dialog,
				(button) =>
					button.innerText.trim() === "Remove" &&
					!button.disabled &&
					button.getAttribute("aria-disabled") !== "true",
			);
		}, signal);
		if (next !== "changed") {
			checkOwner(ready());
			if (!next.isConnected) throw Error("X’s confirmation changed.");
			next.click();
			await waitFor(() => {
				const fresh = ready();
				return fresh && fresh.viewer === owner && !fresh.follows;
			}, signal);
		}
		return "verify";
	} finally {
		controller.abort();
		current = undefined;
	}
}
