export function article(handle, id, text) {
	return `<article data-testid="tweet" id="p${id}">
    <div style="display:flex">
      <div data-testid="User-Name">
        <a href="/${handle}">@${handle}</a>
        <a href="/${handle}/status/${id}"><time>1h</time></a>
      </div>
      <div data-testid="tweetText">${text}</div>
    </div>
  </article>`;
}

export const feed = `<!doctype html>
<a data-testid="AppTabBar_Profile_Link" href="/me">Profile</a>
${article("newcomer", 1, "Hello")}
${article("friend", 2, "Hello")}
${article("me", 3, "Hello")}
${article("author", 4, "My thoughts")}
${article("missing", 5, "No metadata")}
`;

export function timeline() {
	const users = ["newcomer", "friend", "me", "author"].map((handle, i) => ({
		__typename: "User",
		core: {
			screen_name: handle,
			created_at: new Date(
				Date.now() - (i === 3 ? 800 : 2) * 86400000,
			).toUTCString(),
		},
		legacy: {
			followers_count: i === 3 ? 111 : 0,
			friends_count: 45,
			description: "bio",
		},
		relationship_perspectives: { following: i === 1, followed_by: false },
	}));
	return {
		data: {
			entries: users.map((user) => ({
				core: { user_results: { result: user } },
			})),
		},
	};
}

// Local X settings fixture. Each write is counted so retries fail the test.
export const settings = `<!doctype html>
<section>
  <a href="/settings/add_muted_keyword" id="add">Add</a>
  <div role="link"><div>existing</div><button>Remove</button></div>
</section>
<script>
const section = document.querySelector("section");
document.getElementById("add").onclick = event => {
  event.preventDefault();
  history.pushState(null, "", "/settings/add_muted_keyword");
  section.innerHTML = '<input name="keyword"><button data-testid="settingsDetailSave" disabled>Save</button>';
  const input = document.querySelector("input");
  const save = document.querySelector("button");
  input.oninput = () => { save.disabled = false; };
  save.onclick = () => {
    localStorage.setItem("attempts", String(Number(localStorage.getItem("attempts")) + 1));
    if (input.value === "refused") return;
    localStorage.setItem("word",input.value);
    history.pushState(null, "", "/settings/muted_keywords");
    section.innerHTML = '<div role="link"><div></div><button>Remove</button></div>';
    section.querySelector("div div").textContent = input.value;
  };
};
</script>`;
