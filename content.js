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
    const bars = document.querySelectorAll(ns.USAGE_BAR_SELECTOR);
    ns.cleanupLimitFeedback(bars);
    for (const pb of bars) {
      ns.renameLimitLabel(pb);
      const fill = pb.firstElementChild;
      const usagePct = parseInt(pb.getAttribute("aria-valuenow") || "0", 10);
      const resetText = ns.updateResetCountdown(pb);
      // Bars with no usage or no reset window of their own stay neutral grey.
      const result = usagePct > 0 && fill ? ns.computePace(usagePct, resetText, pb) : null;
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
      const usedSpan = result && ns.findUsedSpan(pb);
      if (usedSpan) ns.augmentUsedSpan(usedSpan, usagePct, result, color, resetText);
    }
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
    attributeFilter: ["style", "class", "data-theme", "aria-valuenow"],
  });

  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", schedule);
  setInterval(schedule, ns.RECHECK_INTERVAL_MS);
})();
