# HK Pulse Live

全香港市民動態模擬地圖。用公開實時數據推動一座「會呼吸」的城市：你可以睇模擬市民而家做緊咩、準備做咩，亦可以加速時間或者手動掛八號風球。

**重要：** 呢個網站**唔會追蹤任何真人**。地圖上每一位都係虛構模擬市民，用嚟感受香港一日嘅節奏。瀏覽器無法同時運算 753 萬個獨立個體，所以用 10,000 個代表市民（手機／低功耗裝置自動減少），每人約代表 753 人，再按人口比例放大統計。

網址：<https://hkpulselive.henrylok.me/>

## 功能

### 模擬
- 全港 10,000 位模擬市民 + 人流熱力圖；活動分佈固定 15 類，屋企生活細分到休息／煮飯／家務等子活動
- 撳任何一粒光點，睇「而家 / 跟住 / 之後」；撳任何一架車，睇路線、下一站、速度、擠迫程度等總體資料（唔顯示個別乘客）
- 3D 街區追蹤模式（MapLibre），可以左右旋轉睇其他位置
- 隨機追蹤一位市民，或者用「搵人」搜尋姓名、地區、職業
- 收藏市民，收藏清單可以隨時撳返去追蹤
- 時間加速器：1x、10x、60x、10 分鐘/秒、1 小時/秒
- 城市日報：最旺／最靜地區、活動分佈、即時天氣交通影響

### 交通與市民身份
- 20 種職業，年齡、性別、婚姻、學歷、家庭狀況按香港人口普查結構生成
- 交通方式比例按 2021 年人口普查表 6.21 校準：港鐵 43%、巴士 25%、步行 10.5%、私家車 7.1%、小巴 5.6%、渡輪 0.8%
- 12 條真實渡輪航線（天星小輪、新渡輪、港九小輪、愉景灣航運），16 個碼頭
- 真車輛系統：巴士／小巴／港鐵／輕鐵／渡輪按班次行，市民步行去站、等車、上車、落車；私家車跟住司機，的士有空車／接客／載客狀態。地圖上每一架車都有行程或班次，冇裝飾性隨機車流
- 全部速度按現實 km/h 計算（步行、私家車、巴士、小巴、港鐵、輕鐵、渡輪），行程時間同地圖移動共用同一套速度模型，計埋停站、加速同繁忙時間擠塞
- 位置同標籤一致：固定屋企／商場／街市／公園座標，寫住搭緊港鐵嘅人一定喺列車上面沿鐵路移動
- 每人有獨立作息、習慣、內心對白、日常小儀式
- 整日行程由起身開始生成，唔會逐分鐘重複記錄
- 屋企位置限制喺住宅區，唔會落入堆填區、車輛場或貨櫃碼頭

### 事件與實時數據
- 突發事件：一至十號風球、黃紅黑雨、港鐵延誤、過海塞車、演唱會、賽馬、煙花、公眾假期
- 天文台如發出真實警告，會自動套用到模擬
- 連接公開 API：天文台、港鐵、輕鐵、九巴、城巴、運輸署行車時間 / 特別交通消息、AQHI、急症室輪候
- 日夜地圖自動切換、落雨 / 颱風粒子

### 介面
- 手機優先：底部卡片只佔約五分之二，可以拉高睇完整行程
- 側欄改為抽屜，一次只開一邊，點地圖自動收起
- 支援「加入主畫面」，以獨立 App 形式開啟
- 尊重系統「減少動態效果」設定

## 本機預覽

ES modules 需要 HTTP 伺服器，唔好直接雙擊 `index.html`。

```bash
python -m http.server 8080
```

然後打開 http://localhost:8080

## 免費託管

呢個係純靜態網站，無須後端。

### Cloudflare Pages（現時使用）

1. 連接 GitHub repo
2. Framework preset 揀 None
3. Build command 留空，Output directory 填 `/` 或 `.`
4. 自訂網域指向 `hkpulselive.pages.dev`

每次 push 到 `main` 都會自動重新部署。

### GitHub Pages

1. Settings → Pages → Deploy from branch → `main` / root
2. 等一兩分鐘就會有公開網址

### Vercel / Netlify

匯入 repo，Framework 揀 Other，Build command 留空，Publish directory 設做 `.`。

## 專案結構

```
index.html          版面、SEO / OG 標籤、說明層
manifest.json       PWA manifest（加入主畫面）
css/app.css         全部樣式，含手機與 reduced-motion 媒體查詢
js/app.js           UI 綁定、卡片、搜尋、收藏、城市日報
js/engine.js        人口生成、作息、行程 segment、真車輛系統、統計
js/data.js          地區、職業、車站、POI、常數
js/land.js          陸地遮罩、水面、住宅區限制
js/roads.js         道路圖與 A* 路徑
js/render.js        Leaflet / MapLibre 圖層、粒子、3D 追蹤
js/apis.js          公開 API 封裝與正規化
data/               地區界線、道路、活動資料
assets/             App 圖示與分享封面
```

## 測試

```bash
node tests/validate-placement.mjs   # 屋企/意圖位置驗證（需要 data/ 檔案）
node tests/validate-invariants.mjs  # 位置標籤、鐵路/道路幾何、速度上限、載客量、車輛總體資料不變式
```

## 資料來源

- 香港天文台開放數據 API
- 港鐵 / 輕鐵 Next Train
- 九巴 ETA、城巴 ETA
- 運輸署行車時間及特別交通消息
- data.gov.hk AQHI
- 醫院管理局急症室輪候時間
- 入境處口岸輪候（部分瀏覽器可能因跨域限制而改用提示）
- 人口結構參考 2021 年人口普查主要結果

地圖底圖：© OpenStreetMap © CARTO

## 更新快取

JS、CSS 同數據檔（`hk-roads.json`、`hk-districts.geojson`）喺 `_headers` 設定咗一年 `immutable` 快取，靠 `?v=` 版本號分辨新舊。所以改動 JS、CSS 或呢啲數據檔之後，**必須**同步更新所有 `?v=` 版本號：`index.html`（包括 preload / modulepreload 連結）、各模組 import，同埋 `js/land.js`、`js/roads.js` 入面 fetch 數據嘅 URL，以及 `tests/validate-placement.mjs` 嘅 import。唔改版本號，用戶會用到舊快取。HTML 本身每次都會重新驗證，所以新版本號會即時生效。`data/events.json` 用 `cache: "no-store"` 載入，唔受影響。
