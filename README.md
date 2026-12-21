# HK Pulse Live

全香港市民動態模擬地圖。用公開實時數據推動一座「會呼吸」的城市：你可以睇模擬市民而家做緊咩、準備做咩，亦可以加速時間或者手動掛八號風球。

**重要：** 呢個網站**唔會追蹤任何真人**。地圖上每一位都係虛構模擬市民，用嚟感受香港一日嘅節奏。瀏覽器無法同時運算 753 萬個獨立個體，所以用數千個代表粒子，再按人口比例放大統計。

## 功能

- 全港模擬市民粒子 + 人流熱力圖
- 撳任何一粒光點，睇「而家 / 準備 / 之後」
- 隨機追蹤一位市民
- 時間加速器：1x、10x、60x、10 分鐘/秒、1 小時/秒
- 突發事件：一至十號風球、黃紅黑雨、港鐵延誤、過海塞車、演唱會、賽馬、煙花、公眾假期
- 天文台如發出真實警告，會自動套用到模擬
- 連接公開 API：天文台、港鐵、輕鐵、九巴、城巴、運輸署行車時間 / 特別交通消息、AQHI、急症室輪候
- 日夜地圖自動切換、落雨 / 颱風粒子

## 本機預覽

ES modules 需要 HTTP 伺服器，唔好直接雙擊 `index.html`。

```bash
python -m http.server 8080
```

然後打開 http://localhost:8080

## 免費託管

呢個係純靜態網站，無須後端。

### GitHub Pages

1. 將呢個資料夾推上 GitHub
2. Settings → Pages → Deploy from branch → `main` / root
3. 等一兩分鐘就會有公開網址

### Cloudflare Pages

1. 連接 GitHub repo
2. Framework preset 揀 None
3. Build command 留空，Output directory 填 `/` 或 `.`

### Vercel

匯入 repo，Framework 揀 Other，唔使 build。

### Netlify

Publish directory 設做 `.` 或專案根目錄，Build command 留空。

## 數據來源

- 香港天文台開放數據 API
- 港鐵 / 輕鐵 Next Train
- 九巴 ETA、城巴 ETA
- 運輸署行車時間及特別交通消息
- data.gov.hk AQHI
- 醫院管理局急症室輪候時間
- 入境處口岸輪候（部分瀏覽器可能因跨域限制而改用提示）

地圖底圖：© OpenStreetMap © CARTO
