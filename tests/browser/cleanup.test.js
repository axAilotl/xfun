import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright";

let context, panel, worker, origin;
const traffic = [];
const errors = [];
const file = (csv) => ({
	name: "review.csv",
	mimeType: "text/csv",
	buffer: Buffer.from(csv),
});
const full =
	"Username,ID,Name,Follows Me,I Follow,Decision,Whitelisted,Account Protected";
const csv = [
	full,
	"example,'1800000000000000001,<img src=x>,false,true,review,false,false",
	"mutual,3,Mutual,true,true,review,false,false",
	"private,4,Private,false,true,review,false,true",
	"kept,5,Kept,false,true,keep,true,false",
	"allowed,6,Always,false,true,review,false,false",
	"second,7,Second,false,true,review,false,false",
	"third,8,Third,false,true,review,false,false",
].join("\n");

before(async () => {
	const build = resolve("dist/xfun");
	context = await chromium.launchPersistentContext("", {
		channel: "chromium",
		headless: true,
		args: [
			"--no-proxy-server",
			"--host-resolver-rules=MAP * ~NOTFOUND",
			`--disable-extensions-except=${build}`,
			`--load-extension=${build}`,
		],
	});
	context.setDefaultTimeout(6500);
	context.on("weberror", (event) => errors.push(event.error().message));
	await context.route(/^https?:/, (route) => {
		const request = route.request();
		const url = new URL(request.url());
		traffic.push(`${request.method()} ${url.pathname}`);
		if (
			url.origin !== "https://x.com" ||
			request.method() !== "GET" ||
			!request.isNavigationRequest()
		)
			return route.abort();
		if (
			["/batchdirect", "/batchconfirm", "/batchgone", "/batchwrong"].includes(
				url.pathname,
			)
		) {
			const name = url.pathname.slice(1);
			const owner = name === "batchwrong" ? "other" : "demoowner";
			return route.fulfill({
				contentType: "text/html",
				body: `<a data-testid="AppTabBar_Profile_Link" href="/${owner}">Profile</a>
				<main><div data-testid="UserName"><div>@${name}</div><span data-testid="userFollowIndicator">Follows you</span></div>
				<button data-testid="999-unfollow">Following</button>
				<button data-testid="userActions">More</button></main>
				<script>
				const name = ${JSON.stringify(name)};
				const indicator = document.querySelector('[data-testid="userFollowIndicator"]');
				const key = 'attempts:' + name;
				if (localStorage.getItem(key) || name === 'batchgone') indicator.remove();
				function applyRemoval() {
					localStorage.setItem(key, String(Number(localStorage.getItem(key)) + 1));
					indicator.remove();
				}
				document.querySelector('[data-testid="userActions"]').onclick = () => {
					const item = document.createElement('button');
					item.setAttribute('role', 'menuitem');
					item.textContent = 'Remove this follower';
					document.body.append(item);
					item.onclick = () => {
						item.remove();
						if (name !== 'batchconfirm') return applyRemoval();
						const dialog = document.createElement('div');
						dialog.setAttribute('role', 'dialog');
						dialog.innerHTML = '<p>Remove this follower?</p><button data-testid="confirmationSheetConfirm">Remove</button>';
						document.body.append(dialog);
						dialog.querySelector('button').onclick = () => {
							dialog.remove();
							applyRemoval();
						};
					};
				};
				</script>`,
			});
		}
		const id = url.pathname.split("/").pop();
		const handle = {
			"1800000000000000001": "example",
			7: "second",
			8: "third",
		}[id];
		if (!handle) return route.abort();
		return route.fulfill({
			contentType: "text/html",
			body: `<main><div data-testid="UserName">@${handle}</div><button data-testid="${id}-unfollow">Following</button></main>`,
		});
	});
	worker =
		context.serviceWorkers()[0] ??
		(await context.waitForEvent("serviceworker"));
	origin = `chrome-extension://${new URL(worker.url()).host}`;
	panel = await context.newPage();
	await panel.setViewportSize({ width: 340, height: 740 });
	await panel.goto(`${origin}/cleanup.html`);
});
after(async () => {
	await context?.close();
	assert.deepEqual(errors, []);
});
test("popup opens the actual Chrome side panel with no network activity", async () => {
	const popup = await context.newPage();
	await popup.goto(`${origin}/popup.html`);
	await popup.click("#cleanup");
	await panel.waitForFunction(
		async () =>
			(await chrome.runtime.getContexts({ contextTypes: ["SIDE_PANEL"] }))
				.length > 0,
	);
	const panels = await worker.evaluate(() =>
		chrome.runtime.getContexts({ contextTypes: ["SIDE_PANEL"] }),
	);
	assert.equal(panels[0]?.documentUrl, `${origin}/cleanup.html`);
	assert.deepEqual(traffic, []);
});
test("CSV import protects mutual, kept, private and Always show entries across reloads", async () => {
	await panel.evaluate(() =>
		chrome.storage.local.set({ settings: { allowed: "@ALLOWED" } }),
	);
	await panel.locator("#file").setInputFiles(file(csv));
	await panel.getByText("3 to review", { exact: true }).waitFor();
	assert.equal(await panel.locator("#excluded").innerText(), "4 protected");
	assert.equal(await panel.locator("#name").innerText(), "<img src=x>");
	assert.equal(await panel.locator("#name img").count(), 0);
	assert.equal(await panel.locator("#identity").innerText(), "@example");
	assert.equal(
		await panel.evaluate(() => document.documentElement.scrollWidth),
		340,
	);
	await panel.locator("#search").fill("third");
	await panel.getByRole("button", { name: "@third" }).click();
	await panel.locator("#identity").getByText("@third").waitFor();
	await panel.click("#keep");
	await panel.getByText("2 to review", { exact: true }).waitFor();
	await panel.reload();
	await panel.getByText("2 to review", { exact: true }).waitFor();
	assert.equal(await panel.locator("#excluded").innerText(), "5 protected");
	assert.deepEqual(traffic, []);
});
test("only an explicit local record advances after a manual change, reusing the profile tab", async () => {
	// Install Playwright's offline route before the new tab's first navigation.
	await panel.evaluate(() => {
		const create = chrome.tabs.create.bind(chrome.tabs);
		chrome.tabs.create = async (options) => {
			window.firstProfile = options.url;
			return create({ ...options, url: "about:blank" });
		};
	});
	const created = context.waitForEvent("page");
	await panel.click("#action");
	const profile = await created;
	const first = await panel.evaluate(() => window.firstProfile);
	assert.equal(first, "https://x.com/i/user/1800000000000000001");
	await profile.goto(first);
	await panel.getByText(/still shows Following/).waitFor();
	assert(await panel.locator("#action").isDisabled());
	assert.equal(await profile.locator("button").innerText(), "Following");
	await profile.locator("button").evaluate((button) => {
		button.dataset.testid = "1800000000000000001-follow";
		button.textContent = "Follow";
	});
	await panel.waitForSelector("#action:enabled");
	// Even after the button enabled, the panel must re-read the profile on save.
	await profile.locator("[data-testid=UserName]").evaluate((el) => {
		el.textContent = "@different";
	});
	await panel
		.locator("#observed")
		.getByText(/Waiting for the matching/)
		.waitFor();
	assert(await panel.locator("#action").isDisabled());
	await profile.locator("[data-testid=UserName]").evaluate((el) => {
		el.textContent = "@example";
	});
	await panel.waitForSelector("#action:enabled");
	assert.equal(
		await panel.locator("#outcomes").innerText(),
		"0 unfollowed · 0 skipped",
	);
	await panel.click("#action");
	await profile.waitForURL("https://x.com/i/user/7");
	await panel.getByText("1 to review", { exact: true }).waitFor();
	await profile
		.locator("[data-testid=UserName]")
		.evaluate((el) => el.append(" Follows you"));
	await panel
		.locator("#observed")
		.getByText(/account follows you/)
		.waitFor();
	assert(await panel.locator("#action").isDisabled());
	await panel.click("#skip");
	await panel.locator("#complete").waitFor();
	const download = panel.waitForEvent("download");
	await panel.click("#export");
	const result = await readFile(await (await download).path(), "utf8");
	assert.match(result, /example,'1800000000000000001,unfollowed,/);
	assert.match(result, /second,7,skipped,/);
	assert.match(result, /third,8,whitelisted,/);
	assert.match(result, /mutual,3,protected,/);
	assert(!result.includes("<img"));
	await panel.click("#undo");
	await panel.getByText("1 to review", { exact: true }).waitFor();
	assert.deepEqual(traffic, [
		"GET /i/user/1800000000000000001",
		"GET /i/user/7",
	]);
});
test("replacement and clearing keep the whitelist and pace counters, malformed files leave queue intact", async () => {
	await panel.locator("#file").setInputFiles(file("Handle,ID\ninvalid!,0"));
	await panel.locator("#error").waitFor();
	assert.equal(await panel.locator("#remaining").innerText(), "1 to review");
	await panel
		.locator("#file")
		.setInputFiles(
			file(
				"handle, id, name, profile_url, bio\nrenamed, 8, Other, https://x.com/renamed, a,b\nexample, 31, New, https://x.com/example, d",
			),
		);
	await panel.click("#accept");
	await panel.locator("#caution").waitFor();
	assert.equal(await panel.locator("#excluded").innerText(), "1 protected");
	await panel.click("#clear");
	await panel.click("#accept");
	await panel.locator("#choose").waitFor();
	assert.equal(
		await panel.locator("#saved-count").innerText(),
		"XFun whitelist · 1",
	);
	await panel.evaluate(async () => {
		const { cleanup } = await chrome.storage.local.get("cleanup");
		if (cleanup.opened.length !== 2) throw Error("launch counters reset");
		cleanup.opened = Array(50).fill(Date.now() - 3000);
		await chrome.storage.local.set({ cleanup });
	});
	await panel.locator("#file").setInputFiles(file(csv));
	await panel.getByText(/Profile opens paused/).waitFor();
	assert(await panel.locator("#action").isDisabled());
	assert.equal(traffic.length, 2);
});

test("separate whitelist preview only adds protections after approval, including ID matches after renaming", async () => {
	await panel.locator("#saved-count").click();
	const whitelist = file("Username,ID\nchanged,'1800000000000000001");
	await panel.locator("#protect-file").setInputFiles(whitelist);
	await panel.getByRole("button", { name: "Cancel" }).click();
	await panel.getByRole("dialog").waitFor({ state: "hidden" });
	assert.equal(await panel.locator("#identity").innerText(), "@example");
	await panel.locator("#protect-file").setInputFiles(whitelist);
	await panel.click("#accept");
	await panel.getByText("XFun whitelist · 2", { exact: true }).waitFor();
	assert.equal(await panel.locator("#identity").innerText(), "@second");
	await panel.reload();
	await panel.getByText("1 to review", { exact: true }).waitFor();
	assert.equal(await panel.locator("#excluded").innerText(), "6 protected");
	assert.equal(traffic.length, 2);
});

test("one approval removes multiple followers, respects protections and stops on account mismatch", async () => {
	await panel.evaluate(() =>
		chrome.storage.local.set({ settings: { allowed: "@allowed" } }),
	);
	await panel.reload();
	await panel.getByText("Remove followers in a batch", { exact: true }).click();
	await panel.getByLabel("Your signed-in X handle").fill("@demoowner");
	await panel
		.getByLabel("Follower CSV")
		.setInputFiles(
			file(
				"handle\n@batchdirect\n@batchconfirm\n@batchgone\n@allowed\n@batchwrong",
			),
		);
	await panel.getByRole("button", { name: "Review batch" }).click();
	await panel
		.getByRole("dialog")
		.getByText(/try to remove up to 4/)
		.waitFor();
	assert.equal(
		traffic.some((entry) => entry.includes("batchdirect")),
		false,
	);
	await panel.getByRole("button", { name: "Start batch" }).click();
	await panel
		.locator("#follower-status")
		.getByText(/2 removed · 2 skipped · 1 remaining.*signed-in account/)
		.waitFor({ timeout: 20000 })
		.catch(async (error) => {
			throw Error(
				JSON.stringify({
					status: await panel.locator("#follower-status").innerText(),
					dialog: await panel
						.locator("#confirm")
						.evaluate((dialog) => [dialog.open, dialog.returnValue]),
					traffic,
				}),
				{ cause: error },
			);
		});
	const batchTab = context
		.pages()
		.find((tab) => new URL(tab.url()).pathname === "/batchwrong");
	assert.ok(batchTab);
	const attempts = await batchTab.evaluate(() =>
		Object.fromEntries(
			Object.entries(localStorage).filter(([key]) =>
				key.startsWith("attempts:"),
			),
		),
	);
	assert.deepEqual(attempts, {
		"attempts:batchdirect": "1",
		"attempts:batchconfirm": "1",
	});
	await batchTab.close();
});
