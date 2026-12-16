import assert from "node:assert/strict";
import { resolve } from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { article, feed, settings, timeline } from "./fixtures.js";

let context, page, popup;
const errors = [];
before(async () => {
	const path = resolve("dist/xfun");
	context = await chromium.launchPersistentContext("", {
		channel: "chromium",
		headless: true,
		args: [
			"--no-proxy-server",
			"--host-resolver-rules=MAP * ~NOTFOUND",
			`--disable-extensions-except=${path}`,
			`--load-extension=${path}`,
		],
	});
	context.setDefaultTimeout(6000);
	context.on("weberror", (e) => errors.push(e.error().message));
	await context.route(/^https?:/, (route) => {
		const url = new URL(route.request().url());
		if (url.origin !== "https://x.com") return route.abort();
		if (url.pathname === "/home")
			return route.fulfill({ contentType: "text/html", body: feed });
		if (url.pathname === "/settings/muted_keywords")
			return route.fulfill({ contentType: "text/html", body: settings });
		if (url.pathname === "/i/api/graphql/abc/HomeTimeline")
			return route.fulfill({ json: timeline() });
		return route.abort();
	});
	const worker =
		context.serviceWorkers()[0] ??
		(await context.waitForEvent("serviceworker"));
	page = context.pages()[0];
	await page.goto("https://x.com/home");
	popup = await context.newPage();
	await popup.goto(
		`chrome-extension://${new URL(worker.url()).host}/popup.html`,
	);
	await popup.locator('[name="enabled"]:checked').waitFor();
	await page.bringToFront();
	// Playwright can miss a worker-created tab's initial navigation. Open
	// the actual background tab blank, then navigate after routing attaches.
	await worker.evaluate(() => {
		const create = chrome.tabs.create.bind(chrome.tabs);
		chrome.tabs.create = (options) => {
			if (
				options.url !== "https://x.com/settings/muted_keywords" ||
				options.active !== false
			)
				throw new Error("Unexpected tab");
			return create({ ...options, url: "about:blank" });
		};
	});
	context.on("page", async (tab) => {
		await tab.goto("https://x.com/settings/muted_keywords");
	});
});
after(async () => {
	await context?.close();
	assert.deepEqual(errors, []);
});

test("unpacked extension loads with zero rules and fits Chrome's popup", async () => {
	const size = await popup.locator("body").boundingBox();
	assert.ok(size.height <= 600 && size.width <= 800, JSON.stringify(size));
	assert.equal(await page.locator(".xfun-row").count(), 0);
	assert.equal(
		await popup.locator("input[type=number]:placeholder-shown").count(),
		3,
	);
});

test("rendered feed responds to popup settings and real fetch/XHR callbacks", async () => {
	const data = await page.evaluate(async () => {
		const response = await fetch("/i/api/graphql/abc/HomeTimeline");
		return await response.json();
	});
	assert.equal(data.data.entries.length, 4);
	await popup.locator("[name=minFollowers]").fill("8");
	await page.locator("#p1.xfun-collapsed").waitFor();
	assert.equal(await page.locator(".xfun-collapsed").count(), 1);
	assert.equal(
		await page.locator("#p1 [data-testid=tweetText]").isVisible(),
		false,
	);
	await page.getByRole("button", { name: "Show post" }).click();
	assert.equal(
		await page.locator("#p1 [data-testid=tweetText]").isVisible(),
		true,
	);
	await page.getByRole("button", { name: "Hide again" }).click();
	await page.locator("#p1.xfun-collapsed").waitFor();
	await popup.locator("[name=minDays]").fill("1");
	await popup.locator("select").selectOption("all");
	await page.locator("#p1 .xfun-row").waitFor({ state: "detached" });
	await popup.locator("[name=minDays]").fill("9");
	await page.locator("#p1.xfun-collapsed").waitFor();
	await page.reload();
	await page.evaluate(() => {
		const xhr = new XMLHttpRequest();
		xhr.open("GET", "/i/api/graphql/abc/HomeTimeline");
		xhr.responseType = "json";
		xhr.send();
	});
	await page.locator("#p1.xfun-collapsed").waitFor();
});

test("live insertion, recycled rows, user exceptions and pause", async () => {
	await page.evaluate(
		(html) => document.body.insertAdjacentHTML("beforeend", html),
		article("newcomer", 7, "Repeat"),
	);
	await page.locator("#p7.xfun-collapsed").waitFor();
	await page
		.locator("#p7 a")
		.first()
		.evaluate((a) => {
			a.href = "/author";
		});
	await page.locator("#p7 .xfun-row").waitFor({ state: "detached" });
	await popup.getByText("Always show", { exact: true }).click();
	await popup.locator("[name=allowed]").fill("@NEWCOMER");
	await page.locator("#p1 .xfun-row").waitFor({ state: "detached" });
	await popup.getByText("Keywords", { exact: true }).click();
	await popup.locator("[name=postWords]").fill("thoughts");
	await page.locator("#p4.xfun-collapsed").waitFor();
	await popup.locator("[name=enabled]").uncheck();
	await page.locator(".xfun-row").waitFor({ state: "detached" });
	await popup.reload();
	await popup.waitForFunction(
		() => document.querySelector("[name=postWords]").value === "thoughts",
	);
	assert.equal(
		await popup.locator("[name=postWords]").inputValue(),
		"thoughts",
	);
});

test("quoted account and quoted text do not get attributed to the outer post", async () => {
	await page.evaluate(
		(html) => {
			document.body.insertAdjacentHTML("beforeend", html);
		},
		article("author", 8, 'A reply <img alt="💬">').replace(
			"</article>",
			'<div data-testid="quoteTweet"><div data-testid="User-Name"><a href="/newcomer">@newcomer</a></div><div data-testid="tweetText">thoughts</div></div></article>',
		),
	);
	await popup.locator("[name=enabled]").check();
	await popup.locator("[name=badges]").check();
	await page.locator("#p8 .xfun-row").waitFor();
	assert.match(
		await page.locator("#p8 .xfun-row").textContent(),
		/111 followers/,
	);
	await popup.getByText("Keywords", { exact: true }).click();
	await popup.locator("[name=postWords]").fill("💬");
	await page.locator("#p8.xfun-collapsed").waitFor();
});

test("an already muted word is matched without another save", async () => {
	await popup.locator("#word").fill("EXISTING");
	await popup.getByRole("button", { name: "Mute on X" }).click();
	await popup.getByText(/already muted/).waitFor();
	assert.equal(await page.evaluate(() => localStorage.attempts), undefined);
});

test("quick mute uses X’s form once, verifies the entry and closes its own background tab", async () => {
	await popup.locator("#word").fill("green tea");
	await popup.getByRole("button", { name: "Mute on X" }).click();
	await popup
		.getByText("Muted “green tea” on X.", { exact: true })
		.waitFor({ timeout: 18000 });
	assert.equal(await page.evaluate(() => localStorage.word), "green tea");
	assert.equal(await page.evaluate(() => localStorage.attempts), "1");
	assert.equal(context.pages().length, 2);
});

test("an unconfirmed save never reports success or retries", async () => {
	await popup.locator("#word").fill("refused");
	await popup.getByRole("button", { name: "Mute on X" }).click();
	await popup.getByText(/Couldn’t verify/).waitFor({ timeout: 18000 });
	assert.equal(await page.evaluate(() => localStorage.attempts), "2");
	assert.equal(context.pages().length, 3);
});
