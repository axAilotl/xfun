// This local guard reads rendered controls only. It never acts on the
// profile. Unrecognized layouts cannot confirm a local record.
export function profileControls({ id, handle }) {
	const path = location.pathname.replace(/\/$/, "").toLowerCase();
	const user = handle.toLowerCase();
	const idRoute = id && path === `/i/user/${id}`;
	const handleRoute = user && path === `/${user}`;
	const area =
		document.querySelector('[data-testid="primaryColumn"]') ||
		document.querySelector("main") ||
		document;
	const header = area.querySelector('[data-testid="UserName"]');
	const controls = Array.from(
		area.querySelectorAll(
			'[data-testid$="-follow"],[data-testid$="-unfollow"]',
		),
	).filter((node) => {
		const match = /^(\d+)-(?:un)?follow$/.exec(node.dataset.testid);
		return (
			match &&
			(!id || id === match[1]) &&
			!node.closest('article,[data-testid="UserCell"]') &&
			node.getClientRects().length
		);
	});
	const target = controls.length === 1 ? controls[0] : undefined;
	if (!(idRoute || handleRoute || (!user && target && /^\/\w+$/.test(path))))
		return null;

	if (!header?.getClientRects().length || header.closest("article"))
		return { matches: true };
	const text = header.innerText.toLowerCase();
	if (user && !text.split(/[^a-z0-9_@]+/).includes(`@${user}`))
		return { matches: true };
	const viewer = document.querySelector(
		'[data-testid="AppTabBar_Profile_Link"]',
	);
	return {
		matches: true,
		area,
		target,
		viewer: viewer?.pathname?.replace(/^\//, "").toLowerCase(),
		profile: user || path.slice(1),
		follows: Boolean(
			header.querySelector('[data-testid="userFollowIndicator"]') ||
				/\bfollows you\b/i.test(text),
		),
	};
}

export function visibleProfile(row) {
	const controls = profileControls(row);
	if (!controls) return { matches: false };
	const { viewer, profile, follows, target } = controls;
	const result = { matches: true };
	if (viewer && viewer === profile)
		result.warning = "This is your own profile.";
	else if (follows)
		result.warning = "This account follows you. Skip or whitelist it.";
	else if (
		target?.dataset.testid.endsWith("-unfollow") ||
		/^(?:following|unfollow|pending|requested)\b/i.test(
			target?.innerText.trim() || "",
		)
	)
		result.warning =
			"X still shows Following. Check the profile before recording.";
	else if (target) result.ready = true;
	return result;
}
