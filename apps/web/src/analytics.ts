/**
 * GA4, loaded only after the visitor agrees.
 *
 * Hard rule: nothing the user pastes may reach analytics. page_location is fixed
 * to origin + pathname (no query, no hash), the referrer is dropped, and events
 * carry no parameters derived from input.
 */
const GA_ID = "G-GS7VQ93K1G";
const CONSENT_KEY = "link-cleaner:analytics-consent";

type Gtag = (...args: unknown[]) => void;
declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: Gtag;
  }
}

function readConsent(): string | null {
  try {
    return localStorage.getItem(CONSENT_KEY);
  } catch {
    return null;
  }
}

function load(): void {
  if (window.gtag || location.hostname !== "link-cleaner.imfw.dev") return;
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

const sent = new Set<string>();

/** Sends a parameterless event at most once per page view. */
export function trackOnce(name: "tool_start" | "tool_result_action"): void {
  if (!window.gtag || sent.has(name)) return;
  sent.add(name);
  window.gtag("event", name);
}

export function initAnalytics(): void {
  const banner = document.getElementById("consent");
  const choice = readConsent();
  if (choice === "granted") load();
  if (!banner) return;
  banner.hidden = choice !== null;
  banner.querySelectorAll<HTMLButtonElement>("[data-consent]").forEach((button) => {
    button.addEventListener("click", () => {
      const value = button.dataset.consent ?? "denied";
      try {
        localStorage.setItem(CONSENT_KEY, value);
      } catch {
        // Storage unavailable: the choice lasts for this page view only.
      }
      banner.hidden = true;
      if (value === "granted") load();
    });
  });
}
