// Smoke test of a development run of the shell (its debug build keeps DevTools). An installed
// release build has DevTools off; release.yml drives it with tests/installer-smoke.ps1.
//
//     node tests/installer-smoke.mjs <devtools-port> [screenshot-folder]
//
// The installed shell was started with WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS set to
// --remote-debugging-port=<port>. This drives its real page through the DevTools protocol:
// the injected configuration, the first-run screen, creating the administrator, and the
// signed-in overview. The administrator password is random and never printed.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";

const port = Number(process.argv[2]);
const shots = process.argv[3];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function applicationPage() {
  const deadline = Date.now() + 15 * 60_000;
  let seen = "no answer from the DevTools port";
  while (Date.now() < deadline) {
    try {
      const pages = await (
        await fetch(`http://127.0.0.1:${String(port)}/json/list`)
      ).json();
      seen = JSON.stringify(pages.map((item) => [item.type, item.url]));
      const page = pages.find((item) => item.url === "http://tauri.localhost/");
      if (page) return page;
    } catch (error) {
      // The WebView is not up yet.
      seen = String(error);
    }
    await wait(2000);
  }
  throw new Error(`APPLICATION_WINDOW_NOT_OPENED; last seen: ${seen}`);
}

const page = await applicationPage();
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve) =>
  socket.addEventListener("open", resolve, { once: true }),
);
let next = 0;
const pending = new Map();
const errors = [];
socket.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    pending.get(message.id)(message);
    pending.delete(message.id);
  }
  if (
    message.method === "Log.entryAdded" &&
    message.params.entry.level === "error"
  )
    errors.push(message.params.entry.text.slice(0, 200));
});
const send = (method, params = {}) =>
  new Promise((resolve) => {
    const id = ++next;
    pending.set(id, resolve);
    socket.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (expression) =>
  (
    await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
  ).result.result.value;
const until = async (expression, seconds) => {
  for (let i = 0; i < seconds; i++) {
    if (await evaluate(expression)) return;
    await wait(1000);
  }
  throw new Error(`TIMEOUT: ${expression}`);
};
const shot = async (name) => {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  const reply = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(
    `${shots}/${name}.png`,
    Buffer.from(reply.result.data, "base64"),
  );
};

await send("Runtime.enable");
await send("Log.enable");
await send("Page.enable");

const configuration = await evaluate(
  "JSON.stringify(globalThis.__CV_CLIENT_CONFIGURATION__ ?? null)",
);
const client = JSON.parse(configuration);
assert.equal(client.profile, "standalone");
assert.equal(client.release_kind, "installed");
assert.match(client.api_origin, /^http:\/\/127\.0\.0\.1:\d+$/u);
assert.equal(
  await evaluate("Object.isFrozen(globalThis.__CV_CLIENT_CONFIGURATION__)"),
  true,
);

await until("document.body.innerText.includes('Thiết lập lần đầu')", 120);
await shot("1-setup");
const password = randomBytes(18).toString("base64url");
const fill = (label, value) =>
  evaluate(`(() => {
    const tag = [...document.querySelectorAll('label')].find((l) => l.textContent.trim() === ${JSON.stringify(label)});
    const input = document.getElementById(tag.htmlFor);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
await fill("Tên cơ quan", "Cơ quan kiểm thử bộ cài (dữ liệu tổng hợp)");
await fill("Tên đăng nhập của quản trị viên", "quantri");
await fill("Mật khẩu", password);
await fill("Nhập lại mật khẩu", password);
await evaluate(
  "document.querySelector('.setup-attestation button[role=checkbox]').click()",
);
await until("!document.querySelector('button.signin-submit').disabled", 10);
await evaluate("document.querySelector('button.signin-submit').click()");
await until(
  "document.body.innerText.includes('Tổng quan') && document.body.innerText.includes('Quản trị viên')",
  120,
);
await shot("2-overview");
const blocked = errors.filter((text) =>
  /Content Security Policy|Refused/u.test(text),
);
assert.deepEqual(blocked, [], "the page was refused a resource");
socket.close();
console.log(
  "INSTALLER_SMOKE: configuration injected, first run, administrator signed in",
);
