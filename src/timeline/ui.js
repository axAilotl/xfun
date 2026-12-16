import { stats } from "./post.js";

export function notice(message, ok) {
	document.querySelector(".xfun-notice")?.remove();
	const toast = document.createElement("div");
	toast.className = "xfun-notice";
	toast.setAttribute("role", ok ? "status" : "alert");
	toast.textContent = message;
	document.body.append(toast);
	setTimeout(() => toast.remove(), ok ? 5000 : 10000);
}

const signatures = new WeakMap();

export function draw(article, state, toggle) {
	const row = article.querySelector(":scope > .xfun-row");
	const filtered = !!state?.reasons.length;
	const collapsed = filtered && !state.revealed;
	article.classList.toggle("xfun-collapsed", collapsed);
	const badge = state?.showStats ? stats(state.user) : null;
	if (!filtered && !badge?.label) {
		row?.remove();
		return;
	}

	const label = filtered
		? `@${state.handle} · ${state.reasons.join(" · ")}`
		: badge.label;
	const title = filtered ? label : badge.title;
	const signature = JSON.stringify([state.key, label, title, collapsed]);
	if (signatures.get(row) === signature) return;

	const next = document.createElement("div");
	next.className = filtered ? "xfun-row xfun-match" : "xfun-row";
	signatures.set(next, signature);
	const summary = document.createElement("span");
	summary.textContent = label;
	summary.title = title;
	next.append(summary);
	if (filtered) {
		const button = document.createElement("button");
		button.type = "button";
		button.textContent = collapsed ? "Show post" : "Hide again";
		button.setAttribute("aria-expanded", String(!collapsed));
		button.addEventListener("click", (event) => {
			event.preventDefault();
			event.stopPropagation();
			toggle();
		});
		next.append(button);
	}
	if (row) row.replaceWith(next);
	else article.prepend(next);
}
