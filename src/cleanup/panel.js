import { compile } from "../filters/rules.js";
import { setupFollowerBatch } from "./batch.js";
import { parseCleanupCsv } from "./import.js";
import { pacing, profileUrl, resultsCsv, reviewQueue } from "./queue.js";

const $ = (id) => document.getElementById(id);
const text = (id, value) => {
	$(id).textContent = value;
};
const show = (id, visible) => {
	$(id).hidden = !visible;
};
const key = (row) => row && (row.id || `@${row.handle.toLowerCase()}`);
const label = (row) => (row.handle ? `@${row.handle}` : `ID ${row.id}`);
const empty = { rows: [], decisions: [], opened: [], advance: true };
const labels = {
	pending: "To review",
	protected: "Protected",
	skipped: "Skipped",
	whitelisted: "Whitelisted",
	unfollowed: "Unfollowed",
};
let state = empty;
let allowed = new Set();
let rows = [];
let active;
let launched;
let undo;
let busy = false;
let limit = 40;

function derive() {
	rows = reviewQueue(state.rows, state.decisions, allowed);
	const pending = rows.filter((r) => r.status === "pending");
	active = pending.find((r) => key(r) === state.selected) || pending[0];
}
async function load() {
	const { cleanup, settings } = await chrome.storage.local.get([
		"cleanup",
		"settings",
	]);
	state = cleanup || empty;
	allowed = compile(settings).allowed;
	derive();
}
async function save(patch) {
	const cleanup = { ...state, ...patch, revision: crypto.randomUUID() };
	await chrome.storage.local.set({ cleanup });
	state = cleanup;
	derive();
}
function error(e) {
	text("error", e.message || "Couldn’t access the local queue.");
	show("error", true);
}
function feedback(message = "", decision) {
	undo = decision;
	text("notice", message);
	show("feedback", Boolean(message));
	show("undo", Boolean(undo));
}

// Two panel windows share the same queue and rolling counters. Never act
// on an account that changed while another panel was in use.
async function run(task) {
	if (busy) return;
	busy = true;
	show("error", false);
	const revision = state.revision;
	const selected = key(active);
	try {
		await navigator.locks.request("xfun-cleanup", async () => {
			await load();
			if (state.revision !== revision || selected !== key(active))
				throw Error(
					"The queue changed. Check the current profile and try again.",
				);
			await task();
		});
	} catch (e) {
		error(e);
	} finally {
		busy = false;
		await refresh();
	}
}
async function refresh() {
	try {
		await load();
		if (
			undo &&
			!state.decisions.some((d) => key(d) === key(undo) && d.at === undo.at)
		)
			feedback();
		render();
	} catch (e) {
		error(e);
	}
}

function confirmChange(title, description, action) {
	const dialog = $("confirm");
	if (dialog.open) return Promise.resolve(false);
	text("dialog-title", title);
	text("dialog-detail", description);
	text("accept", action);
	return new Promise((resolve) => {
		const listener = new AbortController();
		const { signal } = listener;
		function finish(accepted) {
			listener.abort();
			dialog.close();
			resolve(accepted);
		}
		dialog.addEventListener(
			"submit",
			(event) => {
				event.preventDefault();
				finish(event.submitter?.value === "yes");
			},
			{ signal },
		);
		dialog.addEventListener(
			"cancel",
			(event) => {
				event.preventDefault();
				finish(false);
			},
			{ signal },
		);
		dialog.showModal();
	});
}

function resetSearch() {
	$("search").value = "";
	$("filter").value = "all";
	limit = 40;
}
const protections = () =>
	state.decisions.filter((d) => d.status === "whitelisted");
async function addProtections(parsed, revision) {
	const seen = new Set(
		protections().map((row) =>
			JSON.stringify([row.id, row.handle.toLowerCase()]),
		),
	);
	const additions = parsed.rows.filter(
		(row) => !seen.has(JSON.stringify([row.id, row.handle.toLowerCase()])),
	);
	if (
		parsed.skipped ||
		parsed.rows.some((row) =>
			/Conflicting|Ambiguous|Malformed/.test(row.reason),
		)
	) {
		throw Error(
			"Check conflicting or invalid identities in this whitelist. Nothing imported.",
		);
	}
	if (!additions.length)
		throw Error("All these accounts are already whitelisted.");
	if (
		!(await confirmChange(
			"Add to your whitelist?",
			`Protect all ${additions.length} new accounts from this file across XFun cleanup queues on this device? Only import a list of accounts you want to keep.`,
			"Protect all",
		))
	)
		return;
	await run(async () => {
		if (revision !== state.revision)
			throw Error("The queue changed. Choose the file again.");
		const at = Date.now();
		const entries = additions.map(({ id, handle }) => ({
			id,
			handle,
			at,
			status: "whitelisted",
		}));
		await save({ decisions: [...state.decisions, ...entries] });
		feedback();
	});
}

async function importFile(file, protect = false) {
	if (!file || busy) return;
	const revision = state.revision;
	try {
		if (file.size > 32 * 1024 * 1024)
			throw Error("Choose a CSV smaller than 32 MB.");
		const parsed = parseCleanupCsv(await file.text());
		if (!parsed.rows.length)
			throw Error("No valid accounts found. Check the handle and ID columns.");
		if (protect) {
			await addProtections(parsed, revision);
			return;
		}
		for (const row of parsed.rows) row.name = row.name.slice(0, 120);
		if (
			state.rows.length &&
			!(await confirmChange(
				"Replace this queue?",
				`Load ${parsed.rows.length} accounts from ${file.name}? Existing progress will be cleared. Your XFun whitelist and pacing history will stay.`,
				"Replace",
			))
		)
			return;
		await run(async () => {
			if (state.revision !== revision)
				throw Error("The queue changed. Choose the file again.");
			await save({
				...parsed,
				filename: file.name,
				decisions: protections(),
				selected: "",
			});
			launched = null;
			feedback();
			resetSearch();
		});
	} catch (e) {
		error(e);
	}
}
$("protect-file-button").onclick = () => $("protect-file").click();
$("protect-file").onchange = (event) => {
	const file = event.target.files[0];
	event.target.value = "";
	void importFile(file, true);
};
for (const id of ["choose", "replace"]) $(id).onclick = () => $("file").click();
$("file").onchange = (event) => {
	const file = event.target.files[0];
	event.target.value = "";
	void importFile(file);
};
$("drop").ondragover = (event) => {
	event.preventDefault();
	$("drop").classList.add("over");
};
$("drop").ondragleave = () => $("drop").classList.remove("over");
$("drop").ondrop = (event) => {
	event.preventDefault();
	$("drop").classList.remove("over");
	void importFile(event.dataTransfer.files[0]);
};
$("clear").onclick = async () => {
	const revision = state.revision;
	if (
		await confirmChange(
			"Clear this queue?",
			"This removes the file and review history from XFun. Your whitelist and pacing history will stay. No changes are made on X.",
			"Clear",
		)
	) {
		await run(async () => {
			if (revision !== state.revision) return;
			await save({
				...empty,
				advance: state.advance,
				opened: state.opened,
				decisions: protections(),
				selected: "",
				filename: "",
				skipped: 0,
				duplicates: 0,
				hasRelationships: false,
			});
			launched = null;
			feedback();
		});
	}
};
$("export").onclick = () => {
	const link = document.createElement("a");
	link.href = URL.createObjectURL(
		new Blob([resultsCsv(rows)], { type: "text/csv;charset=utf-8" }),
	);
	link.download = `xfun-results-${new Date().toISOString().slice(0, 10)}.csv`;
	link.click();
	setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};

// Only inspect the dedicated tab this panel opened, and never repurpose
// a tab that has navigated elsewhere. No X request or mutation is issued.
async function view() {
	if (!launched) return null;
	try {
		const tab = await chrome.tabs.get(launched.tabId);
		if (
			(!tab.active && !(await chrome.tabs.getCurrent())?.active) ||
			tab.windowId !== (await chrome.windows.getCurrent()).id
		)
			return null;
		const { id, handle } = launched;
		return await chrome.tabs.sendMessage(
			tab.id,
			{ type: "cleanup-view", id, handle },
			{ frameId: 0 },
		);
	} catch {
		return null;
	}
}
let readyAfter = 0;
// Read only the rendered profile in our tab. A visual cue can stop a
// mistaken local record, but cannot create a decision or open the next tab.
let checking = false;
async function cue() {
	if (busy || checking || !opened()) return;
	checking = true;
	const current = launched;
	try {
		const status = await view();
		if (busy || current !== launched || !opened()) return;
		const note =
			status?.warning ||
			(!status?.matches
				? Date.now() < readyAfter
					? "Opening the profile…"
					: "Switch to the matching profile tab to record your change."
				: !status.ready
					? "Waiting for the matching profile and Follow button."
					: "");
		show("observed", note);
		text("observed", note);
		$("action").disabled = Boolean(note) || Date.now() < readyAfter;
	} finally {
		checking = false;
	}
}

function opened() {
	return active && launched && key(launched) === key(active);
}
async function openProfile(previous) {
	if (!active) return;
	const url = profileUrl(active);
	const now = Date.now();
	const pace = pacing(state.opened, now);
	if (pace.resumeAt) return;
	await save({ opened: [...pace.recent, now] });
	const tab =
		previous?.matches && launched
			? await chrome.tabs.update(launched.tabId, { url, active: true })
			: await chrome.tabs.create({ url, active: true });
	launched = { id: active.id, handle: active.handle, tabId: tab.id };
	readyAfter = Date.now() + 750;
}
async function decide(status) {
	const row = active;
	if (!row || Date.now() < readyAfter) return;
	const isSave = status === "unfollowed";
	const alreadyOpen = opened();
	const previous = alreadyOpen && (await view());
	if (isSave) {
		if (!previous?.matches)
			throw Error(
				"Return to this profile in the review tab or reopen it. Nothing recorded.",
			);
		if (previous.warning) throw Error(previous.warning);
		if (!previous.ready)
			throw Error(
				"Check that the profile is loaded and the handle matches, then try again.",
			);
	}
	// Recheck the local Always show list after waiting on the browser.
	await load();
	if (key(active) !== key(row))
		throw Error("The selected account changed. Nothing recorded.");
	const entry = { id: row.id, handle: row.handle, status, at: Date.now() };
	await save({ decisions: [...state.decisions, entry], selected: "" });
	feedback(`${labels[status]} · ${label(row)}`, entry);
	if (active && state.advance && alreadyOpen && previous?.matches)
		await openProfile(previous);
	readyAfter = Date.now() + 650;
}
$("action").onclick = () =>
	run(async () => {
		if (opened()) await decide("unfollowed");
		else await openProfile(await view());
	});
$("reopen").onclick = () => run(async () => openProfile(await view()));
$("skip").onclick = () => run(() => decide("skipped"));
$("keep").onclick = () => run(() => decide("whitelisted"));
$("advance").onchange = () => {
	const advance = $("advance").checked;
	void run(() => save({ advance }));
};

async function removeDecision(entry) {
	const decisions = state.decisions.filter(
		(d) => key(d) !== key(entry) || d.at !== entry.at,
	);
	if (decisions.length === state.decisions.length) return;
	await save({ decisions, selected: key(entry) });
	feedback("Record removed. Nothing changed on X.");
}
$("undo").onclick = () => {
	const entry = undo;
	if (entry) void run(() => removeDecision(entry));
};
function button(name, fn) {
	const element = document.createElement("button");
	element.type = "button";
	element.textContent = name;
	element.onclick = fn;
	return element;
}
function line(title, detail) {
	const li = document.createElement("li");
	li.className = "line";
	const left = document.createElement("span");
	const right = document.createElement("small");
	left.append(title);
	right.append(detail);
	li.append(left, right);
	return li;
}

function list() {
	const filter = $("filter").value;
	const query = $("search").value.trim().toLowerCase();
	const matches = rows.filter(
		(r) =>
			(filter === "all" || r.status === filter) &&
			(!query ||
				[label(r), r.name, r.id].some((s) => s.toLowerCase().includes(query))),
	);
	const accounts = $("accounts");
	accounts.replaceChildren();
	for (const row of matches.slice(0, limit)) {
		const pending = row.status === "pending";
		const current = row === active;
		const select = button(label(row), () =>
			run(async () => {
				await save({ selected: key(row) });
				$("focus").scrollIntoView({ block: "nearest" });
			}),
		);
		const li = line(
			pending && !current ? select : label(row),
			current ? "Current" : row.reason || labels[row.status],
		);
		if (current) li.classList.add("current");
		if (row.status === "skipped" || row.status === "unfollowed") {
			const reset = button("Undo", () => run(() => removeDecision(row)));
			reset.className = "plain";
			reset.setAttribute("aria-label", `Undo local record for ${label(row)}`);
			li.append(reset);
		}
		accounts.append(li);
	}
	if (!matches.length) accounts.append(line("No matching accounts", ""));
	show("more", matches.length > limit);
}
$("more").onclick = () => {
	limit += 40;
	list();
};
for (const id of ["filter", "search"])
	$(id).oninput = () => {
		limit = 40;
		list();
	};
function renderWhitelist() {
	const saved = protections();

	text("saved-count", `XFun whitelist · ${saved.length}`);
	$("saved-list").replaceChildren();
	for (const row of saved) {
		const remove = button("Remove", async () => {
			if (
				await confirmChange(
					`Remove ${label(row)}?`,
					"This account can return to review unless another protection applies.",
					"Remove",
				)
			)
				await run(() => removeDecision(row));
		});
		remove.className = "plain";
		$("saved-list").append(line(label(row), remove));
	}
}
function renderPace() {
	const { recent, quarter, resumeAt } = pacing(state.opened, Date.now());
	text(
		"pace",
		resumeAt
			? "Profile opens paused until " +
					new Date(resumeAt).toLocaleString() +
					". Resume manually."
			: `Profile opens · ${quarter}/50 in 15 min · ${recent.length}/200 in 24 h`,
	);
	$("reopen").disabled = !!resumeAt;
	if (!opened()) $("action").disabled = !!resumeAt;
}
function render() {
	const total = rows.length;
	for (const id of ["progress", "tools", "workspace"]) show(id, total);
	show("intro", !total);
	renderWhitelist();
	if (!total) return;
	const count = (status) => rows.filter((row) => row.status === status).length;
	const pending = count("pending");
	const excluded = count("whitelisted") + count("protected");
	const reviewed = total - pending - excluded;
	text("remaining", `${pending} to review`);
	text("fraction", `${reviewed} of ${total - excluded} reviewed`);
	const bar = document.querySelector("progress");
	bar.max = total - excluded || 1;
	bar.value = pending ? reviewed : bar.max;
	text(
		"outcomes",
		`${count("unfollowed")} unfollowed · ${count("skipped")} skipped`,
	);
	text("excluded", `${excluded} protected`);
	show("caution", active && !state.hasRelationships);
	show("focus", active);
	show("complete", !active);
	if (active) {
		const here = opened();
		text("step", here ? "On X · Manual review" : "Next profile");
		text("identity", label(active));
		text("name", active.name);
		show("name", active.name);
		text(
			"hint",
			here
				? "Check the handle and skip anyone who follows you. Choose Following → Unfollow on X, then record it here when you see Follow."
				: "Check which account is signed in. Opening a profile doesn’t unfollow anyone.",
		);
		text(
			"action",
			here
				? state.advance &&
					pending > 1 &&
					!pacing(state.opened, Date.now()).resumeAt
					? "I unfollowed · Next"
					: "I unfollowed · Save"
				: "Open profile on X ↗",
		);
		show("reopen", here);
		show("observed", false);
		if (here) {
			$("action").disabled = true;
			void cue();
		}
		$("advance").checked = state.advance;
	}
	text("filename", state.filename);
	text(
		"summary",
		`${total} accounts · ${state.duplicates} duplicates · ${state.skipped} invalid`,
	);
	renderPace();
	list();
}
chrome.storage.onChanged.addListener((changes, area) => {
	if (!busy && area === "local" && (changes.cleanup || changes.settings))
		void refresh();
});
chrome.tabs.onRemoved.addListener((id) => {
	if (launched?.tabId === id) {
		launched = null;
		render();
	}
});
setInterval(renderPace, 15000);
setInterval(cue, 1250);
void refresh();

setupFollowerBatch(confirmChange);
