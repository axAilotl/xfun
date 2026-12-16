import { handleOf } from "../filters/accounts.js";
import { ageDays, ratioOf } from "../filters/rules.js";

export const POST = 'article[data-testid="tweet"]';

export function linkHandle(link) {
	if (!link || link.origin !== location.origin) return null;
	return handleOf(/^\/([^/]+)\/?$/.exec(link.pathname)?.[1]);
}

export function postInfo(article, needText) {
	const header = article.querySelector('[data-testid="User-Name"]');
	if (
		!header ||
		header.closest(POST) !== article ||
		header.closest('[data-testid="quoteTweet"]')
	)
		return null;
	const handle = linkHandle(header.querySelector("a[href]"));
	if (!handle) return null;
	const path = header.querySelector("time")?.closest("a")?.pathname;
	const id = /^\/\w+\/status\/(\d+)/.exec(path)?.[1];
	const body =
		needText || !id ? article.querySelector('[data-testid="tweetText"]') : null;
	let text = "";
	if (
		body?.closest(POST) === article &&
		!body.closest('[data-testid="quoteTweet"], [role="link"]')
	) {
		// X also renders some emoji as images with alt text.
		if (body.querySelector("img[alt]")) {
			const copy = body.cloneNode(true);
			for (const img of copy.querySelectorAll("img[alt]"))
				img.replaceWith(img.alt);
			text = copy.textContent;
		} else text = body.textContent;
	}
	return { handle, key: `${handle}/${id ?? text}`, text };
}

const compact = new Intl.NumberFormat("en", {
	notation: "compact",
	maximumFractionDigits: 1,
});
export function stats(user) {
	const days = ageDays(user.createdAt);
	const ratio = ratioOf(user);
	const parts = [];
	if (days !== null)
		parts.push(
			days < 1
				? "New today"
				: days < 365
					? `${days}d old`
					: `${Math.floor(days / 365)}y old`,
		);
	if (user.followers !== null)
		parts.push(
			`${compact.format(user.followers)} follower${user.followers === 1 ? "" : "s"}`,
		);
	if (user.following && user.followedBy) parts.push("Mutual");
	else if (user.following) parts.push("Following");
	else if (user.followedBy) parts.push("Follows you");
	const detail = [];
	if (user.followingCount !== null)
		detail.push(`${user.followingCount} following`);
	if (ratio !== null) detail.push(`${ratio.toFixed(1)}× following ratio`);
	if (user.posts !== null) detail.push(`${user.posts} posts`);
	if (user.shared !== null) detail.push(`${user.shared} shared followers`);
	return { label: parts.join(" · "), title: detail.join(" · ") };
}
