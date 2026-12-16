import assert from "node:assert/strict";
import test from "node:test";
import { parseCleanupCsv } from "../src/cleanup/import.js";
import {
	pacing,
	profileUrl,
	resultsCsv,
	reviewQueue,
} from "../src/cleanup/queue.js";

const now = Date.UTC(2026, 11, 16, 12);
const day = 86_400_000;
const span = 15 * 60_000;
const original = "1900123456789012345";
const reassigned = "1900123456789012346";
const row = (id = "", handle = "", reason = "") => ({
	id,
	handle,
	name: "Example",
	reason,
});
const decision = (id, handle, status, at = now) => ({ id, handle, status, at });
const statuses = (rows) => rows.map((r) => r.status);

test("whitelisting protects the same ID after a rename and the same handle after reassignment", () => {
	const rows = [
		row(original, "renamed"),
		row(reassigned, " @Former "),
		row("", "former"),
		row(original),
		row(reassigned),
	];
	const decisions = [
		decision(original, "FORMER", "whitelisted", now - 10),
		decision(original, "renamed", "unfollowed"),
		decision(reassigned, "former", "skipped"),
	];
	const reviewed = reviewQueue(rows, decisions, new Set());
	assert.deepEqual(statuses(reviewed), [
		"whitelisted",
		"whitelisted",
		"whitelisted",
		"whitelisted",
		"skipped",
	]);
	assert.ok(reviewed.slice(0, 4).every((r) => r.at === now - 10 && r.reason));
	assert.equal(reviewed.at(-1).at, now);
	assert.deepEqual(rows[0], row(original, "renamed"));
	assert.deepEqual(
		reviewed.map((r) => r.handle),
		rows.map((r) => r.handle),
	);
});

test("CSV protections and Always show override cleanup without treating them as local whitelists", () => {
	const reviewed = reviewQueue(
		[
			row("11", "Keep", "Follows you"),
			row("12", " @Friend "),
			row("13", "both", "Private account"),
			row("14", "fresh"),
		],
		[
			decision("11", "Keep", "skipped"),
			decision("12", "friend", "unfollowed"),
			decision("13", "both", "whitelisted"),
		],
		new Set(["friend", "both"]),
	);
	assert.deepEqual(statuses(reviewed), [
		"protected",
		"protected",
		"whitelisted",
		"pending",
	]);
	assert.equal(reviewed[0].reason, "Follows you");
	assert.match(reviewed[1].reason, /Always show/);
	assert.deepEqual(
		reviewed.map((r) => r.at),
		[0, 0, now, 0],
	);
	assert.equal(reviewed[3].reason, "");
});

test("ordinary decisions prefer exact string IDs and never cross between two distinct IDs", () => {
	const results = reviewQueue(
		[
			row(original),
			row(original, "newname"),
			row(reassigned, "oldname"),
			row("", "OldName"),
			row("42", "handle_only"),
			row("1", "nobody"),
		],
		[
			decision(original, "OldName", "unfollowed", now),
			decision(original, "OldName", "skipped", now - 10),
			decision("", "@HANDLE_ONLY", "skipped"),
			decision("1", "nobody", "unrecognized"),
		],
		new Set(),
	);
	assert.deepEqual(statuses(results), [
		"unfollowed",
		"unfollowed",
		"pending",
		"unfollowed",
		"skipped",
		"pending",
	]);
	assert.equal(results[0].at, now);
	assert.equal(results[2].at, 0);
});

test("empty identifiers do not associate unrelated rows with ID-only or handle-only decisions", () => {
	const results = reviewQueue(
		[row(original), row(reassigned), row("", "a"), row("", "b")],
		[
			decision(original, "", "whitelisted"),
			decision("", "a", "skipped"),
			decision("", "", "unfollowed"),
		],
		new Set(),
	);
	assert.deepEqual(statuses(results), [
		"whitelisted",
		"pending",
		"skipped",
		"pending",
	]);
});

test("profile links use a fixed X origin and prefer validated decimal IDs", () => {
	assert.equal(
		profileUrl(row(original, "Outdated")),
		"https://x.com/i/user/1900123456789012345",
	);
	assert.equal(profileUrl(row("", " @Public_2 ")), "https://x.com/public_2");
	assert.equal(profileUrl(row("not-an-id", "valid")), "https://x.com/valid");
	for (const id of [
		0,
		123,
		"0",
		"001",
		"-1",
		"1e9",
		"9".repeat(20),
		"../home",
		"?redirect=example.org",
	])
		assert.throws(() => profileUrl(row(id)));
	for (const handle of [
		"",
		"@",
		"@@a",
		"a".repeat(16),
		"@/home",
		"evil.example",
		"a/b",
		"user?x=y",
		"https://x.com/a",
		"#fragment",
		"home",
		"@SETTINGS",
		"i",
	])
		assert.throws(() => profileUrl(row("", handle)));
});

test("pacing discards expired, future and invalid timestamps and preserves distinct launches", () => {
	const opened = Object.freeze([
		now,
		now - day,
		now - day + 1,
		NaN,
		null,
		"0",
		now - span,
		now - span + 1,
		now + 1,
		now,
	]);
	assert.deepEqual(pacing(opened, now), {
		recent: [now - day + 1, now - span, now - span + 1, now, now],
		quarter: 3,
		resumeAt: 0,
	});
	assert.deepEqual(pacing([], now), { recent: [], quarter: 0, resumeAt: 0 });
});

test("rolling limits allow a new launch at the exact expiration of the limiting event", () => {
	const short = Array.from({ length: 50 }, (_, i) => now - i);
	assert.equal(pacing(short.slice(1), now).resumeAt, 0);
	const resume = now - 49 + span;
	assert.equal(pacing(short, now).resumeAt, resume);
	assert.equal(pacing(short, resume - 1).resumeAt, resume);
	assert.equal(pacing(short, resume).resumeAt, 0);
	const daily = Array.from({ length: 200 }, (_, i) => now - day + i + 100);
	assert.equal(pacing(daily, now).quarter, 0);
	assert.equal(pacing(daily.slice(1), now).resumeAt, 0);
	assert.equal(pacing(daily, now).resumeAt, now + 100);
	assert.equal(pacing(daily, now + 100).resumeAt, 0);
});

test("both rolling caps are enforced together, including an over-cap stored history", () => {
	const recent = Array.from({ length: 51 }, (_, i) => now - i);
	const long = Array(150).fill(now - day + span + 50);
	assert.equal(pacing([...recent, ...long], now).resumeAt, now + span + 50);
	const expiring = Array.from({ length: 151 }, (_, i) => now - day + 10 + i);
	assert.equal(pacing([...expiring, ...recent], now).resumeAt, now - 49 + span);
	const extra = Array.from({ length: 204 }, (_, i) => now - day + 10 + i);
	assert.equal(pacing(extra, now).resumeAt, now + 14);
});

test("CSV includes pending and protected rows, preserves long IDs and omits profile names", () => {
	const reviewed = reviewQueue(
		[
			row(original, ""),
			row("", "pending"),
			row("42", "other", 'Comma, "quotes"\nnewline'),
		],
		[decision(original, "", "whitelisted")],
		new Set(),
	);
	const header = "Username,ID,Review Status,Reason,Recorded At,Whitelisted\r\n";
	assert.equal(resultsCsv([]), header);
	assert.equal(
		resultsCsv(reviewed),
		header +
			",'1900123456789012345,whitelisted,Whitelisted in XFun,2026-12-16T12:00:00.000Z,true\r\n" +
			"pending,,pending,,,false\r\n" +
			'other,42,protected,"Comma, ""quotes""\nnewline",,false\r\n',
	);
});

test("CSV protects spreadsheet formulas independent of quoting, leading whitespace and Unicode", () => {
	for (const reason of [
		"=1+1",
		"+123",
		"-12",
		"@user",
		"\t=CMD",
		"  =CMD",
		"＝1",
		"＠name",
	]) {
		const csv = resultsCsv([
			{ ...row("1", "target", reason), status: "protected", at: 0 },
		]);
		assert.ok(csv.includes(`protected,'${reason},,false`));
	}
	assert.ok(
		resultsCsv([
			{ ...row("1", "target", '=IF(1,"yes","no")'), status: "protected" },
		]).includes('"\'=IF(1,""yes"",""no"")"'),
	);
});

test("importing saved results retains precise IDs and only queues pending accounts", () => {
	const rows = [
		row(original, "Ada"),
		row(reassigned, "Bee"),
		row("1"),
		row("", "Cee", "Follows you"),
		row("", "Dee"),
	];
	const saved = reviewQueue(
		rows,
		[
			decision(reassigned, "Bee", "whitelisted"),
			decision("1", "", "unfollowed"),
			decision("", "Dee", "skipped"),
		],
		new Set(),
	);
	const imported = parseCleanupCsv(resultsCsv(saved));
	assert.equal(imported.skipped, 0);
	assert.equal(imported.duplicates, 0);
	assert.deepEqual(
		imported.rows.map(({ id, handle }) => [id, handle]),
		rows.map(({ id, handle }) => [id, handle]),
	);
	assert.deepEqual(
		imported.rows.filter((r) => !r.reason).map((r) => r.handle),
		["Ada"],
	);
	assert.equal(imported.rows[1].reason, "Whitelisted");
});
