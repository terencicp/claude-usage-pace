// Run with Playwright on NODE_PATH. Uses only a local fixture, no account state.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const root = path.join(__dirname, "..");
const fixture = fs.readFileSync(path.join(__dirname, "claude-usage.html"), "utf8");
// Minimal native utilities from the supplied Claude markup.
const nativeCSS = `
  * { box-sizing: border-box; }
  body { margin: 24px; background: #202020; color: #eee; font: 16px Arial; }
  ul { list-style: none; margin: 0; padding: 0; } h3 { margin: 0; }
  .flex { display: flex; } .flex-col { flex-direction: column; }
  .flex-wrap { flex-wrap: wrap; } .flex-1 { flex: 1 1 0%; }
  .w-full { width: 100%; } .w-52 { width: 208px; } .w-46 { width: 184px; }
  .w-fit { width: fit-content; } .w-1 { width: 4px; } .w-3\\.5 { width: 14px; }
  .w-0\\.5 { width: 2px; }
  .min-w-32 { min-width: 128px; } .min-w-20 { min-width: 80px; }
  [class~="min-w-[min(18rem,100%)]"] { min-width: min(18rem, 100%); }
  .\\@container { container-type: inline-size; }
  @container (min-width: 36rem) { [class~="@xl:min-w-44"] { min-width: 176px; } }
  .shrink-0 { flex-shrink: 0; } .items-center { align-items: center; }
  .items-start { align-items: flex-start; }
  .justify-between { justify-content: space-between; }
  .justify-center { justify-content: center; } .justify-end { justify-content: flex-end; }
  .gap-6, .gap-lg { gap: 24px; } .gap-md { gap: 16px; } .gap-xs, .gap-1 { gap: 4px; }
  .gap-1\\.5 { gap: 6px; } .gap-x-lg { column-gap: 24px; }
  .gap-y-sm { row-gap: 8px; } .gap-y-xs { row-gap: 4px; }
  .pt-md { padding-top: 16px; } .pb-md { padding-bottom: 16px; }
  .pt-4 { padding-top: 16px; } .pt-1\\.5 { padding-top: 6px; }
  .ps-6 { padding-inline-start: 24px; } .px-2 { padding-inline: 8px; }
  .py-1\\.5 { padding-block: 6px; } .-mx-2 { margin-inline: -8px; }
  .-my-1\\.5 { margin-block: -6px; } .-ms-0\\.5 { margin-inline-start: -2px; }
  .mt-1\\.5 { margin-top: 6px; } .ms-auto { margin-inline-start: auto; }
  .inline-flex { display: inline-flex; } .block { display: block; }
  .relative { position: relative; } .absolute { position: absolute; }
  .inset-0 { inset: 0; } .inset-x-0 { left: 0; right: 0; } .top-full { top: 100%; }
  .-inset-y-1 { top: -4px; bottom: -4px; } .start-1 { left: 4px; } .top-0 { top: 0; }
  .top-4\\.5 { top: 18px; } .h-4\\.5 { height: 18px; } .z-1 { z-index: 1; }
  .h-full { height: 100%; } .h-2 { height: 8px; } .h-px { height: 1px; }
  .overflow-hidden { overflow: hidden; } .rounded-full { border-radius: 999px; }
  .bg-accent { background: #2c3a4d; } .bg-fill-accent { background: #2f7fe0; }
  .bg-ground { background: #202020; } .bg-fill-primary { background: #eee; }
  .bg-border { background: #333; } .border-s { border-inline-start: 1px solid #555; }
  .border-b { border-bottom: 1px solid #555; }
  .whitespace-nowrap { white-space: nowrap; } .text-end { text-align: end; }
  .text-footnote { font-size: 14px; } .text-caption { font-size: 12px; }
  .text-secondary { color: #bdbdb4; } .break-words { overflow-wrap: break-word; }
  button { color: inherit; background: none; border: 0; font: inherit; padding: 0; }
  [hidden] { display: none !important; }
`;

(async () => {
  const browser = await chromium.launch({ headless: true, channel: process.env.PACE_BROWSER_CHANNEL || "chrome" });
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 750 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setContent(`<style>${nativeCSS}</style>${fixture}`);
    // Model Claude's native panel behavior and retain the actual toggle node.
    await page.evaluate(() => {
      const toggle = document.querySelector('button[aria-controls]');
      const panelId = toggle.getAttribute("aria-controls");
      window.nativeToggle = toggle;
      // Claude renders the weekly section collapsed, with aria-controls only
      // while open, and its click handler only attaches after hydration, so
      // the extension's first click is lost.
      const setExpanded = (expanded) => {
        toggle.setAttribute("aria-expanded", String(expanded));
        if (expanded) toggle.setAttribute("aria-controls", panelId);
        else toggle.removeAttribute("aria-controls");
        document.getElementById(panelId).hidden = !expanded;
      };
      setExpanded(false);
      setTimeout(() => toggle.addEventListener("click", () => {
        setExpanded(toggle.getAttribute("aria-expanded") !== "true");
      }), 300);
    });
    for (const file of ["pace_config.js", "pace_parsing.js", "pace_dom.js", "content.js"]) {
      await page.addScriptTag({ path: path.join(root, file) });
    }
    await page.waitForFunction(() => document.querySelectorAll("[data-pace-augmented]").length === 3);

    await page.waitForFunction(() => window.nativeToggle.getAttribute("aria-expanded") === "true");
    assert.equal(await page.locator('[data-testid="pace-week-scoped"]').isVisible(), true);
    assert.equal((await page.locator('button[aria-controls]').textContent()).trim(), "Weekly limit");
    assert.equal(await page.locator('[data-testid="week-products"]').isVisible(), false);
    assert.equal(await page.getByText("50% of weekly limit", { exact: true }).isVisible(), true);
    // Bars start together right after the widest label and end together,
    // using more of the row than Claude's fixed 208px label column allows.
    async function checkBarWidth() {
      await page.waitForTimeout(150); // the extension's next debounced pass
      const bounds = await page.locator('[role="meter"]').evaluateAll((bars) => bars
        .map((bar) => bar.getBoundingClientRect()).filter((r) => r.width).map((r) => ({ x: r.x, right: r.right })));
      assert.ok(bounds.every((b) => Math.abs(b.x - bounds[0].x) < 1 && Math.abs(b.right - bounds[0].right) < 1),
        JSON.stringify(bounds));
      assert.ok(bounds[0].x < 24 + 208 && bounds[0].right > 1000 - 24 - 120, JSON.stringify(bounds));
    }
    await checkBarWidth();
    // Day dividers replace the "Now: ..." captions, on the weekly bars only.
    assert.equal(await page.getByText(/^Now:/).count(), 3);
    assert.equal(await page.getByText(/^Now:/).filter({ visible: true }).count(), 0);
    assert.deepEqual(await page.locator('[role="meter"]').evaluateAll((bars) => bars
      .map((bar) => Boolean(bar.querySelector("[data-pace-days]")))), [false, true, false, true]);
    assert.deepEqual(await page.locator("[data-pace-used]").allTextContents(), ["Pace: 9%", "Pace: 117%", "Pace: 36%"]);
    assert.equal(await page.evaluate(() => window.nativeToggle === document.querySelector('button[aria-controls]')), true);
    const fills = await page.locator('[role="meter"]').evaluateAll((bars) => bars.map((bar) => ({
      value: bar.getAttribute("aria-valuenow"),
      color: getComputedStyle(bar.firstElementChild).backgroundColor,
      radius: getComputedStyle(bar.firstElementChild).borderTopRightRadius,
    })));
    assert.deepEqual(fills.map((f) => f.value), ["3", "46", "7", "14"]);
    // The Claude Code share of the week has no reset window of its own.
    assert.notEqual(fills[2].color, fills[1].color);
    // Fills end square below 95% and keep Claude's rounded end from there up.
    assert.deepEqual(fills.map((f) => f.radius), ["0px", "0px", "0px", "0px"]);
    await page.evaluate(() => document.querySelectorAll('[role="meter"]')[2].setAttribute("aria-valuenow", "95"));
    await page.waitForFunction(() => getComputedStyle(document.querySelectorAll('[role="meter"]')[2].firstElementChild).borderTopRightRadius !== "0px");
    await page.screenshot({ path: "/tmp/claude-usage-layout-fixed.png", fullPage: true });

    // A fresh week: Claude renders the weekly meter at 0% with no fill at all.
    // It still gets a pace, a green track and uncolored day dividers.
    const greenTrack = await page.evaluate(() => {
      const weekly = document.querySelectorAll('[role="meter"]')[1];
      weekly.querySelector(":scope > :not([data-pace-days])").remove();
      weekly.setAttribute("aria-valuenow", "0");
      return getComputedStyle(document.querySelectorAll('[role="meter"]')[0]).backgroundColor;
    });
    await page.waitForFunction(() => document.querySelectorAll("[data-pace-used]")[1].textContent === "Pace: 0%");
    await page.waitForTimeout(150);
    const fresh = await page.evaluate(() => {
      const weekly = document.querySelectorAll('[role="meter"]')[1];
      return {
        track: getComputedStyle(weekly).backgroundColor,
        days: getComputedStyle(weekly.querySelector("[data-pace-days]")).backgroundColor,
        used: document.querySelectorAll("[data-pace-line]")[1].textContent,
      };
    });
    assert.deepEqual(fresh, { track: greenTrack, days: "rgba(0, 0, 0, 0)", used: "0% used" });

    await page.getByRole("button", { name: "Weekly limit" }).click();
    await page.waitForTimeout(1500);
    // A manual collapse is respected rather than reopened.
    assert.equal(await page.locator('[data-testid="pace-week-scoped"]').isVisible(), false);
    await page.getByRole("button", { name: "Weekly limit" }).click();
    assert.equal(await page.locator('[data-testid="pace-week-scoped"]').isVisible(), true);

    // Native data changes and panel replacement must be picked up independently.
    await page.evaluate(() => {
      const panel = document.querySelector('[data-testid="pace-week-scoped"]');
      panel.replaceWith(panel.cloneNode(true));
      document.querySelectorAll('[role="meter"]')[3].setAttribute("aria-valuenow", "65");
      document.querySelectorAll('[role="meter"]')[3].firstElementChild.style.transform = "translateX(-35%)";
    });
    await page.waitForFunction(() => document.querySelectorAll("[data-pace-line]")[2].textContent === "65% used");
    assert.match(await page.locator("[data-pace-feedback]").textContent(), /Fable.*could hit the limit/);
    await checkBarWidth();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({ path: "/tmp/claude-usage-layout-mobile.png", fullPage: true });

    // Recoloring bars and renaming labels must settle.
    await page.waitForTimeout(150);
    const mutations = await page.evaluate(async () => {
      let count = 0;
      const observer = new MutationObserver((records) => { count += records.length; });
      observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
      await new Promise((resolve) => setTimeout(resolve, 350));
      observer.disconnect();
      return count;
    });
    assert.equal(mutations, 0);
    assert.deepEqual(errors, []);
    console.log("Browser checks passed: Fable shown by default, full-width bars, day dividers, pace labels and colors, native toggle, panel replacement, forecasts, mobile, mutation stability.");
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
