// Keep only the fields needed for manual review. No URL from a file is opened.
const idPattern = /^[1-9]\d{0,18}$/;
const handlePattern = /^[a-zA-Z0-9_]{1,15}$/;
const reserved = new Set(
	"i home explore messages compose settings notifications bookmarks login logout signup intent search share hashtag lists tos privacy account accounts about download jobs premium communities grok oauth oauth2".split(
		" ",
	),
);
export function isProfileHandle(handle) {
	return (
		typeof handle === "string" &&
		handlePattern.test(handle) &&
		!reserved.has(handle.toLowerCase())
	);
}
const columns = {
	handle: [
		"handle",
		"username",
		"screenname",
		"twitterhandle",
		"xhandle",
		"twitterusername",
		"xusername",
	],
	id: [
		"id",
		"idstr",
		"userid",
		"useridstr",
		"accountid",
		"restid",
		"xid",
		"twitterid",
	],
	url: ["profileurl", "profilelink", "twitterurl", "xurl", "userlink", "url"],
	name: ["name", "displayname", "fullname"],
	bio: ["bio", "description"],
	whitelist: ["whitelisted", "iswhitelisted", "whitelist"],
	keep: ["keep", "kept"],
	decision: ["decision"],
	status: ["reviewstatus"],
	// "Following" and "Followers" in X Tools are counts, not relationships.
	inbound: [
		"followsme",
		"followsyou",
		"followsback",
		"followback",
		"isfollower",
		"followedby",
		"mutual",
		"ismutual",
	],
	outbound: ["ifollow", "youfollow", "isfollowing", "followedbyme"],
	private: [
		"private",
		"isprivate",
		"protected",
		"isprotected",
		"accountprotected",
		"protectedaccount",
	],
};
const headers = new Map(
	Object.entries(columns).flatMap(([key, names]) =>
		names.map((name) => [name, key]),
	),
);

function* records(text) {
	let row = [];
	let value = "";
	let quoted = false;
	let closed = false;
	for (let i = 0; i <= text.length; i++) {
		const c = text[i];
		if (quoted) {
			if (c === undefined) throw Error("Unclosed CSV quote.");
			if (c !== '"') value += c;
			else if (text[i + 1] === '"') {
				value += '"';
				i++;
			} else {
				quoted = false;
				closed = true;
			}
		} else if (c === "," || c === "\n" || c === undefined) {
			row.push(value.trim());
			closed = false;
			value = "";
			if (c !== ",") {
				if (row.length > 1 || row.some(Boolean)) yield row;
				row = [];
			}
		} else if (closed) {
			if (!/\s/.test(c))
				throw Error("Unexpected text after a quoted CSV field.");
		} else if (c === '"' && !value.trim()) {
			value = "";
			quoted = true;
		} else value += c;
	}
}

function profileLink(value) {
	const parts =
		/^(?:https?:\/\/)?(?:(?:www|mobile|m)\.)?(?:x|twitter)\.com\/(i\/user\/)?(@?[a-zA-Z0-9_]+)\/?(?:[?#].*)?$/i.exec(
			value,
		);
	return parts ? [parts[1] ? "id" : "handle", parts[2]] : null;
}

function identity(field, value) {
	if (field === "url") {
		const parts = profileLink(value);
		if (!parts) return null;
		[field, value] = parts;
	}
	if (field === "id") {
		const id = value.replace(/^'/, "").replace(/^="(\d+)"$/, "$1");
		return idPattern.test(id) ? { id } : null;
	}
	const handle = value.replace(/^'?@/, "");
	return isProfileHandle(handle) ? { handle } : null;
}

const signals = {
	whitelist: "Whitelisted",
	keep: "Keep",
	inbound: "Follows you",
	outbound: "Not following",
	private: "Private account",
};

function exclusion(field, value, removeFollowers) {
	if (!field || field === "bio") return "";
	const label = value.toLowerCase();
	if (field === "status") return label === "pending" ? "" : "Not pending";
	if (field === "decision") {
		if (label === "keep") return "Keep";
		if (label === "whitelist" || label === "whitelisted") return "Whitelisted";
		return ["review", "none", "unfollow", "remove"].includes(label)
			? ""
			: "Unknown decision";
	}
	if (!Object.hasOwn(signals, field)) return "";
	const yes = /^(?:true|yes|y|1)$/.test(label);
	if (!yes && !/^(?:false|no|n|0)$/.test(label)) return "Unknown status";
	if (removeFollowers && field === "outbound") return "";
	if (removeFollowers && field === "inbound")
		return yes ? "" : "Not a follower";
	return yes === (field !== "outbound") ? signals[field] : "";
}

function prefer(reason, next) {
	if (reason.startsWith("Conflicting")) return reason;
	if (next.startsWith("Conflicting") || next === "Whitelisted") return next;
	return reason || next;
}

function combine(row, other) {
	if (row.id && other.id && row.id !== other.id) row.reason = "Conflicting IDs";
	if (
		row.handle &&
		other.handle &&
		row.handle.toLowerCase() !== other.handle.toLowerCase()
	)
		row.reason = "Conflicting handles";
	row.id ||= other.id || "";
	row.handle ||= other.handle || "";
	row.name ||= other.name || "";
	row.reason = prefer(row.reason, other.reason || "");
}

export function parseCleanupCsv(text, { removeFollowers = false } = {}) {
	if (typeof text !== "string" || text.includes("\0"))
		throw Error("Choose a UTF-8 CSV file.");
	const csv = records(text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"));
	const first = csv.next().value;
	const fields = (first || []).map((cell) =>
		headers.get(cell.toLowerCase().replace(/[^a-z0-9]/g, "")),
	);
	if (!fields.some((field) => ["id", "handle", "url"].includes(field)))
		throw Error("Include a Handle, Username, ID or Profile URL column.");
	const hasRelationships =
		fields.includes("inbound") && fields.includes("outbound");
	const trailingBio =
		fields.at(-1) === "bio" &&
		fields.every((field) =>
			["handle", "id", "name", "url", "bio"].includes(field),
		);
	let skipped = 0;
	let duplicates = 0;
	const groups = new Set();
	const index = new Map();
	const malformed = new Set();
	for (const cells of csv) {
		const row = { id: "", handle: "", name: "", reason: "" };
		const keys = new Set();
		let invalid = false;
		for (const [i, field] of fields.entries()) {
			const value = cells[i] || "";
			if (field === "id" || field === "handle" || field === "url") {
				if (!value) continue;
				const part = identity(field, value);
				if (!part) {
					invalid = true;
					continue;
				}
				keys.add(part.id || `@${part.handle.toLowerCase()}`);
				combine(row, part);
			} else if (field === "name") row.name ||= value;
			else
				row.reason = prefer(
					row.reason,
					exclusion(field, value, removeFollowers),
				);
		}
		if (!keys.size || invalid) {
			skipped++;
			// A damaged duplicate cannot undo a protection on a matching ID/handle.
			for (const key of keys) malformed.add(key);
			continue;
		}
		// Some older files end in an unquoted bio containing arbitrary commas.
		// Elsewhere, extra fields may have shifted relationship columns.
		if (cells.length > fields.length && !trailingBio)
			row.reason ||= "Ambiguous columns";

		// A later complete identity can link separate ID-only and handle-only rows.
		// Merge the whole group, including protection and any conflicting aliases.
		const matches = new Set(
			[...keys].map((key) => index.get(key)).filter(Boolean),
		);
		duplicates += matches.size;
		const target = matches.values().next().value || { row, keys: new Set() };
		if (matches.size) combine(target.row, row);
		for (const match of matches) {
			if (match === target) continue;
			combine(target.row, match.row);
			for (const key of match.keys) keys.add(key);
			groups.delete(match);
		}
		groups.add(target);
		for (const key of keys) {
			target.keys.add(key);
			index.set(key, target);
		}
	}
	const rows = Array.from(groups, ({ row, keys }) => {
		for (const key of keys)
			if (malformed.has(key)) row.reason ||= "Malformed duplicate";
		return row;
	});
	return { rows, skipped, duplicates, hasRelationships };
}
