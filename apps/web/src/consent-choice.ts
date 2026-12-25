/**
 * 四站共用的「使用統計」選擇，存在 .imfw.dev 的 imfw-consent Cookie。
 * imfw-toolkit、laborer-calc、ticket-coach、tool-share-link-cleaner 各有一份，內容必須相同。
 * 規則見 imfw-toolkit 的 docs/shared-privacy.md。
 */
export type Choice = 'granted' | 'denied';

const NAME = 'imfw-consent';
const ROOT = 'imfw.dev';
const YEAR = 31536000;
/** 改用共用 Cookie 以前，各站自己的 localStorage 紀錄。 */
const LEGACY_KEYS = ['analytics-consent', 'link-cleaner:analytics-consent'];

/** 這個分頁最後看到的 Cookie 內容，用來判斷其他分頁或其他站有沒有改過。 */
let seen: Choice | null = null;

function read(): Choice | null {
  try {
    const value = /(?:^|;\s*)imfw-consent=(granted|denied)(?:;|$)/.exec(document.cookie)?.[1];
    return value === 'granted' || value === 'denied' ? value : null;
  } catch {
    return null;
  }
}

function write(choice: Choice | null): void {
  const host = location.hostname;
  // 本機與 workers.dev 預覽不能寫 .imfw.dev，改為只存在該主機。
  const scope = host === ROOT || host.endsWith(`.${ROOT}`) ? `; Domain=${ROOT}; Secure` : '';
  try {
    document.cookie = `${NAME}=${choice ?? ''}; Max-Age=${choice ? YEAR : 0}; Path=/; SameSite=Lax${scope}`;
  } catch {
    /* 瀏覽器不允許 Cookie 時，選擇只在這一頁有效 */
  }
}

/** 取出並刪除舊紀錄。只要有一筆「不同意」就回傳 denied。 */
function takeLegacy(): Choice | null {
  let found: Choice | null = null;
  for (const key of LEGACY_KEYS) {
    try {
      const value = localStorage.getItem(key);
      if (value === null) continue;
      if (value === 'denied') found = 'denied';
      localStorage.removeItem(key);
    } catch {
      /* 讀不到就當作沒有 */
    }
  }
  // 舊的「同意」只針對單一網站，不能擴大成四站，所以不沿用，會重新詢問。
  return found;
}

/** 頁面載入時呼叫一次：沿用舊的「不同意」，並從這次造訪起重新計算一年。 */
export function loadChoice(): Choice | null {
  const legacy = takeLegacy();
  const choice = read() ?? legacy;
  if (choice) write(choice);
  seen = read();
  return choice;
}

/** null 為清除選擇，四個站都會重新詢問。 */
export function saveChoice(choice: Choice | null): void {
  takeLegacy();
  write(choice);
  seen = read();
}

/** 其他分頁或其他站改了選擇時通知。cookieStore 會立即通知；不支援時，回到這個分頁才會檢查。 */
export function watchChoice(onChange: (choice: Choice | null) => void): void {
  const check = () => {
    const choice = read();
    if (choice === seen) return;
    seen = choice;
    onChange(choice);
  };
  const store = (window as unknown as { cookieStore?: EventTarget }).cookieStore;
  store?.addEventListener('change', check);
  addEventListener('focus', check);
  addEventListener('pageshow', check);
  document.addEventListener('visibilitychange', check);
}
