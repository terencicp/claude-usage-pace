// Claude Usage Pace - DOM helpers and UI wiring
(() => {
  "use strict";

  const ns = (window.__usagePace = window.__usagePace || {});

  // Only write when the value differs, so the mutation observer settles.
  ns.setStyle = function setStyle(el, property, value) {
    if (el.style.getPropertyValue(property) !== value) el.style.setProperty(property, value, "important");
  };

  // Claude reserves wide fixed columns either side of each bar. Fit the label
  // column to its text, padding the shorter labels so the bars still start
  // together; content.js narrows the percent column the same way.
  ns.widenBars = function widenBars(bars) {
    const labels = [];
    for (const pb of bars) {
      const label = ns.findLimitRow(pb)?.firstElementChild;
      if (!label || label.contains(pb)) continue;
      ns.setStyle(label, "width", "max-content");
      const width = label.getBoundingClientRect().width;
      if (width) labels.push({ label, width }); // rows in a collapsed panel have no box
    }
    const widest = Math.max(...labels.map(({ width }) => width));
    for (const { label, width } of labels) {
      ns.setStyle(label, "margin-inline-end", `${(widest - width).toFixed(1)}px`);
    }
  };

  // Claude folds model limits (Fable) under the weekly row. Open each mounted
  // toggle through its own click handler, retrying while the page is still
  // hydrating (early clicks are ignored), and leave it alone once it has been
  // open so a manual collapse sticks until the page renders the toggle again.
  // Claude's toggle only carries aria-controls while open, so don't require it.
  const WEEKLY_TOGGLE_SELECTOR = '[data-testid="pace-week"] > :first-child button[aria-expanded]';
  const EXPAND_RETRY_MS = 1000;
  const EXPAND_MAX_ATTEMPTS = 15;
  const weeklyToggles = new WeakMap();
  ns.expandWeeklyLimits = function expandWeeklyLimits() {
    for (const toggle of document.querySelectorAll(WEEKLY_TOGGLE_SELECTOR)) {
      let state = weeklyToggles.get(toggle);
      if (!state) {
        weeklyToggles.set(toggle, (state = { done: false, attempts: 0, lastClick: 0 }));
        // Any real click means the person has taken over this toggle.
        toggle.addEventListener("click", (event) => { if (event.isTrusted) state.done = true; }, true);
      }
      if (state.done) continue;
      if (toggle.getAttribute("aria-expanded") !== "false") {
        state.done = true;
        continue;
      }
      // Wait between clicks so a slow re-render isn't toggled back closed.
      if (state.attempts >= EXPAND_MAX_ATTEMPTS || Date.now() - state.lastClick < EXPAND_RETRY_MS) continue;
      state.attempts++;
      state.lastClick = Date.now();
      toggle.click();
      setTimeout(expandWeeklyLimits, EXPAND_RETRY_MS + 50);
    }
  };

  function walkRow(pb, maxDepth, onRow) {
    let row = pb.parentElement;
    for (let i = 0; row && i < maxDepth; i++, row = row.parentElement) {
      const barCount = row.querySelectorAll(ns.USAGE_BAR_SELECTOR).length;
      if (barCount > 1) return null;
      const result = onRow(row);
      if (result !== undefined) return result;
    }
    return null;
  }

  function findReset(pb) {
    return walkRow(pb, 10, (row) => {
      for (const span of row.querySelectorAll("span")) {
        if (!span.children.length && ns.RESET_TEXT_RE.test((span.textContent || "").trim())) {
          return { row, span };
        }
      }
      return undefined;
    });
  }
  ns.findResetSpan = (pb) => findReset(pb)?.span ?? null;
  ns.findLimitRow = (pb) => findReset(pb)?.row ?? null;

  ns.renameLimitLabel = function renameLimitLabel(pb) {
    const labels = {
      "current session": "Session limit",
      "this week": "Weekly limit",
      "fable": "Fable (weekly)",
    };
    walkRow(pb, 10, (row) => {
      for (const span of row.querySelectorAll("span")) {
        // The weekly label now lives in a button with an icon. Update just
        // its text node so React's toggle and accessibility wiring survive.
        const button = span.querySelector?.("button[aria-expanded]");
        if (button) {
          for (const node of button.childNodes) {
            const replacement = node.nodeType === 3 && labels[node.textContent.trim().toLowerCase()];
            if (replacement) {
              node.textContent = replacement;
              return true;
            }
          }
        }
        if (span.children.length) continue;
        const text = (span.textContent || "").trim();
        const replacement = labels[text.toLowerCase()]
          || text.replace(/^Up to (\d+%) of your weekly limit$/i, "$1 of weekly limit");
        if (replacement !== text) {
          span.textContent = replacement;
          return true;
        }
      }
      return undefined;
    });
  };

  // Keep the deadline separate from the rounded label so our own DOM changes
  // never restart the countdown or reduce the precision of pace calculations.
  const resetCountdowns = new WeakMap();
  ns.updateResetCountdown = function updateResetCountdown(pb) {
    const span = ns.findResetSpan(pb);
    if (!span) return null;
    const text = span.textContent.trim();
    let state = resetCountdowns.get(span);
    if (!state || text !== state.displayedText) {
      const timing = ns.elapsedAndKind(text, pb);
      if (!timing || !Number.isFinite(timing.remainingMin) || timing.remainingMin < 0) {
        if (state && span.title === state.title) span.title = "";
        resetCountdowns.delete(span);
        return text;
      }
      state = {
        resetAt: Date.now() + timing.remainingMin * 60_000,
        label: ns.detectLocale(text) === "es" ? "Se restablece en" : "Resets in",
      };
      state.title = new Intl.DateTimeFormat(ns.detectLocale(text), {
        weekday: "long", year: "numeric", month: "long", day: "numeric",
        hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short",
      }).format(state.resetAt);
      resetCountdowns.set(span, state);
    }
    const remainingMin = Math.max(0, (state.resetAt - Date.now()) / 60_000);
    state.displayedText = `${state.label} ${ns.formatResetCountdown(remainingMin)}`;
    if (span.textContent !== state.displayedText) span.textContent = state.displayedText;
    if (span.title !== state.title) span.title = state.title;
    return `${state.label} ${remainingMin} min`;
  };

  // Extra feedback belongs to its own limit, leaving Claude's weekly headline intact.
  const feedback = new Map();
  ns.updateLimitFeedback = function updateLimitFeedback(pb, usagePct, result, resetText) {
    const row = ns.findLimitRow(pb);
    const locale = ns.detectLocale(resetText);
    const isFable = /\bfable\b/i.test(row?.textContent || "");
    const label = isFable ? "Fable (weekly)" : result?.kind === "session"
      ? locale === "es" ? "Sesión actual" : "Session limit" : null;
    const text = label && row ? ns.limitForecast(usagePct, result, label, locale) : null;
    let state = feedback.get(pb);
    if (!text) {
      state?.message.remove();
      feedback.delete(pb);
      return;
    }
    if (state && (state.row !== row || !state.message.isConnected)) {
      state.message.remove();
      feedback.delete(pb);
      state = null;
    }
    if (!state) {
      const message = document.createElement("p");
      message.setAttribute("data-pace-feedback", "1");
      Object.assign(message.style, {
        fontSize: "14px", lineHeight: "1.45", margin: "8px 0 16px",
        maxWidth: "100%", textWrap: "pretty",
      });
      row.insertAdjacentElement("afterend", message);
      state = { row, message };
      feedback.set(pb, state);
    }
    if (state.message.textContent !== text) state.message.textContent = text;
    const color = ns.isDarkTheme(pb) ? "#b9b9b9" : "#646464";
    if (state.message.dataset.color !== color) {
      state.message.style.color = color;
      state.message.dataset.color = color;
    }
    const title = locale === "es" ? "Estimación basada en que tu ritmo medio de uso se mantenga."
      : "Estimate assumes your average usage rate continues.";
    if (state.message.title !== title) state.message.title = title;
  };

  ns.cleanupLimitFeedback = function cleanupLimitFeedback(bars) {
    const current = new Set(bars);
    for (const [pb, state] of feedback) {
      if (!pb.isConnected || !current.has(pb)) {
        state.message.remove();
        feedback.delete(pb);
      }
    }
  };

  // WeakMap-based cache so mutation feedback loops self-terminate.
  const lastApplied = new WeakMap();
  ns.applyStyle = function applyStyle(fill, color) {
    if (lastApplied.get(fill) === color) return;
    fill.style.setProperty("background-color", color, "important");
    fill.style.setProperty("background-image", "none", "important");
    lastApplied.set(fill, color);
  };

  const lastTrackApplied = new WeakMap();
  ns.applyTrackStyle = function applyTrackStyle(pb, color) {
    const trackColor = ns.trackColor(color, ns.isDarkTheme(pb));
    if (lastTrackApplied.get(pb) === trackColor) return;
    pb.style.setProperty("background-color", trackColor, "important");
    pb.style.setProperty("background-image", "none", "important");
    lastTrackApplied.set(pb, trackColor);
  };

  ns.findUsedSpan = function findUsedSpan(pb) {
    return walkRow(pb, 6, (row) => {
      for (const s of row.querySelectorAll("span")) {
        if (
          s.hasAttribute("data-pace-used") ||
          s.hasAttribute("data-pace-line")
        )
          continue;
        if (s.hasAttribute("data-pace-augmented")) return s;
        if (s.children.length === 0) {
          const t = (s.textContent || "").trim();
          if (ns.USED_TEXT_RE.test(t)) return s;
        }
      }
      return undefined;
    });
  };

  ns.augmentUsedSpan = function augmentUsedSpan(usedSpan, usagePct, result, color, resetText) {
    let inner = usedSpan.querySelector(":scope > [data-pace-used]");
    let paceLine = usedSpan.querySelector(":scope > [data-pace-line]");
    if (!usedSpan.dataset.paceLocale) {
      usedSpan.dataset.paceLocale = ns.detectLocale(resetText, usedSpan.textContent);
    }
    if (!inner || !paceLine) {
      usedSpan.textContent = "";
      usedSpan.setAttribute("data-pace-augmented", "1");
      for (const [property, value] of [["display", "inline-flex"], ["flex-direction", "column"],
        ["align-items", "flex-end"], ["line-height", "1.15"]]) {
        usedSpan.style.setProperty(property, value, "important");
      }
      inner = document.createElement("span");
      inner.setAttribute("data-pace-used", "1");
      paceLine = document.createElement("span");
      paceLine.setAttribute("data-pace-line", "1");
      paceLine.style.setProperty("font-size", "0.78em", "important");
      paceLine.style.setProperty("margin-top", "1px", "important");
      usedSpan.append(inner, paceLine);
    }

    const es = usedSpan.dataset.paceLocale === "es";
    const paceText = `${es ? "Ritmo" : "Pace"}: ${ns.formatPace(result.pace)}`;
    if (inner.textContent !== paceText) inner.textContent = paceText;
    const lineText = `${usagePct}% ${es ? "usado" : "used"}`;
    if (paceLine.textContent !== lineText) paceLine.textContent = lineText;
    if (inner.dataset.appliedColor !== color) {
      inner.style.setProperty("color", color, "important");
      inner.dataset.appliedColor = color;
    }
  };

  // Replace Claude's "Now: day 6 of 7" caption with faint day dividers inside
  // the weekly bars. The caption is the only visible sibling of the meter.
  ns.markDays = function markDays(pb, weekly) {
    for (const el of pb.parentElement?.parentElement?.children || []) {
      if (el.tagName === "SPAN" && !el.hasAttribute("aria-hidden") && el.style.display !== "none") {
        el.style.setProperty("display", "none", "important");
      }
    }
    let marks = pb.querySelector(":scope > [data-pace-days]");
    if (!weekly) {
      marks?.remove();
      return;
    }
    if (!marks) {
      marks = document.createElement("div");
      marks.setAttribute("data-pace-days", "");
      Object.assign(marks.style, { position: "absolute", inset: "0", pointerEvents: "none" });
      pb.appendChild(marks);
    }
    const color = ns.isDarkTheme(pb) ? "rgb(255 255 255 / 0.22)" : "rgb(0 0 0 / 0.2)";
    if (marks.dataset.color === color) return;
    const stops = [];
    for (let day = 1; day < 7; day++) {
      const at = `${(day / 7 * 100).toFixed(3)}%`;
      stops.push(`transparent calc(${at} - 0.5px)`, `${color} calc(${at} - 0.5px)`,
        `${color} calc(${at} + 0.5px)`, `transparent calc(${at} + 0.5px)`);
    }
    marks.style.backgroundImage = `linear-gradient(to right, ${stops.join(", ")})`;
    marks.dataset.color = color;
  };

  ns.isDarkTheme = function isDarkTheme(pb) {
    // Inspect the page surface, excluding the bar's own tinted background.
    for (let node = pb.parentElement; node; node = node.parentElement) {
      const m = getComputedStyle(node).backgroundColor.match(/[\d.]+/g);
      if (!m || m.length < 3) continue;
      const alpha = m.length >= 4 ? parseFloat(m[3]) : 1;
      if (alpha < 0.95) continue;
      const [r, g, b] = m.slice(0, 3).map(Number);
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      return lum < 128;
    }
    const root = document.documentElement;
    if (root.classList.contains("dark") || root.dataset.theme === "dark") return true;
    if (root.classList.contains("light") || root.dataset.theme === "light") return false;
    return matchMedia("(prefers-color-scheme: dark)").matches;
  };
})();
