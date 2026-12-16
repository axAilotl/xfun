export const listURL = "https://x.com/settings/muted_keywords";
export const addPath = "/settings/add_muted_keyword";

export function normalizeWord(value) {
	if (typeof value !== "string") return null;
	const word = value.trim();
	if (!word || [...word].length > 140 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(word))
		return null;
	return word;
}
