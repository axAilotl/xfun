import { isProfileHandle } from "./import.js";

const quarterHour = 15 * 60_000;
const day = 24 * 60 * 60_000;

function usernameOf(value) {
	const username =
		typeof value === "string" ? value.trim().replace(/^@/, "") : "";
	return isProfileHandle(username) ? username : "";
}

function identifier(value) {
	return typeof value === "string" && /^[1-9]\d{0,18}$/.test(value)
		? value
		: null;
}

function timestamp(value) {
	return Number.isFinite(value) && value > 0 && value <= 8.64e15 ? value : 0;
}

function remember(index, key, entry) {
	if (key && (!index.has(key) || entry.at >= index.get(key).at))
		index.set(key, entry);
}

export function reviewQueue(rows, decisions, allowed) {
	const whitelistIds = new Map();
	const whitelistHandles = new Map();
	const byId = new Map();
	const byHandle = new Map();
	const withoutId = new Map();
	for (const decision of decisions) {
		const id = identifier(decision.id);
		const username = usernameOf(decision.handle).toLowerCase();
		const status = decision.status;
		const entry = { status, at: timestamp(decision.at) };
		if (status === "whitelisted") {
			// Protect either identifier, even after a rename or handle reassignment.
			remember(whitelistIds, id, entry);
			remember(whitelistHandles, username, entry);
		} else if (status === "unfollowed" || status === "skipped") {
			remember(byId, id, entry);
			remember(byHandle, username, entry);
			if (!decision.id) remember(withoutId, username, entry);
		}
	}
	return rows.map((row) => {
		const id = identifier(row.id);
		const username = usernameOf(row.handle).toLowerCase();
		const reason = row.reason?.trim() || "";
		const protectedEntry =
			whitelistIds.get(id) ?? whitelistHandles.get(username);
		if (protectedEntry)
			return {
				...row,
				...protectedEntry,
				reason: reason || "Whitelisted in XFun",
			};
		if (reason || (username && allowed.has(username))) {
			return {
				...row,
				status: "protected",
				reason: reason || "Always show in XFun",
				at: 0,
			};
		}
		// A handle may be recycled. When both IDs exist, they must agree.
		const entry = id
			? (byId.get(id) ?? withoutId.get(username))
			: byHandle.get(username);
		return {
			...row,
			status: entry?.status ?? "pending",
			reason: "",
			at: entry?.at ?? 0,
		};
	});
}

export function profileUrl(row) {
	const id = identifier(row?.id);
	if (id) return `https://x.com/i/user/${id}`;
	const username = usernameOf(row?.handle).toLowerCase();
	if (username) return `https://x.com/${username}`;
	throw Error("No valid X ID or handle for this account.");
}

export function pacing(opened, now) {
	const recent = opened
		.filter((at) => Number.isFinite(at) && at > now - day && at <= now)
		.sort((a, b) => a - b);
	const quarter = recent.filter((at) => at > now - quarterHour).length;
	// For a history over either cap, wait for enough entries to expire that
	// one more profile can be opened without exceeding either rolling limit.
	const resumeAt = Math.max(
		quarter >= 50 ? recent[recent.length - 50] + quarterHour : 0,
		recent.length >= 200 ? recent[recent.length - 200] + day : 0,
	);
	return { recent, quarter, resumeAt };
}

function csvCell(value) {
	let text = String(value ?? "");
	// A quoted CSV field can still be interpreted as a spreadsheet formula.
	if (/^[=+@＝＋－＠-]/.test(text.trimStart()) || /^[\t\r\n]/.test(text))
		text = `'${text}`;
	return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function resultsCsv(reviewedRows) {
	const lines = ["Username,ID,Review Status,Reason,Recorded At,Whitelisted"];
	for (const row of reviewedRows) {
		// Excel rounds numbers after 15 significant digits. The importer
		// accepts the leading apostrophe as a text marker for long X IDs.
		const id = identifier(row.id) || "";
		const at = timestamp(row.at);
		lines.push(
			[
				usernameOf(row.handle),
				id.length > 15 ? `'${id}` : id,
				row.status,
				row.reason,
				at ? new Date(at).toISOString() : "",
				row.status === "whitelisted",
			]
				.map(csvCell)
				.join(","),
		);
	}
	return `${lines.join("\r\n")}\r\n`;
}
