import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { app, boot } from "../h3_standalone/static/app.js";

const read = path => readFile(new URL(path, import.meta.url), "utf8");
const main = await read("../../web/main.js");

test("standalone declares host limits without emulating a ComfyUI canvas or queue", async t => {
  assert.deepEqual(app.h3psHost, { windowed: false, comfyMemory: false, workflowMedia: false });
  assert.equal(app.queuePrompt, undefined); assert.equal(app.canvas, undefined);
  const old = globalThis.document;
  globalThis.document = { documentElement: { dataset: {} } };
  t.after(() => { globalThis.document = old; });
  const calls = [];
  app.registerExtension({ setup() { calls.push("setup"); }, commands: [{ id: "h3-prompt-studio.open", function() { calls.push("open"); } }] });
  await boot();
  assert.deepEqual(calls, ["setup", "open"]);
  assert.equal(document.documentElement.dataset.h3StandaloneReady, "true");
});

test("shared host guards hide Comfy-only actions and preserve the standalone shell", () => {
  assert.match(main, /\[data-comfy-memory-action\].*hidden = !HOST_CAPABILITIES.comfyMemory/);
  assert.match(main, /if \(!HOST_CAPABILITIES.windowed\) fullscreen = true/);
  assert.match(main, /function closeStudio\(\) \{\s*if \(!HOST_CAPABILITIES.windowed\) return false/);
  assert.match(main, /function installLauncher\(\) \{\s*if \(!HOST_CAPABILITIES.windowed\) return/);
  assert.match(main, /return HOST_CAPABILITIES.workflowMedia &&/);
  assert.match(main, /!HOST_CAPABILITIES.comfyMemory \|\| writerAutoVramApplies/);
});

test("standalone does not intercept Editor, Composer or menu Escape handling", async () => {
  const boot = await read("../h3_standalone/static/boot.js");
  const labels = await read("../h3_standalone/static/host_labels.js");
  assert.doesNotMatch(boot, /standalone_shell|keydown|MutationObserver/);
  assert.doesNotMatch(labels, /comfy-memory-action/);
  assert.match(main, /if \(openComposer \|\| openEditor\) return/);
});

test("managed GGUF styles use the shared theme and type tokens", async () => {
  const css = await read("../h3_standalone/static/managed_gguf.css");
  assert.doesNotMatch(css, /#[a-f0-9]{3,8}\b|font-size:\s*[\d.]+px/i);
  const shared = (await Promise.all(["tokens", "foundation", "themes/dark", "themes/light"].map(name => read(`../../web/styles/${name}.css`)))).join("\n");
  for (const [, token] of css.matchAll(/var\((--h3ps-[\w-]+)\)/g)) assert.ok(shared.includes(token + ":"), token);
  assert.match(css, /height: calc\(29px \* var\(--h3ps-interface-scale\)\)/);
});

test("empty Local GGUF labels are not model paths and Escape stays inside its menu", async t => {
  const { Window } = await import("happy-dom");
  const { startManagedGGUF } = await import("../h3_standalone/static/managed_gguf.js");
  const win = new Window({settings:{disableCSSFileLoading:true}});
  const globals = { document:win.document, MutationObserver:win.MutationObserver,
    fetch:async () => ({ok:true,json:async () => ({config:{},discovery:{roots:[],files:[]}})}) };
  for (const [key,value] of Object.entries(globals)) {
    const saved = Object.getOwnPropertyDescriptor(globalThis,key);
    t.after(() => saved ? Object.defineProperty(globalThis,key,saved) : delete globalThis[key]);
    Object.defineProperty(globalThis,key,{configurable:true,value});
  }
  t.after(() => win.close());
  document.body.innerHTML = `
    <div data-provider-panel="direct">
      <header class="h3ps-settings-section-heading"><strong></strong></header>
      <div class="h3ps-installed-model-control">
        <select data-installed-model><option>Scanning models…</option></select>
      </div>
    </div>`;
  startManagedGGUF();
  await new Promise(resolve => setImmediate(resolve));
  const summary = document.querySelector("[data-lite-model-summary]");
  assert.match(summary.textContent,/Choose an existing model GGUF/);
  assert.equal(summary.title,"");
  document.querySelector("[data-installed-model]").innerHTML = '<option value="models/A.gguf">Model A</option>';
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(summary.title,"models/A.gguf");
  let escapes = 0;
  document.addEventListener("keydown",() => escapes++);
  const button = document.querySelector(".h3-lite-add-control button");
  const escape = () => button.dispatchEvent(new win.KeyboardEvent("keydown",{key:"Escape",bubbles:true}));
  button.click();
  assert.equal(button.getAttribute("aria-expanded"),"true");
  escape();
  assert.equal(button.getAttribute("aria-expanded"),"false");
  assert.equal(escapes,0);
  escape();
  assert.equal(escapes,1);
});
