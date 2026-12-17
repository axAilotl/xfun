import { compile } from "../filters/rules.js";
import { parseCleanupCsv } from "./import.js";
import { profileUrl, reviewQueue } from "./queue.js";

const storageKey = "followerBatch";
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function navigate(tabId, action) {
	return new Promise((resolve, reject) => {
		function finish(error) {
			clearTimeout(timer);
			chrome.tabs.onUpdated.removeListener(updated);
			if (error) reject(error);
			else resolve();
		}
		function updated(id, change) {
			if (id === tabId && change.status === "complete") finish();
		}
		chrome.tabs.onUpdated.addListener(updated);
		const timer = setTimeout(
			() => finish(Error("X did not finish loading.")),
			18000,
		);
		void (async () => {
			try {
				await action();
			} catch (error) {
				finish(error);
			}
		})();
	});
}

async function send(tabId, row, owner, verify) {
	const reply = await chrome.tabs.sendMessage(
		tabId,
		{ type: "cleanup-remove-follower", row, owner, verify },
		{ frameId: 0 },
	);
	if (!reply?.result)
		throw Error(reply?.error || "Could not verify the action on X.");
	return reply.result;
}

export function setupFollowerBatch(confirmChange) {
	const form = document.getElementById("follower-form");
	const input = document.getElementById("follower-file");
	const ownerInput = document.getElementById("follower-owner");
	const start = document.getElementById("follower-start");
	const stop = document.getElementById("follower-stop");
	const status = document.getElementById("follower-status");
	let activeTab;
	let stopped = false;

	function summary(batch) {
		return `${batch.removed} removed · ${batch.skipped} skipped · ${batch.rows.length - batch.next} remaining`;
	}

	async function restore() {
		const { [storageKey]: batch } = await chrome.storage.local.get(storageKey);
		if (!batch) return;
		ownerInput.value = batch.owner;
		status.textContent = `${summary(batch)}. ${batch.note || ""}`.trim();
	}
	async function store(batch) {
		await chrome.storage.local.set({ [storageKey]: batch });
		status.textContent = `${summary(batch)}. ${batch.note || ""}`.trim();
	}
	async function eligible(rows) {
		const { cleanup, settings } = await chrome.storage.local.get([
			"cleanup",
			"settings",
		]);
		const protectedRows = (cleanup?.decisions || []).filter(
			(row) => row.status === "whitelisted",
		);
		return reviewQueue(rows, protectedRows, compile(settings).allowed).filter(
			(r) => r.status === "pending",
		);
	}

	stop.addEventListener("click", () => {
		stopped = true;
		stop.disabled = true;
		status.textContent = "Stopping the batch…";
		if (activeTab)
			void chrome.tabs
				.sendMessage(activeTab, { type: "cleanup-stop-removal" })
				.catch(() => {});
	});

	form.addEventListener("submit", async (event) => {
		event.preventDefault();
		if (start.disabled) return;
		start.disabled = true;
		input.disabled = true;
		ownerInput.readOnly = true;
		stopped = false;
		try {
			await navigator.locks.request(
				"xfun-follower-batch",
				{ ifAvailable: true },
				async (lock) => {
					if (!lock)
						throw Error(
							"A follower batch is already open in another XFun panel.",
						);
					const owner = ownerInput.value.replace(/^@/, "").toLowerCase();
					const file = input.files[0];
					const { [storageKey]: saved } =
						await chrome.storage.local.get(storageKey);
					let batch = saved;
					if (file) {
						if (file.size > 32 * 1024 * 1024)
							throw Error("Choose a CSV smaller than 32 MB.");
						const parsed = parseCleanupCsv(await file.text(), {
							removeFollowers: true,
						});
						const rows = await eligible(parsed.rows);
						if (!rows.length)
							throw Error("No eligible follower identities in this CSV.");
						batch = {
							owner,
							rows,
							next: 0,
							removed: 0,
							skipped: parsed.skipped + parsed.rows.length - rows.length,
						};
					}
					if (!batch || batch.next >= batch.rows.length)
						throw Error("Choose a follower CSV.");
					if (owner !== batch.owner)
						throw Error(`Enter @${batch.owner} to resume this batch.`);
					const count = batch.rows.length - batch.next;
					if (
						!(await confirmChange(
							"Remove followers from your X account?",
							`XFun will try to remove up to ${count} CSV accounts from @${owner}’s followers. A removed follower would need to follow you again.`,
							"Start batch",
						))
					)
						return;
					input.value = "";
					stop.disabled = false;
					const tab = await chrome.tabs.create({
						url: "about:blank",
						active: false,
					});
					activeTab = tab.id;
					try {
						while (!stopped && batch.next < batch.rows.length) {
							const row = batch.rows[batch.next];
							const name = row.handle ? `@${row.handle}` : `ID ${row.id}`;
							batch.note = `Checking ${name}…`;
							await store(batch);
							if (!(await eligible([row])).length) batch.skipped++;
							else {
								await navigate(tab.id, () =>
									chrome.tabs.update(tab.id, { url: profileUrl(row) }),
								);
								if (stopped) break;
								if ((await chrome.tabs.get(tab.id)).active)
									throw Error("The X tab was brought to the foreground.");
								const result = await send(tab.id, row, owner, false);
								if (result === "not-follower") batch.skipped++;
								else {
									await navigate(tab.id, () => chrome.tabs.reload(tab.id));
									await send(tab.id, row, owner, true);
									batch.removed++;
								}
							}
							batch.next++;
							await store(batch);
							if (!stopped && batch.next < batch.rows.length) await delay(1000);
						}
						batch.note = stopped
							? "Stopped. Review the X tab before resuming."
							: "Batch complete.";
						await store(batch);
						if (!stopped && !(await chrome.tabs.get(tab.id)).active)
							await chrome.tabs.remove(tab.id);
					} catch (error) {
						batch.note = `Paused at row ${batch.next + 1}. ${error.message} Check the X tab before resuming.`;
						await store(batch);
					}
				},
			);
		} catch (error) {
			status.textContent = error.message;
		} finally {
			activeTab = undefined;
			start.disabled = false;
			input.disabled = false;
			ownerInput.readOnly = false;
			stop.disabled = true;
		}
	});
	void restore().catch((error) => {
		status.textContent = error.message;
	});
}
