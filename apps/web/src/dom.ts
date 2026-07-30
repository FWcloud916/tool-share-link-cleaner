import type { RemovedParam, RulesTable } from "@link-cleaner/core";

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id} in index.html`);
  return el as T;
}

export const els = {
  input: byId<HTMLTextAreaElement>("input-url"),
  statusLine: byId<HTMLParagraphElement>("status-line"),
  outputArea: byId<HTMLElement>("output-area"),
  originalUrl: byId<HTMLParagraphElement>("original-url"),
  cleanedUrl: byId<HTMLParagraphElement>("cleaned-url"),
  cleanedBadge: byId<HTMLSpanElement>("cleaned-badge"),
  cleanedSpinner: byId<HTMLSpanElement>("cleaned-spinner"),
  copyButton: byId<HTMLButtonElement>("copy-button"),
  banner: byId<HTMLDivElement>("worker-banner"),

  customChips: byId<HTMLDivElement>("custom-params-chips"),
  customKeyInput: byId<HTMLInputElement>("custom-param-key"),
  customValueInput: byId<HTMLInputElement>("custom-param-value"),
  customAddButton: byId<HTMLButtonElement>("custom-param-add"),
  customUrl: byId<HTMLParagraphElement>("custom-url"),
  customCopyButton: byId<HTMLButtonElement>("custom-copy-button"),

  rulesDomainInput: byId<HTMLInputElement>("rules-domain"),
  rulesKindSelect: byId<HTMLSelectElement>("rules-kind"),
  rulesParamsInput: byId<HTMLInputElement>("rules-params"),
  rulesAddButton: byId<HTMLButtonElement>("rules-add"),
  rulesList: byId<HTMLDivElement>("rules-list"),
  rulesResetButton: byId<HTMLButtonElement>("rules-reset"),
};

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Renders the original URL with any params that will be stripped shown struck through. */
export function renderOriginal(url: URL, removed: RemovedParam[]): void {
  const removedKeys = new Set(removed.map((r) => r.key));
  const base = `${url.origin}${url.pathname}`;
  const params = [...url.searchParams.entries()];

  if (params.length === 0) {
    els.originalUrl.textContent = url.toString();
    return;
  }

  const parts = params.map(([key, value]) => {
    const pair = `${escapeHtml(key)}=${escapeHtml(value)}`;
    return removedKeys.has(key) ? `<del>${pair}</del>` : pair;
  });
  els.originalUrl.innerHTML = `${escapeHtml(base)}?${parts.join("&amp;")}`;
}

export function renderCleaned(text: string, opts: { resolved: boolean }): void {
  // Set synchronously and unconditionally — this must never lag behind
  // `latestCleanedText` in main.ts (which the copy button reads from). An
  // earlier version gated this update behind requestAnimationFrame for a
  // fade effect; rAF can be throttled or suspended entirely for a
  // backgrounded/inactive tab, which let the display fall out of sync with
  // what "複製" would actually copy — a real correctness bug, not just a
  // missed animation.
  els.cleanedUrl.textContent = text;

  els.cleanedBadge.hidden = !opts.resolved;
  if (opts.resolved) els.cleanedBadge.textContent = "已還原";
}

export function setResolving(isResolving: boolean): void {
  els.cleanedSpinner.hidden = !isResolving;
}

export function setStatus(text: string, tone: "info" | "error" = "info"): void {
  els.statusLine.textContent = text;
  if (tone === "error") {
    els.statusLine.dataset.tone = "error";
  } else {
    delete els.statusLine.dataset.tone;
  }
}

export function showOutput(): void {
  els.outputArea.hidden = false;
}

export function hideOutput(): void {
  els.outputArea.hidden = true;
}

export function showWorkerUnavailableBanner(): void {
  els.banner.hidden = false;
  els.banner.textContent = "Worker 暫時無法使用，已降級為純前端清理（僅移除追蹤參數，不還原短連結）。";
}

export function wireCopyButton(button: HTMLButtonElement, getText: () => string): void {
  button.addEventListener("click", async () => {
    const text = getText();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      button.dataset.copied = "true";
      const original = button.textContent;
      button.textContent = "已複製";
      setTimeout(() => {
        delete button.dataset.copied;
        button.textContent = original;
      }, 1500);
    } catch {
      setStatus("複製失敗，請手動選取文字複製", "error");
    }
  });
}

/** Same shape core's CustomParam uses, kept local to avoid a UI dependency leaking into core's public type. */
export interface ChipParam {
  key: string;
  value: string;
}

export function renderCustomChips(params: ChipParam[], onRemove: (key: string) => void): void {
  els.customChips.innerHTML = "";
  for (const { key, value } of params) {
    const chip = document.createElement("span");
    chip.className = "chip";
    const label = document.createElement("span");
    label.textContent = `${key}=${value}`;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "chip__remove";
    remove.textContent = "×";
    remove.setAttribute("aria-label", `移除 ${key}`);
    remove.addEventListener("click", () => onRemove(key));
    chip.append(label, remove);
    els.customChips.append(chip);
  }
}

export function renderCustomUrl(text: string | null): void {
  if (!text) {
    els.customUrl.hidden = true;
    els.customCopyButton.hidden = true;
    return;
  }
  els.customUrl.hidden = false;
  els.customCopyButton.hidden = false;
  els.customUrl.textContent = text;
}

/** Flattened (domain, kind, param) triples pulled out of the two overlay buckets, for one-row-per-param rendering. */
export function renderRulesList(overlay: Partial<RulesTable>, onRemove: (kind: "domains" | "keep", domain: string, param: string) => void): void {
  els.rulesList.innerHTML = "";
  const kinds: Array<{ kind: "domains" | "keep"; label: string }> = [
    { kind: "domains", label: "移除" },
    { kind: "keep", label: "保留" },
  ];

  let hasAny = false;
  for (const { kind, label } of kinds) {
    const bucket = overlay[kind] ?? {};
    for (const [domain, params] of Object.entries(bucket)) {
      for (const param of params) {
        hasAny = true;
        const chip = document.createElement("span");
        chip.className = "chip";
        const text = document.createElement("span");
        text.textContent = `${domain} · ${label} ${param}`;
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "chip__remove";
        remove.textContent = "×";
        remove.setAttribute("aria-label", `移除規則 ${domain} ${param}`);
        remove.addEventListener("click", () => onRemove(kind, domain, param));
        chip.append(text, remove);
        els.rulesList.append(chip);
      }
    }
  }

  if (!hasAny) {
    const empty = document.createElement("p");
    empty.className = "rules-editor__entry";
    empty.textContent = "目前沒有自訂規則，使用預設規則表。";
    els.rulesList.append(empty);
  }
}
