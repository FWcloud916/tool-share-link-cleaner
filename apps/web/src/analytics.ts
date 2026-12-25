/**
 * GA4, loaded only after the visitor agrees.
 *
 * Hard rule: nothing the user pastes may reach analytics. page_location is fixed
 * to origin + pathname (no query, no hash), the referrer is dropped, and events
 * carry no parameters derived from input.
 */
import { loadChoice, saveChoice, watchChoice, type Choice } from "./consent-choice.js";

const GA_ID = "G-GS7VQ93K1G";

/** True after consent was withdrawn on a page where gtag.js ran. */
let blocked = false;

type Gtag = (...args: unknown[]) => void;
declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: Gtag;
  }
}

function load(): void {
  if (window.gtag || blocked || location.hostname !== "link-cleaner.imfw.dev") return;
  window.dataLayer = window.dataLayer ?? [];
  window.gtag = function gtag() {
    // gtag.js requires the arguments object itself, not an array copy.
    // eslint-disable-next-line prefer-rest-params
    window.dataLayer!.push(arguments);
  };
  window.gtag("js", new Date());
  window.gtag("config", GA_ID, {
    page_location: location.origin + location.pathname,
    page_referrer: "",
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  });
  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;
  document.head.append(script);
}

/**
 * Withdraws consent on a page where gtag.js already ran. gtag.js queues events and
 * sends them in batches, so an in-page CSP makes the browser refuse what is queued.
 * The CSP lasts until the next page; 'self' keeps /api/resolve working.
 */
function stop(): void {
  if (window.gtag && !blocked) {
    blocked = true;
    const meta = document.createElement("meta");
    meta.httpEquiv = "Content-Security-Policy";
    meta.content = "connect-src 'self'; img-src 'self' data: blob:; frame-src 'none'";
    document.head.append(meta);
  }
  // Set on .imfw.dev, so this also clears the ID shared with the other subdomains.
  const host = location.hostname.split(".");
  for (const cookie of document.cookie.split(";")) {
    const name = (cookie.split("=")[0] ?? "").trim();
    if (!name.startsWith("_ga")) continue;
    document.cookie = `${name}=; Max-Age=0; path=/`;
    for (let i = 0; i < host.length - 1; i++) {
      document.cookie = `${name}=; Max-Age=0; path=/; domain=.${host.slice(i).join(".")}`;
    }
  }
}

const sent = new Set<string>();

/** Sends a parameterless event at most once per page view. */
export function trackOnce(name: "tool_start" | "tool_result_action"): void {
  if (!window.gtag || blocked || sent.has(name)) return;
  sent.add(name);
  window.gtag("event", name);
}

export function initAnalytics(): void {
  const banner = document.getElementById("consent");
  const status = document.getElementById("consent-status");
  const clear = banner?.querySelector<HTMLButtonElement>('[data-consent="clear"]');
  const opener = document.getElementById("consent-open");
  /** Kept in memory so the choice still holds for this page when cookies are unavailable. */
  let current: Choice | null = null;

  function show(open: boolean, message = ""): void {
    if (!banner || !status || !clear) return;
    banner.hidden = !open;
    status.textContent = message;
    status.hidden = !message;
    clear.hidden = current === null;
  }
  function sync(choice: Choice | null): void {
    current = choice;
    if (choice === "granted") load();
    else if (window.gtag) stop();
    show(choice === null);
  }

  banner?.querySelectorAll<HTMLButtonElement>("[data-consent]").forEach((button) => {
    button.addEventListener("click", () => {
      current = button.dataset.consent === "clear" ? null : (button.dataset.consent as Choice);
      saveChoice(current);
      if (current === "granted") load();
      else stop();
      if (current) {
        show(false);
        opener?.focus({ preventScroll: true });
      } else {
        show(true, "已清除選擇，目前不收集使用統計。");
        banner.focus();
      }
    });
  });
  opener?.addEventListener("click", () => {
    show(true, current ? `目前的選擇：${current === "granted" ? "同意" : "不同意"}` : "目前沒有選擇，不收集使用統計。");
    banner?.focus();
  });
  watchChoice(sync);
  sync(loadChoice());
}
