import "./style.css";
import { initAnalytics, trackOnce } from "./analytics.js";
import { buildWithCustomParams, clean, needsResolve, parseInput, ParseError } from "@link-cleaner/core";
import type { CustomParam } from "@link-cleaner/core";
import { addOverlayParams, getOverlay, loadEffectiveRules, removeOverlayParam, resetOverlay, splitParamList } from "./rules-store.js";
import { resolveViaApi, WorkerUnavailableError } from "./resolver.js";
import {
  els,
  hideOutput,
  renderCleaned,
  renderCustomChips,
  renderCustomUrl,
  renderOriginal,
  renderRulesList,
  setResolving,
  setStatus,
  showOutput,
  showWorkerUnavailableBanner,
  wireCopyButton,
} from "./dom.js";

const DEBOUNCE_MS = 250;

// Flips once and stays flipped for the rest of the session — see resolver.ts
// for why a single confirmed WorkerUnavailableError should degrade every
// subsequent submission rather than retrying and failing over and over.
let workerAvailable = true;

// Guards against a slow resolve for an earlier paste clobbering a newer one.
let requestToken = 0;

let latestCleanedText = "";
let customParams: CustomParam[] = [];

initAnalytics();
els.copyButton.addEventListener("click", () => trackOnce("tool_result_action"));
els.customCopyButton.addEventListener("click", () => trackOnce("tool_result_action"));

wireCopyButton(els.copyButton, () => latestCleanedText);
wireCopyButton(els.customCopyButton, () => els.customUrl.textContent ?? "");

function updateCustomPreview(): void {
  if (!latestCleanedText || customParams.length === 0) {
    renderCustomUrl(null);
    return;
  }
  try {
    renderCustomUrl(buildWithCustomParams(latestCleanedText, customParams));
  } catch {
    renderCustomUrl(null);
  }
}

function setCleanedText(text: string): void {
  latestCleanedText = text;
  updateCustomPreview();
}

async function handleInput(raw: string): Promise<void> {
  const token = ++requestToken;
  const trimmed = raw.trim();

  if (!trimmed) {
    hideOutput();
    setStatus("");
    setCleanedText("");
    return;
  }

  let parsed;
  try {
    parsed = parseInput(trimmed);
  } catch (err) {
    if (err instanceof ParseError) {
      hideOutput();
      setStatus("看不出這是一個網址，確認貼上的內容裡有完整的連結。", "error");
      return;
    }
    throw err;
  }

  trackOnce("tool_start");
  const rules = loadEffectiveRules();
  const cleanedOriginal = clean(parsed.url, rules);

  showOutput();
  renderOriginal(parsed.url, cleanedOriginal.removed);
  renderCleaned(cleanedOriginal.cleaned, { resolved: false });
  setCleanedText(cleanedOriginal.cleaned);

  const removedCount = cleanedOriginal.removed.length;
  const removedNote = removedCount > 0 ? `，移除了 ${removedCount} 個追蹤參數` : "";

  if (!needsResolve(parsed.url, rules)) {
    setStatus(`已清理${removedNote}`);
    return;
  }

  if (!workerAvailable) {
    setStatus(`無法還原短連結（Worker 目前無法使用），已清理 query 參數${removedNote}`);
    return;
  }

  setStatus("解析中…");
  setResolving(true);

  try {
    const result = await resolveViaApi(parsed.url.toString());
    if (token !== requestToken) return; // a newer paste has since superseded this one

    setResolving(false);

    if (result.method === "failed") {
      setStatus(`無法還原短連結，已清理 query 參數（${result.error ?? "unknown"}）${removedNote}`, "error");
      return;
    }

    if (result.method === "direct") {
      // No redirect came back, so the original URL is unknown. Keep the locally
      // cleaned link and say so instead of claiming it was resolved.
      setStatus(`這次沒有還原：網站沒有回傳轉址${removedNote ? `，已清理${removedNote}` : ""}。如果這是短連結，請稍後再貼一次。`);
      return;
    }

    const finalUrl = new URL(result.final);
    const finalCleaned = clean(finalUrl, rules);
    renderCleaned(finalCleaned.cleaned, { resolved: true });
    setCleanedText(finalCleaned.cleaned);

    const totalRemoved = cleanedOriginal.removed.length + finalCleaned.removed.length;
    setStatus(`已還原並清理${totalRemoved > 0 ? `，共移除 ${totalRemoved} 個追蹤參數` : ""}`);
  } catch (err) {
    if (token !== requestToken) return;
    setResolving(false);

    if (err instanceof WorkerUnavailableError) {
      workerAvailable = false;
      showWorkerUnavailableBanner();
      setStatus(`Worker 目前無法使用，已清理 query 參數（未還原短連結）${removedNote}`, "error");
      return;
    }
    throw err;
  }
}

let debounceHandle: ReturnType<typeof setTimeout> | undefined;
function onInputChanged(): void {
  clearTimeout(debounceHandle);
  const value = els.input.value;
  debounceHandle = setTimeout(() => {
    void handleInput(value);
  }, DEBOUNCE_MS);
}

els.input.addEventListener("input", onInputChanged);
els.input.addEventListener("paste", () => {
  // Let the paste land in the textarea first, then process on the next tick.
  setTimeout(onInputChanged, 0);
});

// --- Custom params (builder) ---------------------------------------------

function renderCustomChipsFromState(): void {
  renderCustomChips(customParams, (key) => {
    customParams = customParams.filter((p) => p.key !== key);
    renderCustomChipsFromState();
    updateCustomPreview();
  });
}
renderCustomChipsFromState();

els.customAddButton.addEventListener("click", () => {
  const key = els.customKeyInput.value.trim();
  const value = els.customValueInput.value;
  if (!key) return;

  customParams = [...customParams.filter((p) => p.key !== key), { key, value }];
  els.customKeyInput.value = "";
  els.customValueInput.value = "";
  els.customKeyInput.focus();

  renderCustomChipsFromState();
  updateCustomPreview();
});

// --- Rules editor -----------------------------------------------------

function renderRulesListFromStorage(): void {
  renderRulesList(getOverlay(), (kind, domain, param) => {
    removeOverlayParam(kind, domain, param);
    renderRulesListFromStorage();
    reapplyCurrentInput();
  });
}
renderRulesListFromStorage();

function reapplyCurrentInput(): void {
  if (els.input.value.trim()) void handleInput(els.input.value);
}

els.rulesAddButton.addEventListener("click", () => {
  const domain = els.rulesDomainInput.value.trim();
  const kind = els.rulesKindSelect.value === "keep" ? "keep" : "domains";
  const params = splitParamList(els.rulesParamsInput.value);
  if (!domain || params.length === 0) return;

  addOverlayParams(kind, domain, params);
  els.rulesDomainInput.value = "";
  els.rulesParamsInput.value = "";

  renderRulesListFromStorage();
  reapplyCurrentInput();
});

els.rulesResetButton.addEventListener("click", () => {
  resetOverlay();
  renderRulesListFromStorage();
  reapplyCurrentInput();
});
