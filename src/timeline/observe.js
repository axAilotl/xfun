import {
	ACCOUNT_EVENT,
	collectProfiles,
	isTimeline,
} from "../filters/accounts.js";

// Runs in the page world. Observe completed timeline responses only. Never
// replace X's payload, read request headers, or issue a network request.
function publish(data) {
	const profiles = collectProfiles(data);
	if (profiles.length)
		document.dispatchEvent(
			new CustomEvent(ACCOUNT_EVENT, { detail: JSON.stringify(profiles) }),
		);
}

function report(error) {
	console.warn("XFun could not read a timeline response.", error.name);
}

async function readCopy(response) {
	if (response.ok && isTimeline(response.url))
		publish(await response.clone().json());
}

const originalFetch = window.fetch;
window.fetch = async function (...args) {
	const response = await Reflect.apply(originalFetch, this, args);
	readCopy(response).catch(report);
	return response;
};

function readXHR() {
	if (this.status !== 200 || !isTimeline(this.responseURL)) return;
	try {
		if (this.responseType === "json") publish(this.response);
		else if (!this.responseType || this.responseType === "text")
			publish(JSON.parse(this.responseText));
	} catch (error) {
		report(error);
	}
}

const originalSend = XMLHttpRequest.prototype.send;
XMLHttpRequest.prototype.send = function (...args) {
	this.addEventListener("load", readXHR, { once: true });
	return Reflect.apply(originalSend, this, args);
};
