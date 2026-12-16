// Only the fields used by XFun cross from the page into the extension.
export const ACCOUNT_EVENT = "xfun:profiles";
export function handleOf(value) {
	return typeof value === "string" && /^[a-zA-Z0-9_]{1,15}$/.test(value)
		? value.toLowerCase()
		: null;
}

function count(value) {
	if (typeof value === "string" && /^\d+$/.test(value)) value = Number(value);
	return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function flag(value) {
	return typeof value === "boolean" ? value : null;
}

function label(value) {
	return typeof value === "string" ? value.slice(0, 512) : "";
}

export function profile(raw) {
	const handle = handleOf(raw?.handle);
	if (!handle) return null;
	return {
		handle,
		name: label(raw.name),
		bio: label(raw.bio),
		followers: count(raw.followers),
		followingCount: count(raw.followingCount),
		posts: count(raw.posts),
		shared: count(raw.shared),
		following: flag(raw.following),
		followedBy: flag(raw.followedBy),
		self: flag(raw.self),
		createdAt: count(raw.createdAt),
	};
}

function fromUser(user) {
	const { core, legacy = user, relationship_perspectives: relation } = user;
	const handle = core?.screen_name ?? legacy?.screen_name;
	if (!handle || !legacy) return null;
	return profile({
		handle,
		name: core?.name ?? legacy.name,
		bio: legacy.description ?? user.profile_bio?.description,
		followers: legacy.followers_count ?? legacy.normal_followers_count,
		followingCount: legacy.friends_count,
		posts: legacy.statuses_count,
		shared: user.mutual_followers?.count,
		following: relation?.following ?? legacy.following,
		followedBy: relation?.followed_by ?? legacy.followed_by,
		self: relation?.is_self ?? legacy.is_self,
		createdAt: Date.parse(core?.created_at ?? legacy.created_at),
	});
}

// Timelines wrap users in several layers (including reposts and visibility
// results). Discover users, then match each rendered post by its actual author.
export function collectProfiles(payload) {
	const profiles = new Map();
	const stack = [payload];
	while (stack.length) {
		const item = stack.pop();
		if (!item || typeof item !== "object") continue;
		if (
			item.__typename === "User" ||
			item.legacy?.screen_name ||
			item.core?.screen_name ||
			(item.screen_name &&
				(item.followers_count != null || item.friends_count != null))
		) {
			const user = fromUser(item);
			if (user) profiles.set(user.handle, user);
			continue;
		}
		for (const child of Object.values(item)) {
			if (child && typeof child === "object") stack.push(child);
		}
	}
	return [...profiles.values()];
}

const operations = new Set([
	"HomeTimeline",
	"HomeLatestTimeline",
	"TweetDetail",
	"TweetResultByRestId",
	"SearchTimeline",
	"UserTweets",
	"UserTweetsAndReplies",
	"UserMedia",
	"Likes",
	"Bookmarks",
	"BookmarkFolderTimeline",
	"ListLatestTweetsTimeline",
	"CommunityTweetsTimeline",
	"Retweeters",
	"Favoriters",
	"UserByScreenName",
	"UserByRestId",
	"Following",
	"Followers",
]);

export function isTimeline(url) {
	if (!url || !URL.canParse(url)) return false;
	const { origin, pathname } = new URL(url);
	if (!/^https:\/\/(?:(?:api|www)\.)?(?:x|twitter)\.com$/.test(origin))
		return false;
	const operation = /^\/(?:i\/api\/)?graphql\/[^/]+\/([^/]+)$/.exec(pathname);
	if (operation) return operations.has(operation[1]);
	return /^\/(?:i\/api\/)?(?:2\/(?:timeline\/|search\/adaptive\.json)|1\.1\/statuses\/home_timeline\.json)/.test(
		pathname,
	);
}
