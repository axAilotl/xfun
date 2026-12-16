export const defaults = Object.freeze({
	enabled: true,
	minDays: 0,
	minFollowers: 0,
	match: "any",
	maxRatio: 0,
	profileWords: "",
	postWords: "",
	allowed: "",
	badges: false,
});

const limits = { minDays: 36500, minFollowers: 1000000000, maxRatio: 1000000 };
export function readSettings(source) {
	const settings = { ...defaults };
	for (const [key, fallback] of Object.entries(defaults)) {
		const value = source?.[key];
		if (typeof value !== typeof fallback) continue;
		if (key === "match" && value !== "all" && value !== "any") continue;
		if (
			key in limits &&
			!(Number.isInteger(value) && value >= 0 && value <= limits[key])
		)
			continue;
		if (typeof value === "string" && value.length > 5000) continue;
		settings[key] = value;
	}
	return settings;
}

function terms(text) {
	return text
		.toLowerCase()
		.split(/[,\n]/)
		.map((s) => s.trim())
		.filter(Boolean);
}

export function compile(source) {
	const settings = readSettings(source);
	return {
		...settings,
		allowed: new Set(terms(settings.allowed).map((h) => h.replace(/^@/, ""))),
		profileWords: terms(settings.profileWords),
		postWords: terms(settings.postWords),
	};
}

export function ageDays(createdAt, now = Date.now()) {
	if (
		!Number.isFinite(createdAt) ||
		createdAt < Date.UTC(2006, 0) ||
		createdAt > now
	)
		return null;
	return Math.floor((now - createdAt) / 86400000);
}

export function ratioOf(user) {
	if (user?.followingCount == null || user.followers == null) return null;
	return user.followingCount / Math.max(1, user.followers);
}

export function protectedAuthor(handle, user, viewer, settings) {
	return (
		handle === viewer ||
		settings.allowed.has(handle) ||
		user?.following === true ||
		user?.followedBy === true ||
		user?.self === true
	);
}

function matchWord(words, text) {
	const lower = text.toLowerCase();
	return words.find((word) => lower.includes(word));
}

export function reasonsFor(
	{ handle, user, viewer, text = "" },
	settings,
	now = Date.now(),
) {
	if (
		!settings.enabled ||
		!handle ||
		protectedAuthor(handle, user, viewer, settings)
	)
		return [];
	const days = ageDays(user?.createdAt, now);
	const checks = [];
	if (settings.minDays)
		checks.push(
			days !== null && days < settings.minDays
				? days === 0
					? "Under a day old"
					: `${days} day${days === 1 ? "" : "s"} old`
				: null,
		);
	if (settings.minFollowers)
		checks.push(
			user?.followers != null && user.followers < settings.minFollowers
				? `${user.followers} follower${user.followers === 1 ? "" : "s"}`
				: null,
		);
	const ratio = ratioOf(user);
	if (settings.maxRatio)
		checks.push(
			ratio !== null && ratio > settings.maxRatio
				? `Following ratio above ${settings.maxRatio}×`
				: null,
		);
	const reasons =
		settings.match === "all" && checks.includes(null)
			? []
			: checks.filter(Boolean);
	const profile = matchWord(
		settings.profileWords,
		[handle, user?.name, user?.bio].join(" "),
	);
	const post = matchWord(settings.postWords, text);
	if (profile) reasons.push(`Profile contains “${profile}”`);
	if (post) reasons.push(`Post contains “${post}”`);
	return reasons;
}
