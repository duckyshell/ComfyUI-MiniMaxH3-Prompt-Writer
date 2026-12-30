// Real layout regression (no model needed). With Standalone running and playwright-core
// available, run: node standalone/tests/creative_brief_scroll.cjs http://127.0.0.1:PORT
const { test } = require("node:test");
const assert = require("node:assert/strict");

const url = process.argv[2] || process.env.H3_TEST_STANDALONE_URL;
test("editing an overflowing Creative Brief keeps its last line visible", {
  skip: !url && "Requires a running Standalone test instance",
}, async t => {
  const pw = require("playwright-core");
  const browser = await pw[process.env.H3_TEST_BROWSER || "firefox"].launch({
    executablePath: process.env.H3_TEST_BROWSER_BINARY,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({viewport: {width: 1366, height: 936}});
  await page.goto(url);
  await page.locator('html[data-h3-standalone-shell="ready"]').waitFor();
  await page.locator('[data-mode="Reference"]').click();
  const brief = page.locator("#h3ps-video-brief");
  const text = Array.from({length: 40}, (_, i) => `Line ${i + 1}`).join("\n");
  const state = () => brief.evaluate(async e => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return {
      value: e.value, caret: e.selectionEnd,
      content: e.scrollHeight, height: e.clientHeight, top: e.scrollTop,
      line: parseFloat(getComputedStyle(e).lineHeight),
    };
  });

  await brief.fill(text);
  await brief.press("Control+Home");
  await brief.press("Control+End");
  assert.ok((await state()).top > 0, "precondition: editor scrolled to the caret");
  async function checkLastLine(expected) {
    const s = await state();
    assert.equal(s.value, expected);
    assert.equal(s.caret, expected.length);
    assert.ok(s.content - s.height - s.top <= s.line + 1,
      `last line offscreen: scrollTop ${s.top}, viewport ${s.height}, content ${s.content}`);
  }

  await brief.press("x");
  await checkLastLine(text + "x");
  await brief.press("Enter");
  await brief.press("y");
  await checkLastLine(text + "x\ny");
});
