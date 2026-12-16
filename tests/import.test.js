import assert from "node:assert/strict";
import test from "node:test";
import { isProfileHandle, parseCleanupCsv } from "../src/cleanup/import.js";

test("padded legacy CSV accepts the last unquoted bio, BOM, escaped quotes and quoted line breaks", () => {
	const csv = [
		"\uFEFF handle, id , name , profile_url, bio",
		" @SampleOne , 1800000000000000001 , Example One, https://x.com/SampleOne , art, code, travel",
		' sampleTwo, 1800000000000000002, "A ""quoted"",\r\ntwo-line name" , https://twitter.com/SampleTwo, "description\r\ncontinues"',
		"",
	].join("\r\n");
	assert.deepEqual(parseCleanupCsv(csv), {
		rows: [
			{
				handle: "SampleOne",
				id: "1800000000000000001",
				name: "Example One",
				reason: "",
			},
			{
				handle: "sampleTwo",
				id: "1800000000000000002",
				name: 'A "quoted",\ntwo-line name',
				reason: "",
			},
		],
		duplicates: 0,
		skipped: 0,
		hasRelationships: false,
	});
});

test("X Tools exports distinguish counts from relationships and preserve spreadsheet text IDs", () => {
	const csv = [
		"Username,ID,Profile URL,Name,Description,Followers,Following,Account Protected,Follows Me,I Follow,Decision,Whitelisted",
		"SampleOne,'1800000000000000001,https://x.com/SampleOne,Example,,1,0,false,false,true,review,false",
		'"\'@SampleTwo","=""1800000000000000002""",https://x.com/i/user/1800000000000000002,,text,100,2,no,0,1,none,0',
		'SampleThree,="1800000000000000003",https://x.com/SampleThree,,,10,25,YES,false,true,review,false',
		"SampleFour,4,,,,500,5,false,YES,true,review,false",
		"SampleFive,5,,,,3,0,false,false,N,none,false",
		"SampleSix,6,,,,50,0,false,false,yes,keep,false",
		"SampleSeven,7,,,,50,1,false,true,y,keep,true",
	].join("\n");
	const { rows, skipped, duplicates, hasRelationships } = parseCleanupCsv(csv);
	assert.equal(skipped, 0);
	assert.equal(duplicates, 0);
	assert(hasRelationships);
	assert.equal(rows[1].handle, "SampleTwo");
	assert.deepEqual(
		rows.slice(0, 3).map((row) => row.id),
		["1800000000000000001", "1800000000000000002", "1800000000000000003"],
	);
	assert.deepEqual(
		rows.map((row) => row.reason),
		[
			"",
			"",
			"Private account",
			"Follows you",
			"Not following",
			"Keep",
			"Whitelisted",
		],
	);
	const counts = parseCleanupCsv("Username,Following,Followers\nSample,0,1");
	assert(!counts.hasRelationships);
	assert.equal(counts.rows[0].reason, "");
});

test("all explicit safety signals must be known and even duplicate columns can block a row", () => {
	for (const header of [
		"I Follow",
		"Follows me",
		"Account Protected",
		"Whitelisted",
		"Keep",
		"Decision",
		"Review Status",
	]) {
		const { rows } = parseCleanupCsv(
			[`Username,${header}`, "SampleOne,?", "SampleTwo", "SampleThree,"].join(
				"\n",
			),
		);
		assert.equal(rows.length, 3);
		assert(rows.every((row) => row.reason));
	}
	const { rows } = parseCleanupCsv(
		"Username,Follows Me,Is Follower\nSample,0,1",
	);
	assert.equal(rows[0].reason, "Follows you");
	assert(
		parseCleanupCsv("Handle,I Follow,Bio\nSample,yes,no,extra").rows[0].reason,
	);
});

test("re-importing an exported queue only offers pending, unprotected entries", () => {
	const { rows, hasRelationships } = parseCleanupCsv(
		[
			"Username,ID,Review Status,Reason,Recorded At,Whitelisted",
			"SampleOne,'1800000000000000001,pending,,,false",
			"SampleTwo,2,done,,2026-01-01,false",
			"SampleThree,3,skipped,,,false",
			"SampleFour,4,protected,Follows you,,false",
			"SampleFive,5,pending,,,true",
			"SampleSix,6,completed,,,true",
			"SampleSeven,7,,,,false",
			"SampleEight,8,other,,,false",
			"SampleNine,9,pending,,,",
			"SampleTen,10,pending,,,false",
			"SampleTen,10,done,,,false",
		].join("\n"),
	);
	assert(!hasRelationships);
	assert.deepEqual(
		rows.filter((row) => !row.reason).map((row) => row.handle),
		["SampleOne"],
	);
	assert.equal(rows[4].reason, "Whitelisted");
	assert.equal(rows[5].reason, "Whitelisted");
});

test("optional identifiers bridge safely and exclusions survive duplicate order", () => {
	for (const records of [
		["@Sample,,Example,false", ",100,,true", "SAMPLE,100,,false"],
		["SAMPLE,100,,false", ",100,,true", "@Sample,,Example,false"],
		[",100,,true", "@Sample,,Example,false", "SAMPLE,100,,false"],
	]) {
		const csv = [
			"Screen Name,User ID,Display Name,Whitelisted",
			...records,
		].join("\n");
		const { rows, skipped, duplicates } = parseCleanupCsv(csv);
		assert.equal(duplicates, 2);
		assert.equal(skipped, 0);
		assert.equal(rows.length, 1);
		assert.equal(rows[0].id, "100");
		assert.equal(rows[0].handle.toLowerCase(), "sample");
		assert.equal(rows[0].name, "Example");
		assert.equal(rows[0].reason, "Whitelisted");
	}
});

test("conflicting IDs or handles block all linked records including aliases and URL conflicts", () => {
	const input = [
		"Handle,ID,Profile URL",
		"First,1,",
		"first,2,",
		"Second,2,",
		"Second,3,",
		",3,",
		"Third,4,https://x.com/Fourth",
		"Fourth,,",
		"Fifth,5,https://x.com/i/user/6",
		",6,",
		"Ordinary,7,https://x.com/ordinary",
	];
	const { rows, skipped, duplicates } = parseCleanupCsv(input.join("\n"));
	assert.equal(skipped, 0);
	assert.equal(duplicates, 6);
	assert.equal(rows.length, 4);
	assert(rows.slice(0, 3).every((row) => row.reason.startsWith("Conflicting")));
	assert.equal(rows[3].reason, "");
});

test("skips invalid identifiers, reserved paths and off-site URLs without opening a protected duplicate", () => {
	const invalid = [
		"ID,Handle,Profile URL,Whitelisted",
		"0,Zero,,true",
		"1.8e+18,Number,,true",
		"001,Leading,,false",
		"1,bad-name,,false",
		"2,@home,,false",
		"3,@Settings,,false",
		",,https://x.com/i,false",
		",,https://x.com/valid/status/1,false",
		",,https://x.com.invalid/Sample,false",
		",,javascript:alert(1),false",
		"4,abc def,,true",
		",,,false",
	];
	const result = parseCleanupCsv(
		[
			...invalid,
			"4,Example,,false",
			",Number,,false",
			",@Good_name,,false",
			"100,,,false",
			",,https://x.com/i/user/101,false",
			",,https://mobile.twitter.com/Another?s=20,false",
		].join("\n"),
	);
	assert.equal(result.skipped, invalid.length - 1);
	assert.equal(result.duplicates, 0);
	const [first, second, ...good] = result.rows;
	assert(first.reason && second.reason);
	assert.deepEqual(good, [
		{ id: "", handle: "Good_name", name: "", reason: "" },
		{ id: "100", handle: "", name: "", reason: "" },
		{ id: "101", handle: "", name: "", reason: "" },
		{ id: "", handle: "Another", name: "", reason: "" },
	]);
	for (const handle of [
		"i",
		"HOME",
		"about",
		"messages",
		"notifications",
		"@Sample",
		"1234567890123456",
		"sample/other",
		null,
	])
		assert.equal(isProfileHandle(handle), false);
	assert.equal(isProfileHandle("Example_123"), true);
});

test("refuses unreadable or unrecognized inputs without returning partial candidates", () => {
	for (const text of [
		null,
		"",
		"\0",
		"Name,Score\nSample,10",
		'Handle\nSample\n"broken',
		'Handle\n"Valid"oops',
	])
		assert.throws(() => parseCleanupCsv(text), /CSV|column/i);
});
