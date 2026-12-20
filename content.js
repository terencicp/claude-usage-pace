// Claude Usage Pace - main runner
(() => {
  "use strict";

  const ns = window.__usagePace;
  if (!ns) return;

  function processPage() {
    for (const heading of document.querySelectorAll("h2.text-heading-semibold.text-primary")) {
      if ((heading.textContent || "").trim().toLowerCase() === "your usage") {
        heading.textContent = "Claude usage";
      }
    }
    // The per-product breakdown of the week (Claude Code) adds nothing here.
    for (const list of document.querySelectorAll('[data-testid="week-products"]')) {
      ns.setStyle(list, "display", "none");
    }
    const bars = document.querySelectorAll(ns.USAGE_BAR_SELECTOR);
    ns.cleanupLimitFeedback(bars);
    for (const pb of bars) {
      ns.renameLimitLabel(pb);
      // At 0% Claude renders an empty meter, so skip our own day dividers.
      const fill = pb.querySelector?.(":scope > :not([data-pace-days]):not([data-testid='usage-meter-share'])")
        ?? null;
      const usagePct = parseInt(pb.getAttribute("aria-valuenow") || "0", 10);
      const resetText = ns.updateResetCountdown(pb);
      // Bars with no reset window of their own stay neutral grey.
      const result = ns.computePace(usagePct, resetText, pb);
      ns.updateLimitFeedback(pb, usagePct, result, resetText);
      const color = result ? ns.paceColor(result.position) : ns.NEUTRAL_COLOR;
      if (fill) {
        ns.applyStyle(fill, color);
        // A square end marks the exact usage; near full it follows the track's curve.
        const radius = usagePct < 95 ? "0px" : "";
        if (fill.style.borderRadius !== radius) fill.style.borderRadius = radius;
      }
      ns.applyTrackStyle(pb, color);
      ns.markDays(pb, ns.elapsedAndKind(resetText, pb)?.kind === "weekly");
      const usedSpan = ns.findUsedSpan(pb);
      if (usedSpan) {
        ns.setStyle(usedSpan, "min-width", "5.5rem"); // Claude reserves 11rem
        if (result) ns.augmentUsedSpan(usedSpan, usagePct, result, color, resetText);
      }
    }
    // After the labels and countdowns above have their final text.
    ns.widenBars(bars);
    // Last, so a markup change here can never block the bar updates above.
    ns.expandWeeklyLimits();
  }

  let pending = null;
  function schedule() {
    if (pending) return;
    pending = setTimeout(() => {
      pending = null;
      try {
        processPage();
      } catch (e) {
        console.warn("[usage-pace]", e);
      }
    }, 50);
  }
  schedule();

  new MutationObserver(schedule).observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    // aria-expanded/hidden: rows revealed by the weekly toggle need measuring.
    attributeFilter: ["style", "class", "data-theme", "aria-valuenow", "aria-expanded", "hidden"],
  });

  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", schedule);
  setInterval(schedule, ns.RECHECK_INTERVAL_MS);
})();
