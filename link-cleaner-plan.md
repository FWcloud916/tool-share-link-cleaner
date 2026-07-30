# 分享連結還原與追蹤碼清理工具 — 規劃文件

版本 0.2 ｜ 2026-07-30
（v0.2 依實測結果大幅修訂：主線方案由「瀏覽器擴充」改回「靜態頁 + Worker」，v0.1 的 2.2 推論已證實錯誤）

---

## 1. 背景與目標

各平台的「複製連結」都不再給乾淨網址。以 Threads 為例，分享出來的形式是：

```
https://www.threads.com/share/BAOPP3LlAR/
```

真正的 canonical 形式是：

```
https://www.threads.com/@imfw.io/post/DbXjdIJGjEu
```

中間那層 slug 不只是縮短。實測顯示它會還原成一組帶 `xmt` token 的網址，該 token 為長 base64 字串，極可能編碼分享者身分或分享情境——**這條連結本身就是追蹤載體**，而且分兩層藏：一層在 path slug，一層在 query token。一般的「清 UTM」工具兩層都處理不到。

### 目標

1. 把分享短連結還原成 canonical 網址
2. 移除還原後仍附帶的追蹤參數
3. 反向支援：手動掛上自訂參數（自己要做 UTM 標記時）

### 非目標

不做帳號系統、不做歷史紀錄雲端同步、不做批次爬取、不儲存使用者貼上的連結內容。

---

## 2. 實測記錄

測試對象：`https://www.threads.com/share/BAOPP3LlAR/`
測試環境：家用 IP，`curl`，無 cookie

### 2.1 測試結果

**[1] 預設 UA（`curl/8.x`），不跟隨轉址**

```
HTTP/2 302
location: https://www.threads.com/@imfw.io/post/DbXjdIJGjEu?xmt=AQG0s2R3xU0a6KAD...&slof=1
content-length: 0
x-frame-options: DENY
cache-control: private, no-cache, no-store, must-revalidate
```

**[2] Chrome UA，跟隨轉址**

```
final_url = https://www.threads.com/share/BAOPP3LlAR/
code      = 200
redirects = 0
size      = 258193 bytes
```

**[4] HTML 中的 canonical / og:url / meta refresh** — 全部找不到

### 2.2 核心發現：行為由 User-Agent 分岔

| UA | 回應 | 成本 |
|---|---|---|
| 非瀏覽器 | **302 + Location（canonical）** | 一個 header，body 為 0 bytes |
| 瀏覽器 | **200 + SPA app shell** | 258 KB，且需執行 JS 才看得到內容 |

**「不像瀏覽器」是快路徑。** 合理解釋：Meta 需要讓各種聊天軟體、社群平台的 link unfurling 機器人能取得貼文預覽，所以對非瀏覽器 client 直接給 302；真瀏覽器則就地在 `/share/` 渲染，不轉址。

這與 v0.1 的假設完全相反，也推翻了 v0.1 第 2.2 節「Threads 主動阻擋自動化存取」的推論——當時看到的 `ROBOTS_DISALLOWED` 是抓取端遵守 robots.txt 主動放棄，不是伺服器阻擋。**該推論作廢。**

### 2.3 其他確認事項

| 項目 | 結果 | 影響 |
|---|---|---|
| 還原後仍帶追蹤參數 | `xmt=<長 base64>`、`slof=1` | 「還原」與「清參數」必須串接，不能二選一 |
| 302 body 大小 | 0 bytes | 解析成本極低，Worker 方案非常划算 |
| `x-frame-options: DENY` | 確認 | iframe 路線確定死亡 |
| 原始 HTML 無 canonical / og:url | 確認 | 「抓 HTML 再解析」路線放棄，資料在 JSON 裡靠 JS 渲染 |
| `cache-control: no-store` | 確認 | 不可在 CDN 層快取 302 結果；要快取得自己做 |

### 2.4 仍待驗證

| # | 待驗證 | 為什麼重要 | 怎麼測 |
|---|---|---|---|
| A | Cloudflare 出口 IP 是否被差別對待 | 決定 Worker 方案是否成立 | 部署最小 Worker 實測 |
| B | 觸發 302 的確切條件是 UA 還是 Accept | 決定 resolver 要送什麼 header | 固定其一變動另一，交叉測試 |
| C | 是否有 rate limit | 決定要不要加快取／退避 | 連續打 50 次觀察 |
| D | `/t/` 短連結是否同樣行為 | 決定規則表涵蓋範圍 | 取一條 `/t/` 連結重跑腳本 |

A 是下一個 gate。

---

## 3. 技術限制：為什麼純靜態做不到

清理 query string 是純字串處理，靜態頁完全可行。但「還原短連結」需要真的發出 request，卡在同源政策：

| 嘗試 | 結果 |
|---|---|
| `fetch(url)` | 對方不回 `Access-Control-Allow-Origin`，被 CORS 擋 |
| `fetch(url, {mode:'no-cors'})` | opaque response：`status` 為 0、`url` 為空字串、header 全讀不到 |
| `fetch(url, {redirect:'manual'})` | 同樣讀不到 `Location` |
| `<iframe>` 後讀 `location.href` | 跨域被擋，且已確認 `x-frame-options: DENY` |

**必須有一個不受 CORS 約束的執行環境。**

---

## 4. 方案比較（依實測結果修訂）

| | A. 靜態頁＋Worker | B. 純靜態 | C. 瀏覽器擴充 | D. Userscript |
|---|---|---|---|---|
| 能否取得 302 快路徑 | **是，天生非瀏覽器 UA** | 無法還原 | **需 DNR 改寫 UA** | 需 `GM_xmlhttpRequest` 改 UA |
| 單次解析成本 | **0 bytes body** | — | 同左（改 UA 後） | 同左 |
| 實作複雜度 | **低** | 極低 | 中高 | 中 |
| 部署成本 | 需維運 Worker | 零 | 商店審核 | 零 |
| 使用摩擦 | 開網頁貼上 | 開網頁貼上 | **右鍵即用** | 需先裝 Tampermonkey |
| 跨裝置 | **好，含手機** | 好 | 桌面限定 | 桌面限定 |
| 隱私 | 連結經過你的伺服器 | 最佳 | **最佳** | 最佳 |
| 待驗風險 | 出口 IP（待驗 A） | 無 | 商店對改 UA 的審查 | 無 |

### 為什麼擴充反而變難

擴充發出的 request 天生帶 Chrome UA，會落進 200 那條慢路徑。而 **`User-Agent` 是 fetch 的 forbidden header，JS 無法從 `headers` 設定**，必須透過 `declarativeNetRequest` 改寫 request header 才能觸發 302。這帶來：

- 多一個 `declarativeNetRequestWithHostAccess` 權限
- 「擴充會偽裝 UA」是商店審核的敏感點，需要在說明中交代清楚
- 多一層可能因 Chrome 政策變動而壞掉的相依

擴充仍然值得做，但它的價值在 **UX 摩擦低**，不在技術上更可行——這點跟 v0.1 的判斷相反。

---

## 5. 建議路線（修訂）

**主線走 A（靜態頁 + Cloudflare Worker），C（擴充）降為第二階段的 UX 強化。**

理由：

1. 302 + 0 bytes body 讓 Worker 方案的成本與複雜度都極低，實作最快
2. 支援手機——分享連結最常出現的場景就在手機上，這點擴充做不到
3. 擴充需要改 UA 才能走快路徑，複雜度與審核風險都高於預期
4. 唯一未知是出口 IP（待驗 A），而且有最小成本的驗證方式

**隱私上的取捨**：Worker 會看到使用者貼上的連結。緩解方式——Worker 端不寫任何 log、程式碼開源可稽核、README 明說。無法做到「結構上不可能看到」，這是選 A 的代價；擴充版做完後可讓在意的使用者切換。

### 共用核心

```
packages/core/          ← 純函式，零 DOM、零網路依賴
   parser · rules · cleaner · builder
        │
        ├── apps/web/         ← 主線（靜態頁）
        ├── workers/resolver/ ← 主線（Cloudflare Worker）
        └── apps/extension/   ← 第二階段
```

`core` 保持可獨立測試、無副作用，三端才不會長出分歧邏輯。

---

## 6. 模組設計

| 模組 | 職責 | 依賴 |
|---|---|---|
| `parser` | 字串 → `URL`，容錯（缺 protocol、前後空白、夾在文字中的網址） | 無 |
| `rules` | 追蹤參數規則表，global / per-domain 兩層 | 無 |
| `cleaner` | 套規則、刪參數、正規化（去 trailing slash、host 轉小寫） | rules |
| `resolver` | 跟隨轉址取得 final URL；各端實作不同、介面相同 | 平台 |
| `builder` | 反向組裝：加上自訂參數 | 無 |
| `ui` | 輸入、輸出、複製、狀態提示 | 全部 |

```ts
interface Resolver {
  resolve(url: string): Promise<ResolveResult>;
}

type ResolveResult = {
  final: string;
  hops: string[];
  method: 'redirect' | 'direct' | 'failed';
  error?: string;
};
```

### 處理管線

```
輸入 → parser → 需要還原？
                  ├─ 是 → resolver → cleaner → 輸出
                  └─ 否 →            cleaner → 輸出
```

`cleaner` 一律在最後跑，因為還原結果自己也帶追蹤參數。

---

## 7. 規則表

依實測結果補上 `slof`：

```json
{
  "global": ["utm_*", "fbclid", "gclid", "ref", "ref_src", "share_id"],
  "domains": {
    "threads.com":   ["xmt", "slof", "igsh", "mid"],
    "threads.net":   ["xmt", "slof", "igsh", "mid"],
    "instagram.com": ["igshid", "img_index"],
    "x.com":         ["s", "t"],
    "twitter.com":   ["s", "t"],
    "youtube.com":   ["si", "pp"],
    "facebook.com":  ["mibextid", "rdid"]
  },
  "resolveNeeded": ["/share/", "/t/", "t.co", "bit.ly", "reurl.cc", "lihi.cc"],
  "canonicalize": {
    "threads.net": "threads.com"
  }
}
```

規則表要能不重新部署就更新：Web 版存 `localStorage`，擴充存 `chrome.storage.sync`。

---

## 8. Worker Resolver

### 8.1 契約

```
GET /resolve?u=<encoded>
→ 200 { final, hops, method }
→ 400 { error: "invalid_url" }
→ 502 { error: "upstream_failed" }
```

### 8.2 實作

關鍵是 **`redirect: 'manual'` 只讀 header，不下載目標頁**。既然 302 的 body 是 0 bytes，整個解析等於一次 header 往返：

```js
const HOP_LIMIT = 5;

export default {
  async fetch(req) {
    const target = new URL(req.url).searchParams.get('u');
    if (!isSafeUrl(target)) return json({ error: 'invalid_url' }, 400);

    const hops = [];
    let current = target;

    for (let i = 0; i < HOP_LIMIT; i++) {
      const res = await fetch(current, {
        redirect: 'manual',
        headers: { 'User-Agent': 'link-cleaner/0.1 (+https://github.com/…)' }
      });
      const loc = res.headers.get('location');
      if (!loc) break;
      current = new URL(loc, current).toString();
      hops.push(current);
    }

    return json({
      final: current,
      hops,
      method: hops.length ? 'redirect' : 'direct'
    });
  }
};
```

**UA 選擇**：實測顯示只要不是瀏覽器 UA 就能觸發 302，所以用誠實的自訂 UA 而非偽裝成 curl 或 facebookexternalhit。這樣對方要封鎖也封得掉，是正確的做法——偽裝成別人的 bot 是會出事的那種捷徑。（待驗 B 會確認觸發條件是否真的只看 UA。）

### 8.3 安全

- 只接受 `http:` / `https:`
- 擋私有網段與 localhost（SSRF）
- hop 上限 5，避免轉址迴圈
- 逾時 5 秒
- 每 IP rate limit
- **不寫任何 request log**——這是隱私承諾的實際落點，也要在 README 明說

### 8.4 快取

上游是 `no-store`，但短連結還原結果實務上不會變。可自建快取：

- Cloudflare KV，TTL 7 天，key 用 `sha256(url)`
- 大幅降低對上游的請求數，也順帶避開 rate limit 風險（待驗 C）
- 代價：Worker 端會存下連結雜湊。若要嚴守「不留痕」，這層可以不做，或改成純記憶體快取

---

## 9. 瀏覽器擴充規劃（第二階段）

### 9.1 Manifest V3

```json
{
  "manifest_version": 3,
  "name": "Link Cleaner",
  "version": "0.1.0",
  "permissions": [
    "contextMenus",
    "clipboardWrite",
    "storage",
    "declarativeNetRequestWithHostAccess"
  ],
  "optional_host_permissions": ["*://*/*"],
  "background": { "service_worker": "sw.js" },
  "action": { "default_popup": "popup.html" }
}
```

### 9.2 權限策略

**用 `optional_host_permissions` 而非 `host_permissions`。** 安裝時不索取任何網站存取權，第一次需要解析時才跳授權。「安裝就要讀取所有網站」是最大的勸退因素，也是審核最容易卡的點。

```js
const granted = await chrome.permissions.request({
  origins: ['*://*.threads.com/*']
});
if (!granted) return fallbackToParamCleaningOnly();
```

### 9.3 UA 改寫（本方案的技術核心）

`User-Agent` 是 fetch 的 forbidden header，JS 設不了，必須靠 DNR：

```js
await chrome.declarativeNetRequest.updateSessionRules({
  addRules: [{
    id: 1,
    priority: 1,
    condition: {
      urlFilter: '||threads.com/share/',
      resourceTypes: ['xmlhttprequest']
    },
    action: {
      type: 'modifyHeaders',
      requestHeaders: [{
        header: 'user-agent',
        operation: 'set',
        value: 'link-cleaner/0.1'
      }]
    }
  }]
});
```

規則用 **session rules** 而非 dynamic rules，瀏覽器關閉即失效，降低殘留影響。條件限縮到具體的 `/share/` 路徑，不要全站套用。

改完 UA 後，用 `HEAD` + `redirect: 'follow'` 取 `res.url`，避免下載目標頁：

```js
const res = await fetch(url, {
  method: 'HEAD',
  redirect: 'follow',
  credentials: 'omit'
});
return { final: res.url };
```

`credentials: 'omit'` 很重要——不帶 cookie，避免把自己的登入身分附在解析請求上，那反而製造新的追蹤面。

### 9.4 四個進入點

| 進入點 | 行為 | 優先度 |
|---|---|---|
| **右鍵選單（連結上）** | 「複製乾淨連結」，直接進剪貼簿 | P0，價值最高 |
| **右鍵選單（頁面上）** | 複製當前頁面的乾淨網址 | P0 |
| **Popup** | 貼上任意連結手動處理，含自訂參數 | P1 |
| **content script** | 攔截頁面分享按鈕，就地替換 | P2，最順但最脆弱 |

P2 依賴平台 DOM 結構，會隨改版壞掉，放最後且要能單獨關閉。

### 9.5 上架考量

- **改寫 UA 一定會被審核注意**，說明欄要主動交代：僅對特定短連結路徑、僅為取得平台提供給 link preview 的轉址、不偽裝成任何第三方 bot
- 隱私政策明說「不蒐集、不傳送任何資料」，並且要真的做到（不要加 analytics）
- Firefox 用 `browser.*`，可用 webextension-polyfill 統一
- 先做 Chrome，穩定後再補 Firefox

---

## 10. UI / UX

### Web 版單頁三區塊

1. **輸入區** — 貼上即自動處理，不用按按鈕
2. **輸出區** — 三張卡片
   - 原始（要移除的參數用刪除線標示）
   - 已清理（主要輸出，大字 + 複製按鈕）
   - 自訂（可展開，加自己的參數）
3. **狀態列** — 是否經過解析、移除了幾個參數

### 需要特別處理的狀態

因為主線有網路往返，狀態設計比 v0.1 重要：

| 狀態 | 呈現 |
|---|---|
| 解析中 | 骨架屏，**同時先顯示已清理的原始連結**——不要讓畫面空白等待 |
| 解析成功 | 淡入替換，標示「已還原」 |
| 解析失敗 | 保留清理後的原連結 + 明確訊息：「無法還原短連結，已清理 query 參數」 |
| Worker 不可用 | 整個降級成純前端清理，橫幅告知 |

**解析失敗絕不能靜默**，也絕不能因此吐不出結果——降級路徑一定要有輸出。

### 擴充 Popup

比 Web 版更精簡：一個輸入框、一個結果、一個複製鍵，設定收在齒輪後面。

---

## 11. 階段規劃（修訂）

| 階段 | 內容 | 產出 | 驗收 |
|---|---|---|---|
| **P0** | 部署最小 Worker，驗證待驗 A（出口 IP） | 一支 `/resolve` | Cloudflare 出口能拿到 302 |
| **P1** | `core`：parser + rules + cleaner + 單元測試 | 可獨立測試的套件 | 十種平台連結清理正確 |
| **P2** | Worker 完整版：安全檢查、hop 限制、rate limit | 生產可用 resolver | 惡意輸入不會打穿 |
| **P3** | Web 版 UI：三欄輸出、狀態處理、複製 | 可日常使用的網站 | 手機可用 |
| **P4** | 自訂參數 builder、規則表 UI 編輯 | 完整 Web 版 | — |
| **P5** | 擴充 MVP：DNR 改 UA + 右鍵選單 | 可側載的 extension | 零摩擦取得乾淨連結 |
| **P6** | 上架 Chrome Web Store / Firefox | 公開版本 | — |

**P0 是 gate。** 若 Cloudflare 出口被差別對待：

- 先試 Deno Deploy / Fly.io 等其他出口
- 都不行 → 主線切回擴充（P5 提前），Web 版退回純清參數

**P3 結束就能自己天天用了**，不用等 P4。

---

## 12. 風險

| 風險 | 影響 | 對策 |
|---|---|---|
| **Cloudflare 出口 IP 被差別對待** | 主線不成立 | P0 先驗；備援出口；最終退路是擴充 |
| Threads 改變 UA 分岔策略 | 302 快路徑消失 | 保留降級路徑；監控 |
| 有 rate limit（待驗 C） | 高頻使用被擋 | KV 快取；指數退避 |
| 過度清理導致連結失效 | 使用者信任受損 | 白名單制而非黑名單；永遠保留原始連結可對照 |
| Worker 看得到使用者連結 | 隱私定位矛盾 | 不寫 log、開源可稽核、提供擴充版作為替代 |
| 商店審核卡 UA 改寫 | 擴充無法公開 | 說明主動交代；限縮規則範圍；不偽裝第三方 bot |
| content script 隨 DOM 改版壞掉 | P5 的 P2 進入點失效 | 可單獨關閉，不影響其他進入點 |

**「過度清理」最容易被低估**：有些看似追蹤的參數其實是功能必需（影片時間戳、分頁位置、留言錨點）。寧可少清也不要清壞，並且永遠保留原始連結讓使用者對照。

---

## 13. 下一步

1. 部署最小 Worker，只做一次 `redirect: 'manual'` 並回傳 `Location`
2. 從 Worker 打同一條 `/share/` 連結，確認拿到 302
3. 結果決定主線是否維持 A

第 2 步的輸出是接下來所有實作的分歧點。
