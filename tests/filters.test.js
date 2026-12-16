import assert from "node:assert/strict";
import test from "node:test";
import {
	collectProfiles,
	isTimeline,
	profile,
} from "../src/filters/accounts.js";
import {
	ageDays,
	compile,
	defaults,
	readSettings,
	reasonsFor,
} from "../src/filters/rules.js";
import { normalizeWord } from "../src/mute/word.js";

const now = Date.UTC(2026, 3, 1);
const day = 86400000;
const post = {
	handle: "author",
	user: {
		followers: 0,
		followingCount: 20,
		createdAt: now - day,
		name: "Author",
		bio: "🌵",
	},
	text: "A post about new music",
};
const reasons = (options, input = post) =>
	reasonsFor(input, compile(options), now);

test("clean install has no active rules, exceptions, badges or migration", () => {
	assert.deepEqual(reasons({}), []);
	assert.deepEqual(
		readSettings({
			minDays: -5,
			minFollowers: "10",
			match: "other",
			maxRatio: Infinity,
			profileWords: [],
			badges: 1,
		}),
		defaults,
	);
	assert.deepEqual(reasons({ minDays: 0, minFollowers: 0, maxRatio: 0 }), []);
});

test("age, followers and ratio work independently and combine only as configured", () => {
	assert.deepEqual(reasons({ minDays: 2 }), ["1 day old"]);
	assert.deepEqual(reasons({ minFollowers: 1 }), ["0 followers"]);
	assert.deepEqual(reasons({ maxRatio: 19 }), ["Following ratio above 19×"]);
	assert.deepEqual(reasons({ minDays: 1, maxRatio: 20 }), []);
	assert.deepEqual(reasons({ match: "all", minDays: 1, minFollowers: 1 }), []);
	assert.equal(
		reasons({ match: "all", minDays: 2, minFollowers: 1 }).length,
		2,
	);
	assert.equal(
		reasons({ match: "any", minDays: 1, minFollowers: 1 }).length,
		1,
	);
	assert.equal(
		reasons({ minFollowers: 10 }, { ...post, user: { followers: 10 } }).length,
		0,
	);
});

test("invalid or missing data does not turn into a zero or a new account", () => {
	for (const date of [null, NaN, 0, now + 1])
		assert.equal(ageDays(date, now), null);
	assert.equal(ageDays(now, now), 0);
	assert.deepEqual(
		reasons(
			{ minDays: 7, minFollowers: 40, maxRatio: 3 },
			{ handle: "author" },
		),
		[],
	);
	const user = profile({
		handle: "author",
		followers: "",
		followingCount: 30,
		createdAt: "yesterday",
	});
	assert.equal(user.followers, null);
	assert.deepEqual(
		reasons(
			{ match: "all", minDays: 7, minFollowers: 40, maxRatio: 3 },
			{ ...post, user },
		),
		[],
	);
});

test("keywords are scoped, case insensitive and support commas, newlines and emoji", () => {
	assert.deepEqual(reasons({ postWords: "🌵", profileWords: "music" }), []);
	assert.deepEqual(
		reasons({ postWords: "other, NEW MUSIC", profileWords: "example\n🌵" }),
		["Profile contains “🌵”", "Post contains “new music”"],
	);
	assert.equal(reasons({ profileWords: "auth" }).length, 1);
	assert.deepEqual(reasons({ enabled: false, profileWords: "auth" }), []);
});

test("viewer, trusted handles and relationships beat every rule", () => {
	const settings = {
		minDays: 20,
		postWords: "music",
		profileWords: "author",
		maxRatio: 1,
	};
	assert.deepEqual(reasons({ ...settings, allowed: "@OTHER, @AuTHor" }), []);
	assert.deepEqual(reasons(settings, { ...post, viewer: post.handle }), []);
	for (const key of ["following", "followedBy", "self"]) {
		assert.deepEqual(
			reasons(settings, { ...post, user: { ...post.user, [key]: true } }),
			[],
		);
	}
});

test("extract only account fields and keep tweet dates separate from account dates", () => {
	const data = {
		data: {
			items: [
				{
					created_at: new Date(now).toUTCString(),
					core: {
						user_results: {
							result: {
								__typename: "User",
								core: {
									screen_name: "AuthOR",
									name: "A",
									created_at: new Date(now - day).toUTCString(),
								},
								legacy: {
									followers_count: 0,
									normal_followers_count: 9,
									friends_count: 22,
									description: "About",
									following: true,
									other_data: "ignored",
								},
								relationship_perspectives: {
									following: false,
									followed_by: true,
								},
							},
						},
					},
				},
				{ user: { legacy: { screen_name: "Other", followers_count: "60" } } },
				{ __typename: "UserUnavailable" },
			],
		},
	};
	const users = collectProfiles(data);
	assert.equal(users.length, 2);
	assert.deepEqual(
		users.find((user) => user.handle === "author"),
		{
			handle: "author",
			name: "A",
			createdAt: now - day,
			bio: "About",
			followers: 0,
			followingCount: 22,
			posts: null,
			shared: null,
			following: false,
			followedBy: true,
			self: null,
		},
	);
	assert.equal(users.find((user) => user.handle === "other").createdAt, null);
});

test("observe only expected X response paths", () => {
	assert.ok(
		isTimeline("https://x.com/i/api/graphql/abc/HomeTimeline?features=abc"),
	);
	assert.ok(isTimeline("https://api.x.com/graphql/ab/TweetDetail"));
	for (const url of [
		"https://x.com.example.org/i/api/graphql/abc/HomeTimeline",
		"https://x.com/i/api/graphql/abc/DirectMessages",
		"https://x.com/home",
		"bogus",
	])
		assert.equal(isTimeline(url), false);
});

test("reject empty, multiline or overlong quick mutes without truncating", () => {
	for (const value of [" ", "a\nb", "a".repeat(141), null])
		assert.equal(normalizeWord(value), null);
	assert.equal(normalizeWord("   #topic 🌵 "), "#topic 🌵");
});
