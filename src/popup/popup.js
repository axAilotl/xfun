import { readSettings } from "../filters/rules.js";
import { normalizeWord } from "../mute/word.js";

const filters = document.getElementById("filters");
const saved = document.getElementById("saved");
const mute = document.getElementById("mute");
const word = document.getElementById("word");
const result = document.getElementById("result");

const cleanup = document.getElementById("cleanup");
cleanup.addEventListener("click", async () => {
	try {
		await chrome.sidePanel.open({ windowId: chrome.windows.WINDOW_ID_CURRENT });
		window.close();
	} catch {
		// The full page works in Chromium browsers without a side panel.
		await chrome.tabs.create({ url: chrome.runtime.getURL("cleanup.html") });
	}
});

for (const button of filters.querySelectorAll("nav button")) {
	button.addEventListener("click", () => {
		for (const other of filters.querySelectorAll("nav button")) {
			other.setAttribute("aria-pressed", String(other === button));
			document.getElementById(other.getAttribute("aria-controls")).hidden =
				other !== button;
		}
	});
}

function showEnabled() {
	document.getElementById("enabled-label").textContent = filters.elements
		.enabled.checked
		? "On"
		: "Paused";
}

async function updateCount() {
	try {
		const [tab] = await chrome.tabs.query({
			active: true,
			currentWindow: true,
		});
		const { hidden } = await chrome.tabs.sendMessage(tab.id, {
			type: "status",
		});
		document.getElementById("count").textContent =
			`${hidden} hidden in this tab`;
	} catch (error) {
		// A tab outside X has no receiver. Keep the Open X link.
		if (!error.message.includes("Receiving end does not exist"))
			console.warn(error.message);
	}
}

function storageError(error) {
	saved.textContent = "Couldn’t access settings";
	saved.classList.add("error");
	console.error(error.message);
}

async function load() {
	const { settings } = await chrome.storage.local.get("settings");
	const current = readSettings(settings);
	for (const [name, value] of Object.entries(current)) {
		const field = filters.elements.namedItem(name);
		if (field.type === "checkbox") field.checked = value;
		else field.value = value || "";
	}
	showEnabled();
	filters.addEventListener("submit", (event) => event.preventDefault());
	filters.addEventListener("input", async (event) => {
		const field = event.target;
		if (!field.name) return;
		showEnabled();
		if (!field.validity.valid) {
			saved.textContent = "Enter a valid whole number";
			saved.classList.add("error");
			return;
		}
		if (field.type === "checkbox") current[field.name] = field.checked;
		else if (field.type === "number") current[field.name] = Number(field.value);
		else current[field.name] = field.value;
		try {
			await chrome.storage.local.set({ settings: current });
			saved.textContent = "Saved on this device";
			saved.classList.remove("error");
			setTimeout(updateCount, 150);
		} catch (error) {
			storageError(error);
		}
	});
}

mute.addEventListener("submit", async (event) => {
	event.preventDefault();
	const value = normalizeWord(word.value);
	if (!value) {
		result.textContent = "Use one line, up to 140 characters.";
		result.classList.add("error");
		return;
	}
	const submit = mute.querySelector("button");
	if (submit.disabled) return;
	submit.disabled = true;
	word.readOnly = true;
	result.classList.remove("error");
	result.textContent = "Adding to your X mute list…";
	try {
		const reply = await chrome.runtime.sendMessage({
			type: "quick-mute",
			word: value,
		});
		result.textContent = reply.message;
		result.classList.toggle("error", !reply.ok);
		if (reply.ok) word.value = "";
	} catch (error) {
		console.error(error.message);
		result.textContent = "Check your muted words on X before retrying.";
		result.classList.add("error");
	} finally {
		submit.disabled = false;
		word.readOnly = false;
	}
});

load().catch(storageError);
void updateCount();
