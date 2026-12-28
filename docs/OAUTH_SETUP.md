# OAuth 授權流程說明

為了讀取 Private 相簿，後端已升級為 Express + OAuth 架構。

## 使用步驟

1.  **啟動授權**:
    這個網址要帶後台登入資料，不能直接用瀏覽器打開。先登入 `/editor/`，在同一頁的主控台執行：
    ```js
    fetch('https://twopiggyhavefun-blog-production.up.railway.app/api/auth/start', {
        headers: { Authorization: `Bearer ${localStorage.getItem('editor_password')}` }
    }).then(r => r.json()).then(r => console.log(r.authUrl || r.error))
    ```
    打開印出來的網址，10 分鐘內完成授權，每個網址只能用一次。
    (本地開發把網域換成 `http://localhost:3456`)

2.  **Flickr 登入與授權**:
    系統會導向 Flickr，請點擊 "OK, I'll allow it"。

3.  **取得 Token**:
    授權後會跳轉回 `/api/auth/callback/…`，畫面會顯示：
    > ✅ Flickr 授權成功！
    > FLICKR_OAUTH_TOKEN=...
    > FLICKR_OAUTH_TOKEN_SECRET=...

4.  **設定環境變數**:
    將上述兩個 Token 複製，貼到 Railway 的 Variables 設定中。
    Re-deploy 後即可永久生效。

5.  **(選擇性)設定 User ID**:
    建議也設定 `FLICKR_USER_ID`，這有助於某些 API 的運作。
    如果不知道您的 ID，可以使用 [idGettr](https://idgettr.com/) 查詢。

## 為什麼需要這樣做？
Flickr API 的 `flickr.photosets.getList` 對於完全公開的相簿有時也需要簽名權限才能列出，或者使用者的相簿權限其實是 "Friends/Family"。
透過 OAuth，我們可以確保後端擁有與您登入時相同的讀取權限。
