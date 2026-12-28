/* HKPulseLive feature pack: calibration, data freshness,
 * shareable links, time replay, what-if scenarios, district comparison,
 * language/accessibility settings, changelog, PWA registration.
 * UI copy defaults to written Cantonese (zh-HK); zh-CN and English cover
 * the chrome and this panel. Place/route/citizen names stay official. */

import { ACTIVITY_ORDER, ACTIVITY_TARGETS, ACTIVITIES, FLEET_BENCHMARKS, INCOME_BENCHMARKS, JOB_TITLES, OCCUPATION_GROUPS, ROLES } from "./data.js?v=20261228a";
import { APP_VERSION, uiLang } from "./reliability.js?v=20261228a";

export { APP_VERSION };

const STR = {
  "zh-HK": {
    more: "更多", share: "分享", search: "搜尋", explore: "探索", cityData: "城市數據", followGroup: "追蹤市民", randomFollow: "隨機追蹤一位", randomFollowShort: "隨機追蹤", unfollow: "取消追蹤", unfollowShort: "取消", clearHighlight: "取消追蹤路線", viewMode: "切換 2D／3D 追蹤地圖",
    liveInfo: "實時資訊", close: "關閉", calibration: "校準", freshness: "數據新鮮度",
    compare: "地區比較", scenario: "如果情境", replay: "時間回放", settings: "設定",
    changelog: "有咩新", copy: "複製", copied: "已複製", copyLink: "複製分享連結",
    simNote: "以下係模擬情境，唔係真實警報。", exitScenario: "離開情境，回復正常",
    apply: "套用", language: "語言", fontSize: "字體大小", colourBlind: "色弱友善活動顏色",
    reducedMotion: "減少動態效果", basemap: "底圖", basemapDark: "暗色（黑白）", basemapColour: "彩色", normal: "正常", large: "大", xlarge: "特大",
    earlier: "今日朝早繁忙時間", tomorrow: "聽日同一時間", weekend: "嚟緊週末", holiday: "下一個公眾假期",
    districtA: "地區 A", districtB: "地區 B", whatsNew: "有咩新",
    updateReady: "有新版本，撳呢度更新", scenarioBanner: "模擬情境進行中", github: "GitHub 項目", hkPopLive: "HKPopLive · 香港人口即時估算",
    layers: "圖層", layerPeople: "市民", layerVehicles: "交通工具", layerLabels: "車輛標籤", layerRail: "港鐵／輕鐵路綫", showLayers: "顯示圖層",
    citizenTier: "模擬市民數量", customCitizens: "自訂數量（最少 3,000，唔設上限）", customApply: "套用", customInvalid: "請輸入最少 3,000 嘅整數，唔設上限。", customWarn: "數量多過 20,000 載入同耗電會增加；多過 50,000 可能明顯卡頓；多過 100,000 可能用好多記憶體。", customConfirm: "呢個數量效能需求好高，可能 lag、耗電甚至當機。確定套用？", tierAuto: "自動（按裝置同流暢度）", balanced: "平衡顯示（市民按代表人口、車輛按載客量加權）", battery: "慳電模式（每秒 20 格，重新載入）", lowEnd: "低階裝置模式（減少市民同特效，重新載入）", sound: "環境聲", resetPrefs: "重設所有偏好", resetDone: "已重設，重新載入中…", reloadNote: "市民數量、慳電同低階模式改咗會重新載入，時間同視角會保留。",
  },
  "zh-CN": {
    more: "更多", share: "分享", search: "搜索", explore: "探索", cityData: "城市数据", followGroup: "追踪市民", randomFollow: "随机追踪一位", randomFollowShort: "随机追踪", unfollow: "取消追踪", unfollowShort: "取消", clearHighlight: "取消追踪路线", viewMode: "切换 2D／3D 追踪地图",
    liveInfo: "实时信息", close: "关闭", calibration: "校准", freshness: "数据新鲜度",
    compare: "地区比较", scenario: "假设情景", replay: "时间回放", settings: "设置",
    changelog: "有什么新", copy: "复制", copied: "已复制", copyLink: "复制分享链接",
    simNote: "以下为模拟情景，不是真实警报。", exitScenario: "离开情景，恢复正常",
    apply: "应用", language: "语言", fontSize: "字体大小", colourBlind: "色弱友好活动颜色",
    reducedMotion: "减少动态效果", basemap: "底图", basemapDark: "暗色（黑白）", basemapColour: "彩色", normal: "正常", large: "大", xlarge: "特大",
    earlier: "今天早上繁忙时间", tomorrow: "明天同一时间", weekend: "即将到来的周末", holiday: "下一个公众假期",
    districtA: "地区 A", districtB: "地区 B", whatsNew: "有什么新",
    updateReady: "有新版本，点这里更新", scenarioBanner: "模拟情景进行中", github: "GitHub 项目", hkPopLive: "HKPopLive · 香港人口实时估算",
    layers: "图层", layerPeople: "市民", layerVehicles: "交通工具", layerLabels: "车辆标签", layerRail: "港铁／轻铁线路", showLayers: "显示图层",
    citizenTier: "模拟市民数量", customCitizens: "自定义数量（最少 3,000，不设上限）", customApply: "应用", customInvalid: "请输入最少 3,000 的整数，不设上限。", customWarn: "数量超过 20,000 载入和耗电会增加；超过 50,000 可能明显卡顿；超过 100,000 可能占用大量内存。", customConfirm: "这个数量效能需求很高，可能卡顿、耗电甚至崩溃。确定应用？", tierAuto: "自动（按设备和流畅度）", balanced: "平衡显示（市民按代表人口、车辆按载客量加权）", battery: "省电模式（每秒 20 格，重新载入）", lowEnd: "低阶设备模式（减少市民和特效，重新载入）", sound: "环境声", resetPrefs: "重设所有偏好", resetDone: "已重设，重新载入中…", reloadNote: "市民数量、省电和低阶模式更改后会重新载入，时间和视角会保留。",
  },
  en: {
    more: "More", share: "Share", search: "Search", explore: "Explore", cityData: "City data", followGroup: "Follow a citizen", randomFollow: "Follow a random citizen", randomFollowShort: "Random", unfollow: "Stop following", unfollowShort: "Stop", clearHighlight: "Stop following route", viewMode: "Switch 2D/3D follow map",
    liveInfo: "Live info", close: "Close", calibration: "Calibration", freshness: "Data freshness",
    compare: "Compare districts", scenario: "What-if", replay: "Time replay", settings: "Settings",
    changelog: "What's new", copy: "Copy", copied: "Copied", copyLink: "Copy share link",
    simNote: "These are simulated scenarios, not real alerts.", exitScenario: "Exit scenario, back to normal",
    apply: "Apply", language: "Language", fontSize: "Font size", colourBlind: "Colour-blind-safe activity colours",
    reducedMotion: "Reduce motion", basemap: "Basemap", basemapDark: "Dark (black & white)", basemapColour: "Colour", normal: "Normal", large: "Large", xlarge: "Extra large",
    earlier: "This morning's rush hour", tomorrow: "Tomorrow, same time", weekend: "Coming weekend", holiday: "Next public holiday",
    districtA: "District A", districtB: "District B", whatsNew: "What's new",
    updateReady: "Update available — tap to refresh", scenarioBanner: "Simulated scenario active", github: "GitHub repository", hkPopLive: "HKPopLive · Hong Kong population live estimate",
    layers: "Layers", layerPeople: "Citizens", layerVehicles: "Vehicles", layerLabels: "Vehicle labels", layerRail: "MTR / Light Rail lines", showLayers: "Show layers",
    citizenTier: "Simulated citizens", customCitizens: "Custom count (minimum 3,000, no maximum)", customApply: "Apply", customInvalid: "Enter a whole number of at least 3,000; there is no maximum.", customWarn: "Above 20,000 loading and battery use rise; above 50,000 may lag noticeably; above 100,000 may use a lot of memory.", customConfirm: "This count is very demanding and may lag, drain battery or crash. Apply anyway?", tierAuto: "Auto (by device and smoothness)", balanced: "Balanced display (citizens by represented population, vehicles by passengers)", battery: "Battery saver (20 fps, reloads)", lowEnd: "Low-end device mode (fewer citizens/effects, reloads)", sound: "Ambient sound", resetPrefs: "Reset all preferences", resetDone: "Reset — reloading…", reloadNote: "Citizen count, battery saver and low-end changes reload the page; time and view are kept.",
  },
};

const CHANGELOG = [
  { version: "20261228a", date: "2026-12-28", items: [
    "修復手機頂部按鈕擠埋一齊：追蹤、搜尋、圖層、設定同 GitHub 留喺第一行，城市數據、實時資訊、分享、探索、更多完整去第二行，文字唔再被切，全部按鈕最少 44 像素",
  ] },
  { version: "20261226x", date: "2026-12-25", items: [
    "再修桌面 25,000 位市民畫面凍結（時間行但地圖唔郁）：全域幀預算統一調節背景生成、快轉步進、車輛、畫布重繪同即時面板，壓力高時背景生成會讓路；住戶改細批組成、延遲地點分段合併、渲染迴圈唔再因單一錯誤停低，地圖操作同時間保持郁動",
  ] },
  { version: "20261226w", date: "2026-12-25", items: [
    "修復桌面 25,000 位市民開站凍結：背景生成放慢節奏、住戶逐區組成、移動改八分一切片、全港密度同熱力圖抽樣加權、桌面重繪上限每秒約三十幀，時間同地圖操作保持郁動；已儲存嘅超大數量亦會自動回復裝置檔位，唔再每次開啟重演凍結",
  ] },
  { version: "20261226v", date: "2026-12-25", items: [
    "關於頁加姊妹網站連結：HKPopLive 香港人口即時估算，撳入去睇全港人口即時估計同年齡分佈",
  ] },
  { version: "20261226u", date: "2026-12-25", items: [
    "撳車輛睇到車上代表乘客：乘客總數同載荷之外，列出最多 6 位真係喺車上嘅模擬市民名同目的地，撳入去睇市民卡；緊急車輛唔列人",
    "天氣如果情境互斥：黃雨、紅雨、黑雨只可以揀一個，風球訊號只可以揀一個（雨同風可以同時有，同真實警告一樣）",
    "特別情況唔再瞬移：黑雨、八號風球、交通事故時市民會分批避雨／留室內，再用現有交通需時返屋企或改路，唔會一秒傳送返屋企；分流比例係模型估計",
  ] },
  { version: "20261226u", date: "2026-12-25", items: [
    "城市深度細節：市民情緒同關係網（屋企人、朋友、同事／同學）、消費跟收入同出糧期、交通擠塞時改路／改時間／通知屋企人、街坊小店開檔收檔節奏、天氣同節日改變全日計劃、突發事故全城反應鏈；市民卡生活習慣欄顯示情緒、關係網、消費節奏同街坊小店狀態，全部標明模型估計",
  ] },
  { version: "20261226u", date: "2026-12-25", items: [
    "城市活力一批：市民撞到鄰居、同事、同學會打招呼傾偈（跟真實模擬位置）；街市朝早、茶餐廳午市排隊跟時段；放學去補習社、家長校門接放學；廟街夜市宵夜、凌晨批發落貨同麵包工場；除夕維港倒數人潮；落雨酷熱即時轉室內。全部標明模型估計",
  ] },
  {
    version: "20261226q", date: "2026-12-25",
    items: [
      "真實演唱會入模擬：今日香港演出（名稱、日期、場地）嚟自 artists.rocks，市民會按場地容量入場、散場去車站排隊；資料來源有連結標明，唔係開放數據",
    ],
  },
  { version: "20261226p", date: "2026-12-25", items: [
    "開放數據三批一齊加：路面車速偵測器、降雨預報（格點未開放跨來源讀取時改顯示分區雨量並講明）、持牌食肆真名抽樣、食環署設施、單車徑同行山徑、機場上一日航班、潮汐站同泳灘水質、臨時停水分區；連同已有嘅特別交通消息、停車場空位、交通快拍同道路工程，全部喺即時城市圖層撳開先載入，失敗唔影響地圖，來源同抽樣／歷史性質逐層標明",
  ] },
  {
    version: "20261226o", date: "2026-12-25",
    items: [
      "第一次入網站會跟瀏覽器語言自動揀繁體、簡體或英文；之後人手切換過語言就會記住，唔再俾瀏覽器設定蓋過",
    ],
  },
  { version: "20261226n", date: "2026-12-25", items: [
    "載入進度講清楚做緊咩：左下角顯示生成市民、組成住戶、安排交通班次、規劃行程、背景補齊地點等階段同數量，唔再得一個百分比",
    "活動分佈一入場就計好兼穩定：首批市民係全港代表性抽樣，背景生成期間分佈唔再跳嚟跳去，完成後恢復每 5 秒即時更新",
    "手機同平板入場快啲：地圖先出、首批市民減細（手機 600／平板 900）背景補齊，即時數據面板延遲載入；手機預設 3,000 位、平板 5,000、桌面 12,000；數據快取跨版本保留，回訪即開",
  ] },
  {
    version: "20261226m", date: "2026-12-25",
    items: [
      "隨機追蹤旁邊加 2D／3D 切換掣：揀 2D 之後撳隨機追蹤會留喺平面地圖跟隨，唔會跳入 3D 街區；揀 3D 就同以前一樣入 3D 追蹤，選擇會記住，追蹤緊嗰陣切換即時生效",
    ],
  },
  {
    version: "20261226l", date: "2026-12-25",
    items: [
      "市民行程唔再瞬移：行程表顯示通勤路段，目的地要夠交通時間先到；遊客一日一個主景點、午餐喺原地食、最多一個附近第二站，離島經中環／香港仔碼頭轉船，長洲去南丫島要約兩小時；墳場、邊境編組站等特殊地點唔再當休閒景點，休閒地點跟開放時間；夜更員工食飯按更次安排（返夜前正餐、夜更飯堂、放夜後輕早餐）；新增迪士尼樂園演藝人員同海洋公園職員，喺樂園本身返工",
    ],
  },
  {
    version: "20261226l", date: "2026-12-25",
    items: [
      "模擬市民數量可以自訂輸入：最少 3,000、唔設上限，設定同左面板都有輸入框，高數量會有效能警告；代表比例同分享連結跟自訂數量換算",
    ],
  },
  {
    version: "20261226l", date: "2026-12-25",
    items: [
      "市民小動作加多啲、更生動：等車、乘車、步行、屋企、返工、返學、買嘢、食飯、運動同夜生活都有更多香港日常動作，按職業、時間同天氣揀，每約 45 分鐘輪換，市民卡同即時列表三語顯示",
    ],
  },
  {
    version: "20261226l", date: "2026-12-25",
    items: [
      "活動分佈副標題簡化做模擬時間同全港代表人數，數字每 5 秒即時更新",
    ],
  },
  {
    version: "20261226h", date: "2026-12-25",
    items: [
      "修復要轉兩次車以上嘅港鐵行程：市民而家會上到真列車，唔再喺月台等一班唔存在嘅車；舊巴士／小巴／輕鐵／渡輪後備路線冇真車服務嗰陣亦唔會再派市民去等",
    ],
  },
  {
    version: "20261226g", date: "2026-12-25",
    items: [
      "活動分佈即時更新：面板數字每兩秒跟模擬狀態刷新，唔再凍結喺載入嗰陣嘅舊數字、要撳一類先更新；百分比永遠以全港代表人口做分母，篩選地圖唔會改變分佈數字，撳入去同唔撳睇到嘅都一致",
    ],
  },
  {
    version: "20261226g", date: "2026-12-24",
    items: [
      "修復活動百分比同人數唔一致：市民漸進載入期間，百分比同推算人數用同一分母，81% 屋企休息會顯示約 610 萬人，唔再係 263 萬",
    ],
  },
  {
    version: "20261226e", date: "2026-12-24",
    items: [
      "修復放大地圖之後撳唔中市民同交通工具：命中範圍改用畫面像素計，任何縮放級別都一樣，撳中邊粒點就揀邊個；觸控、滑鼠同點擊三路並行，平板都撳得中",
    ],
  },
  {
    version: "20261226c", date: "2026-12-24",
    items: [
      "即日來回旅客參加活動散場之後會返口岸離境，唔再俾標示返「屋企」企喺口岸海面",
    ],
  },
  {
    version: "20261226b", date: "2026-12-24",
    items: [
      "市民住址跟返全港人口比例：十八區按統計處 2025 年分區人口抽樣，區內按住宅容量分散成個區，唔再全部擠喺區中心——柴灣、小西灣同各區邊緣地帶而家有返應有嘅居民，筲箕灣唔再異常多人",
    ],
  },
  {
    version: "20261226a", date: "2026-12-24",
    items: [
      "圖層冇剔嘅項目地圖上面唔再揀得中：交通工具冇剔就撳唔中巴士，市民冇剔就撳唔中市民；關閉圖層嗰陣已選中嘅卡會一併清除",
    ],
  },
  {
    version: "20261225z", date: "2026-12-24",
    items: [
      "夜晚地圖唔再顯示黃色窗燈細點，畫面乾淨啲",
    ],
  },
  {
    version: "20261225y", date: "2026-12-24",
    items: [
      "搜尋路線、地點或者車站之後，地圖上面會出現「取消追蹤路線」掣，撳咗標示線即刻消失；頂欄「取消追蹤」喺有標示嗰陣都會啟用，一併清除",
    ],
  },
  {
    version: "20261225x", date: "2026-12-24",
    items: [
      "頂欄加圖層掣：揀顯示市民、交通工具、車輛標籤、港鐵／輕鐵路綫，可以淨係睇人唔睇車，或者淨係睇車；設定入面同一組開關，選擇會記住",
      "突發事件傳播補齊：港鐵綫停駛嗰陣嗰條綫唔再出車、市民改搭巴士／的士／小巴；延誤只影響受影響嗰條綫，其他綫照常；塞車／封隧道市民改搭港鐵，巴士班次拉疏等車耐啲",
    ],
  },
  {
    version: "20261225w", date: "2026-12-24",
    items: [
      "市民唔再喺同一點圍圈聚集：喺屋企、商場、公園等地方會分散喺成個地點範圍入面，唔會一堆人企喺海上面或者同一像素",
      "北上同外遊市民已離港就唔再畫喺地圖上面（篩選嗰陣先顯示口岸位置），口岸海面唔再有一堆人",
      "尖沙咀聖誕燈飾人流錨點移返海旁星光大道，分散喺海濱長廊，唔再集中喺彌敦道一點",
      "居民住址抽樣限返自己嗰區，灣仔同太古北角人流分佈跟返地區人口",
    ],
  },
  {
    version: "20261225x", date: "2026-12-24",
    items: [
      "活動篩選唔再顯示暫時 0% 嘅類別：夜生活、醫療、天氣影響等邊類而家冇人做就收起嗰粒掣，比例回升即刻再出現；已選中嘅類別即使跌到 0% 都會保留顯示，方便取消篩選",
    ],
  },
  {
    version: "20261225u", date: "2026-12-24",
    items: [
      "港鐵同輕鐵列車唔再偏離畫出嚟嘅路線：兩個方向嘅平行軌道都會畫出嚟，列車車身貼住自己嗰條軌行，2D 同 3D 都一樣",
      "電視模式改做無限輪播：全港、十八區、市民、交通、今日活動同城市角落場景不停隨機轉換，唔再播完三個畫面就停；直至你撳離開、退出鍵或退出全屏先停，畫面有暫停、下一場同清楚嘅離開掣，三語字幕",
      "市民步行去車站會寫明搭咩交通：市民卡、地圖標籤同今日故事顯示「步行去銅鑼灣站，搭港鐵港島綫」或者「步行去巴士站，搭巴士 1A」，按實際下一程路線推導，三語顯示",
      "路線正確性審計：新增不變量測試驗證每程上落站喺路線上面、方向正確、轉車連續、步行段去到正確車站，唔會搭錯方向去錯地方",
      "修正夜晚通勤比例異常：跳時間／一日故事之後全城市民會跟返日程狀態，唔再全部重新出發變通勤；等車太耐會改搭的士，唔會無限等落去",
      "地圖標記唔再畫出地圖範圍：市民同交通工具離開地圖畫面或者俾下方控制列遮住嗰陣唔會再喺面板上面出現，桌面、平板、手機都一樣",
    ],
  },
  {
    version: "20261225p", date: "2026-12-24",
    items: [
      "手機頂欄改做兩行操作列：追蹤組、搜尋、設定同 GitHub 喺第一行，搜尋掣保證完整顯示唔俾遮住；城市數據、實時資訊、分享、探索、更多喺第二行平均分寬",
    ],
  },
  {
    version: "20261225o", date: "2026-12-24",
    items: [
      "3D 街區遮擋半透明：車輛同市民俾建築物遮住嗰陣會變半透明虛線輪廓，唔再實色穿過大廈；睇得見嘅照常實色，選中目標遮住都會以虛線圈提示",
      "「隨機追蹤一位」同「取消追蹤」搬到頂欄搜尋左邊成組顯示，桌面、平板、手機都撳得到；未追蹤任何人嗰陣取消掣會停用，手機底部「跟一位市民」照常",
      "西灣河–觀塘渡輪修正做一架船來回：真實班表每30分鐘一班、航程約15分鐘、兩邊開船時間相差15分鐘，本身就係單船調頭；之前停泊時間估太長，畫面出現兩架船同時喺海中心相遇",
    ],
  },
  {
    version: "20261225h", date: "2026-12-24",
    items: [
      "市民卡介面重整：姓名同身份層次更清楚，狀態標籤最多三個，而家做緊咩分行顯示，跟住／之後變時間軸；住屋同工作、收入同家庭、生活習慣、屋企人、今日故事分組可摺疊，標籤同內容分欄唔再黐埋；屋企人每人一行連關係標籤，撳即跳轉；追蹤係主要按鈕，收藏同回報改圖示掣。手機底部卡唔再重複姓名，先睇摘要、撳開先睇詳情，操作掣固定喺底部隨時撳到",
    ],
  },
  {
    version: "20261225g", date: "2026-12-24",
    items: [
      "3D 地面唔再消失：加咗永遠顯示嘅地面底層同海岸線，圖磚載入失敗會自動切換後備地圖，建築物唔會再浮喺黑畫面；3D 底圖跟返暗色／彩色設定",
    ],
  },
  {
    version: "20261225g", date: "2026-12-24",
    items: [
      "活動分佈「避風雨」改名「天氣影響」：分佈圖保持簡潔，市民卡會寫明具體原因，例如颱風留家、紅雨喺商場避雨、酷熱避暑",
      "市民卡加月入（模型估計）：按職銜用統計處 2025 年薪酬調查中位數校準，可按月入範圍篩選同搜尋，校準面板有中位數對照",
    ],
  },
  {
    version: "20261225g", date: "2026-12-24",
    items: [
      "真實感批次：口岸假日排隊節奏、港鐵繁忙方向更擠迫反方向更空、落雨酷熱寒冷改變市民去向、出糧前後消費節奏（估計）、完整校曆（暑假、農曆新年、復活節、考試季）、演唱會散場經車站一波波走、夜更交更時段集中、週末離島渡輪碼頭排隊",
      "加速唔再卡頓：10x／60x／10 分鐘每秒／1 小時每秒改做時間切片，市民重排同車輛更新分攤到每格畫面，面板刷新減頻，畫面保持順暢",
      "活動分佈加兩類：北上消費（週末假期經羅湖、落馬洲、深圳灣等口岸即日來回，夜晚返港）同外遊（多日不在港）；比例按口岸同外遊統計校準，標明模型估計，唔喺香港嘅市民唔會畫喺地圖扮喺香港",
      "右上角加設定按鈕：底圖、語言、市民數量、平衡顯示、慳電、低階模式、環境聲、字體同無障礙設定集中一處，另有重設所有偏好；「更多 → 設定」同原有控制照常同步",
    ],
  },
  {
    version: "20261225g", date: "2026-12-24",
    items: [
      "頂欄搜尋、城市數據、實時資訊、分享、探索、更多喺桌面、平板、手機全部顯示返，唔再俾大螢幕隱藏",
      "唔再自己重新載入：畫面慢嗰陣改做提示你選擇減少市民數量，唔會未經同意重新載入；更新版本、改畫質、慳電模式重新載入前會記住時間、視角同選中市民，返嚟唔使由頭嚟過",
      "全裝置介面統一設計：桌面、平板、手機同一套顏色、圓角同層次，頂欄同速度控制改成分組控制，手機底部改浮動操作欄並突出主要動作；港鐵跟真實軌道、標籤防重疊、渡輪單船來回修正一併包含；車輛更新更快更順；移除選中市民嘅粉紅色同行連線，畫面更乾淨，追蹤同市民卡不變；港鐵站擁擠圓圈縮細同淡啲；港鐵綫名用全名（港島綫、荃灣綫等），唔再顯示 ISL 等代號",
    ],
  },
  {
    version: "20261224s", date: "2026-12-24",
    items: [
      "更容易俾人搜尋到：標題同描述加入「香港即時地圖」「香港人口模擬」搜尋字眼，加常見問題結構化數據同網站介紹；冇加追蹤器",
    ],
  },
  {
    version: "20261224s", date: "2026-12-24",
    items: [
      "底圖統一：電腦、平板、手機預設都用原生暗色（黑白）底圖，唔再用全屏濾鏡；「更多 → 設定」可切換彩色底圖睇街道細節，選擇會記住",
    ],
  },
  {
    version: "20261224s", date: "2026-12-24",
    items: [
      "手機流暢度第三輪：預設 4,000 位模擬市民（每人約代表 1,883 人）、模擬同繪畫同畫面更新率解耦、放大／滑動期間市民車輛層凍結跟地圖移動、手機改用原生暗色底圖唔再全屏濾鏡、啟動分段生成唔再一次過阻塞",
    ],
  },
  {
    version: "20261224o", date: "2026-12-24",
    items: [
      "即日來回旅客未入境／已離境時唔再標示瞓覺，改為出行狀態；過夜旅客夜生活同深夜瞓覺維持不變",
    ],
  },
  {
    version: "20261224m", date: "2026-12-24",
    items: [
      "手機效能大修：底圖唔再每幀全屏濾鏡、手機以較低解像度同標記預算起步再自動調整、故事自動播放唔再全城重排、市民卡同統計唔再重複渲染隱藏面板",
      "活動節奏校準：旅客深夜唔再周圍去、夜生活過午夜慢慢收、瞓醒同午睡時間分散、週末做運動唔再全日高企、晚飯同返屋企時間錯開、平安夜提早收工（估算）",
      "診所／家務時間分散全日、考試溫書唔再喺公眾假期夜晚出現、午飯出行計入交通",
    ],
  },
  {
    version: "20261224d", date: "2026-12-24",
    items: [
      "修正口岸／機場設施道路同主網絡斷開時，的士同私家車直線穿越全港嘅問題：路線改經連通道路網",
      "乘客位置跟車輛即時同步，車輛轉向／調度後唔再留低乘客喺舊位置",
    ],
  },
  {
    version: "20261224b", date: "2026-12-24",
    items: [
      "家庭命名跟香港習慣：子女多數跟父姓、媽媽保留娘家姓、爺爺嫲嫲公公婆婆分得清、家務助理用原居地名、室友唔再扮家人；市民卡關係跟住揀中嘅人顯示",
      "手機流暢度：視野裁剪、每幀標記上限、全港縮放密度圖、動態解像度、預繪光暈同車輛圖、自適應畫質",
      "可靠性：首次使用介紹、加入主畫面、錯誤紀錄（只存本機）、市民故事同城市時刻分享卡、回報唔夾草稿、無障礙改善",
      "公開準備：頂欄同關於頁加 GitHub 項目連結、示範情境連結、常見問題、安全標頭同授權文件",
    ],
  },
  {
    version: "20261223m", date: "2026-12-23",
    items: [
      "城市細節：今日故事、屋企人同同行連結、個人習慣、衣着同攜帶物品、心聲一句",
      "地點人氣、月台擠迫、窗燈跟入住率、車輛目的地牌、告示同節日人流（跟真實日期）",
      "熱鬧程度、排隊、升降機天橋人流、招牌燈光、海況天氣、深夜城市節奏",
      "載入加速：數據緊湊編碼、市民分批生成、面板延遲載入，核心載入量減約三分之一",
    ],
  },
  {
    version: "20261223m", date: "2026-12-23",
    items: [
      "職業加細到 98 種職銜：護士、巴士司機、街市檔販、幼稚園老師等，市民卡顯示職銜加工作地點",
      "每個職銜對應統計處九大職業類、21 種行業同真實工作地點類型，作息跟職銜（夜更、輪班、清晨）",
      "搜尋可以打職銜搵人，地圖可以按職業大類篩選，校準面板有職業分佈對照",
    ],
  },
  {
    version: "20261223m", date: "2026-12-23",
    items: [
      "活動分佈逐小時校準：23:00 瞓覺由約 85% 修正到約三成，大部分人喺屋企休息／休閒",
      "車輛數量跟真實班次：繁忙時間約 7,300 架公共交通車輛行駛中，分層模擬同渲染",
      "市民同車輛平衡顯示：市民按代表人口、車輛按載客量加權，唔會變成巴士模擬器",
      "電車標籤修正；廣東話介面英文詞彙全面清理（預計到站、空氣質素健康指數等）",
    ],
  },
  {
    version: "20261223m", date: "2026-12-23",
    items: [
      "「探索」新面板：導賞、真實預計到站、即時圖層、市民人生、15 分鐘生活圈",
      "規劃／年代對照、城市日報、聽日預測、異常偵測、我的通勤",
      "地下城市、海空交通、微氣候、氣候適應、生態、房屋小店、關懷城市、語言景觀、飲食地圖",
      "城市明信片、成就、課室模式、電視模式、低階裝置模式、研究匯出",
      "公開數據介面／嵌入卡、社區修正、開源治理文件、搜尋引擎優化",
    ],
  },
  {
    version: "20261223m", date: "2026-12-23",
    items: [
      "校準面板：模擬數字同真實基準並排，偏差一目了然",
      "數據新鮮度面板：每個來源、更新日期、即時數據來源健康狀態",
      "分享連結：時間、種子、地圖、追蹤對象一條連結重現同一畫面",
      "時間回放：拖去今日朝早、聽日、週末或者公眾假期",
      "「如果」情境：八號風球、港鐵停駛、過海隧道封閉、演唱會散場",
      "地區比較、繁／簡／英語言切換、字體大小、色弱友善顏色",
      "載入瘦身＋離線快取、深色地圖風格、每週數據自動更新",
    ],
  },
  {
    version: "20261223m", date: "2026-12-23",
    items: ["隧道車輛唔再喺海面行", "港鐵跟真軌道、巴士跟真路線", "統一搜尋", "緊急車輛", "人口檔位 6,000–20,000"],
  },
];

const CB_PALETTE = ["#0072B2", "#E69F00", "#009E73", "#CC79A7", "#56B4E9", "#D55E00", "#F0E442", "#000000",
  "#332288", "#88CCEE", "#AA4499", "#117733", "#999933", "#DDCC77", "#882255"];

let ctx = null;
let lang = uiLang();
if (!STR[lang]) lang = "zh-HK";
const t = (k) => STR[lang][k] || STR["zh-HK"][k] || k;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function parseShareParams() {
  const p = new URLSearchParams(location.search);
  const num = (k) => { const v = Number(p.get(k)); return Number.isFinite(v) && p.has(k) ? v : null; };
  return {
    seed: num("seed"), time: p.get("t"), lat: num("lat"), lng: num("lng"), zoom: num("z"),
    tier: num("tier"), sel: num("sel"), follow: num("follow"), vehicle: p.get("veh"),
    scenario: p.get("sc"), lang: p.get("lang"),
  };
}

function applyLanguage(persist = false) {
  document.documentElement.lang = lang === "en" ? "en" : lang;
  document.querySelectorAll("[data-i18n]").forEach((el) => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll("[data-i18n-aria]").forEach((el) => { const label = t(el.dataset.i18nAria); el.setAttribute("aria-label", label); el.title = label; });
  globalThis.__hkpulseLang = lang;
  if (persist) localStorage.setItem("hkpulse-lang", lang);
  const sel = $("featLang"); if (sel) sel.value = lang;
}

function applyA11y() {
  const fs = localStorage.getItem("hkpulse-font") || "normal";
  document.documentElement.dataset.font = fs;
  const cb = localStorage.getItem("hkpulse-cb") === "1";
  document.documentElement.classList.toggle("cb-palette", cb);
  if (ctx?.activities) {
    const acts = Object.values(ctx.activities);
    acts.forEach((a, i) => {
      if (!a._origColor) a._origColor = a.color;
      a.color = cb ? CB_PALETTE[i % CB_PALETTE.length] : a._origColor;
    });
    ctx.onPaletteChange?.();
  }
  const rm = localStorage.getItem("hkpulse-rm") === "1"
    || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  document.documentElement.classList.toggle("reduced-motion", !!rm);
}

function sheetHtml() {
  return `
  <div class="feat-sheet" id="featSheet" role="dialog" aria-modal="true" aria-label="HKPulseLive">
    <div class="feat-card">
      <div class="feat-head">
        <div class="feat-tabs" role="tablist">
          ${["calibration", "freshness", "compare", "scenario", "replay", "settings", "changelog"]
            .map((k) => `<button type="button" role="tab" data-feat-tab="${k}">${t(k)}</button>`).join("")}
        </div>
        <button type="button" class="ghost" id="featClose">${t("close")}</button>
      </div>
      <div class="feat-body" id="featBody" tabindex="0"></div>
    </div>
  </div>
  <div class="scenario-banner hidden" id="scenarioBanner" role="status"></div>
  <button type="button" class="update-toast hidden" id="updateToast">${t("updateReady")}</button>`;
}

let activeTab = "calibration";
function openSheet(tab) {
  activeTab = tab || activeTab;
  $("featSheet").classList.add("open");
  renderTab();
  $("featClose").focus();
}
function closeSheet() { $("featSheet").classList.remove("open"); }

function renderTab() {
  document.querySelectorAll("[data-feat-tab]").forEach((b) =>
    b.classList.toggle("on", b.dataset.featTab === activeTab));
  const body = $("featBody");
  ({ calibration: renderCalibration, freshness: renderFreshness, compare: renderCompare,
     scenario: renderScenario, replay: renderReplay, settings: renderSettings,
     changelog: renderChangelog }[activeTab] || renderCalibration)(body);
}

/* ---------- Calibration ---------- */
function pct(n, d) { return d ? (100 * n / d) : 0; }
function devClass(sim, bench, tol = 5) {
  const d = Math.abs(sim - bench);
  return d <= tol ? "ok" : d <= tol * 2 ? "warn" : "bad";
}
function calibRow(label, sim, bench, unit = "%", tol = 5, note = "") {
  return `<tr><td>${esc(label)}</td><td>${sim.toFixed(1)}${unit}</td><td>${bench.toFixed(1)}${unit}</td>
    <td class="dev ${devClass(sim, bench, tol)}">${(sim - bench >= 0 ? "+" : "")}${(sim - bench).toFixed(1)}</td>
    <td class="hint">${esc(note)}</td></tr>`;
}
function renderCalibration(body) {
  const e = ctx.engine(); const s = e.stats(); const total = e.agents.length || 1;
  const act = (id) => pct(s.counts[id] || 0, total);
  const tourists = e.agents.filter((a) => a.role === "tourist");
  const mainland = pct(tourists.filter((a) => /內地|中國|Mainland/.test(a.origin || "")).length, tourists.length || 1);
  const modes = {};
  for (const a of e.agents) if (a.activity === "commute" || a.activity === "wait") modes[a.mode || "?"] = (modes[a.mode || "?"] || 0) + 1;
  const commuteTotal = Object.values(modes).reduce((x, y) => x + y, 0) || 1;
  const load = {};
  for (const v of e.vehicles) {
    if (!v.realCapacity) continue;
    const k = v.kind; load[k] = load[k] || { sum: 0, n: 0 };
    load[k].sum += (v.passengers?.size || 0) / v.realCapacity; load[k].n += 1;
  }
  const loadRow = (kind, label, bench) => load[kind]?.n
    ? calibRow(label, 100 * load[kind].sum / load[kind].n, bench, "%", 15, "模擬估計") : "";
  const hour = e.simTime.getHours();
  const dow = e.simTime.getDay();
  const weekend = dow === 0 || dow === 6 || e.world.holiday;
  const activityTargetLabel = `${weekend ? "週末／假期" : "平日"} ${String(hour).padStart(2, "0")}:00`;
  const targetRow = ACTIVITY_TARGETS[weekend ? "weekend" : "weekday"][hour];
  const activityRows = ACTIVITY_ORDER.map((id, i) =>
    calibRow(ACTIVITIES[id]?.label || id, act(id), targetRow[i], "%", 6, "估計目標")).join("");
  const fleet = e.fleetStats ? e.fleetStats() : {};
  const balance = e.representedStats ? e.representedStats() : { citizens: total, scale: 753, representedPopulation: 7530000, publicVehicles: 0, vehicles: e.vehicles.length, passengersAboard: 0, aboardSharePct: 0, passengersPerVehicle: 0, travellingRepresented: 0, travellingSharePct: 0 };
  const fleetRows = Object.entries(FLEET_BENCHMARKS).map(([kind, bench]) => {
    const sim = fleet[kind]?.vehicles || 0;
    return `<tr><td>${esc(bench.label)}</td><td>${sim.toLocaleString()}</td>
      <td>${bench.peakInService.toLocaleString()}</td><td>${bench.fleet.toLocaleString()}</td>
      <td class="hint">${esc(bench.note)}${fleet[kind]?.lightweight ? `；輕量模擬 ${fleet[kind].lightweight.toLocaleString()} 架` : ""}</td></tr>`;
  }).join("");
  const jobs = e.jobStats ? e.jobStats() : { employed: 0, byTitle: {}, byRole: {}, byGroup: {}, byIndustry: {} };
  const groupRows = OCCUPATION_GROUPS.map((g) =>
    calibRow(g.label, pct(jobs.byGroup[g.id] || 0, jobs.employed || 1), g.sharePct, "%", 6, "統計處 2025")).join("");
  const incomeRows = OCCUPATION_GROUPS.map((g) => {
    const sim = jobs.incomeByGroup?.[g.id] || 0;
    const bench = INCOME_BENCHMARKS.byGroup[g.id];
    return sim ? `<tr><td>${esc(g.label)}</td><td>HK$${sim.toLocaleString()}</td><td>HK$${bench.toLocaleString()}</td><td>${sim >= bench ? "+" : ""}${(sim - bench).toLocaleString()}</td><td class="hint">模型估計</td></tr>` : "";
  }).join("");
  const roleRows = ROLES.filter((r) => jobs.byRole[r.id]).map((r) => {
    const titles = JOB_TITLES.filter((j) => j.role === r.id);
    const top = titles.map((j) => [j.label, jobs.byTitle[j.id] || 0])
      .sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([label, n]) => `${label} ${n}`).join("、");
    return `<tr><td>${esc(r.label)}</td><td>${(jobs.byRole[r.id] || 0).toLocaleString()}</td>
      <td>${titles.length} 種</td><td class="hint">${esc(top)}</td></tr>`;
  }).join("");
  const districtRows = ctx.districts.map((d) => {
    const simShare = pct(e.agents.filter((a) => a.districtId === d.id).length, total);
    const benchShare = pct(d.pop, ctx.districts.reduce((x, y) => x + y.pop, 0));
    return calibRow(d.name, simShare, benchShare, "%", 1.5);
  }).join("");
  body.innerHTML = `
    <p class="hint">模擬時間 ${esc(e.simTime.toLocaleString("zh-HK"))} · ${total.toLocaleString()} 位模擬市民。
    基準來源：2021 人口普查、運輸署／港鐵 2024 乘客量、旅發局 2025 訪港數字（見 data/*-manifest.json）。
    活動分佈冇官方即時基準，用合理範圍對照，標明係估計。</p>
    <h3>活動分佈：逐小時目標對比（${activityTargetLabel}）</h3>
    <p class="hint">目標曲線由香港睡眠調查（瞓覺時間偏夜，23:00 大部分成人仲醒緊）、
    人口普查／綜合住戶統計勞動結構、學校時間、港鐵／巴士逐小時乘客量同零售餐飲營業時間推導；
    香港冇官方逐小時時間運用表，所以標明係估計。自動測試會檢查 00/03/06/08/10/13/18/20/23 時檢查點。</p>
    <table class="calib"><thead><tr><th>活動</th><th>模擬</th><th>目標</th><th>偏差</th><th></th></tr></thead><tbody>
      ${activityRows}
    </tbody></table>
    <h3>行駛中車隊數量（現實班次推導）</h3>
    <p class="hint">每條路線方向架數＝（單程時間＋總站停留）÷ 當時班距，頭尾班車同服務日跟運輸署數據；
    港鐵各線班距用已公布服務頻率估計。基準係營辦商／運輸署公布車隊約數。</p>
    <table class="calib"><thead><tr><th>交通工具</th><th>模擬行駛中</th><th>繁忙時間基準</th><th>車隊總數</th><th>備註</th></tr></thead><tbody>
      ${fleetRows}
    </tbody></table>
    <h3>市民同車輛點樣平衡（代表人口）</h3>
    <p class="hint">公平唔係標記數量一樣，而係代表嘅人數一樣：每位模擬市民代表約 ${balance.representedScale().toLocaleString()} 人，
    車輛就係真實班次全數，載客係按容量同乘客量推算嘅總數。活動百分比按代表人口計，唔係按標記數。
    「平衡顯示」開住嗰陣，市民點按代表人口加權、車輛按載客量加權，唔會變成巴士模擬器。</p>
    <table class="calib"><tbody>
      <tr><td>模擬市民／代表人口</td><td>${balance.citizens.toLocaleString()} 位</td><td>${balance.representedPopulation.toLocaleString()} 人</td><td class="hint">每位約代表 ${balance.representedScale().toLocaleString()} 人</td></tr>
      <tr><td>行駛中車輛（公共交通）</td><td>${balance.publicVehicles.toLocaleString()} 架</td><td>全部車輛 ${balance.vehicles.toLocaleString()} 架</td><td class="hint">真實班次數量</td></tr>
      <tr><td>車上乘客（推算總數）</td><td>${balance.passengersAboard.toLocaleString()} 人</td><td>佔人口 ${balance.aboardSharePct}%</td><td class="hint">平均每架 ${balance.passengersPerVehicle} 人</td></tr>
      <tr><td>出行中市民（通勤＋等車，代表人口）</td><td>${balance.travellingRepresented.toLocaleString()} 人</td><td>佔人口 ${balance.travellingSharePct}%</td><td class="hint">同車上乘客對照，唔重複計算</td></tr>
    </tbody></table>
    <h3>通勤交通工具比例（2021 普查表 6.21）</h3>
    <table class="calib"><tbody>
      ${calibRow("港鐵", pct(modes.mtr || 0, commuteTotal), 43)}
      ${calibRow("巴士", pct(modes.bus || 0, commuteTotal), 25)}
      ${calibRow("私家車／的士", pct(modes.road || 0, commuteTotal), 7.1)}
      ${calibRow("步行", pct(modes.walk || 0, commuteTotal), 10.5)}
    </tbody></table>
    <h3>載客率（2024 乘客量校準，模擬估計）</h3>
    <table class="calib"><tbody>
      ${loadRow("mtr", "港鐵平均載客率", 55)}${loadRow("bus", "巴士平均載客率", 45)}
      ${loadRow("minibus", "小巴平均載客率", 60)}${loadRow("ferry", "渡輪平均載客率", 40)}
      ${loadRow("lrt", "輕鐵平均載客率", 55)}${loadRow("tram", "電車平均載客率", 50)}
    </tbody></table>
    <h3>旅客來源（旅發局 2025）</h3>
    <table class="calib"><tbody>
      ${calibRow("內地旅客佔旅客", mainland, 75.83, "%", 8, `旅客樣本 ${tourists.length} 人`)}
    </tbody></table>
    <h3>職業分佈（98 種職銜，統計處九大類對照）</h3>
    <p class="hint">在職市民每人有具體職銜（例如護士、巴士司機、街市檔販），職銜比例係母角色內嘅估計分佈，
    母角色總比例不變；九大職業類基準係統計處 2025 年綜合住戶統計（就業人口比例）。
    模擬市民入面在職約 ${jobs.employed.toLocaleString()} 人（家務助理計入非技術工人）。</p>
    <table class="calib"><thead><tr><th>職業大類</th><th>模擬</th><th>基準</th><th>偏差</th><th></th></tr></thead>
    <tbody>${groupRows}</tbody></table>
    <h3>月入中位數（模型估計，統計處 2025 對照）</h3>
    <p class="hint">基準係統計處《2025 年收入及工時按年統計調查》（2025 年 5–6 月，月薪中位數 HK$21,200）
    同綜合住戶統計 2025 年就業收入中位數（全港約 HK$${INCOME_BENCHMARKS.overall.toLocaleString()}），模擬在職市民（唔計家務助理）
    月入中位數約 HK$${(jobs.incomeMedian || 0).toLocaleString()}。該調查唔包括政府僱員同留宿家務助理；
    冇官方逐職銜薪酬表，所以每種職銜中位數係按職業大類／行業中位數推導嘅估計，
    個別市民再按年齡同個人差異浮動。學生係零用／兼職、退休係退休金／津貼、
    家庭照顧者冇個人收入、旅客唔計本地收入，全部標明模型估計。</p>
    <table class="calib"><thead><tr><th>職業大類</th><th>模擬月入中位數</th><th>統計處基準</th><th>偏差</th><th></th></tr></thead>
    <tbody>${incomeRows}</tbody></table>
    <table class="calib"><thead><tr><th>母角色</th><th>模擬人數</th><th>職銜種類</th><th>最多三種</th></tr></thead>
    <tbody>${roleRows}</tbody></table>
    <h3>十八區人口分佈（普查／區議會分區人口）</h3>
    <table class="calib"><thead><tr><th>地區</th><th>模擬</th><th>基準</th><th>偏差</th><th></th></tr></thead>
    <tbody>${districtRows}</tbody></table>`;
}

/* ---------- 3. Data freshness ---------- */
const MANIFESTS = [
  ["open-data-manifest.json", "開放數據總覽"], ["transit-manifest.json", "交通路線／班次（運輸署 GTFS、港鐵）"],
  ["places-manifest.json", "全港地點庫"], ["official-manifest.json", "官方名冊（學校／醫院／康文署等）"],
  ["roads-manifest.json", "道路網絡（OSM）"], ["rail-manifest.json", "軌道幾何（OSM）"],
  ["capacity-manifest.json", "車輛容量／乘客量"], ["tourist-manifest.json", "旅客基準（旅發局）"],
  ["events-manifest.json", "活動／場館"], ["jobs-manifest.json", "職業／就業（統計處）"],
];
async function renderFreshness(body) {
  body.innerHTML = `<p class="hint">載入中…</p>`;
  const rows = await Promise.all(MANIFESTS.map(async ([file, label]) => {
    try {
      const d = await (await fetch(`data/${file}?v=${APP_VERSION}`)).json();
      const when = d.generated || d.metadata?.compiled || d.meta?.generated || "—";
      return `<tr><td>${esc(label)}</td><td><code>data/${file}</code></td><td>${esc(when)}</td></tr>`;
    } catch { return `<tr><td>${esc(label)}</td><td><code>data/${file}</code></td><td class="dev bad">未能讀取</td></tr>`; }
  }));
  let inventory = "";
  try {
    const inv = await (await fetch(`data/datagov-inventory.json?v=${APP_VERSION}`)).json();
    inventory = `DATA.GOV.HK 目錄審計：${Array.isArray(inv) ? inv.length : "?"} 個數據集。`;
  } catch { /* optional */ }
  const live = ctx.apiStatus ? Object.entries(ctx.apiStatus()) : [];
  const liveRows = live.map(([name, v]) => {
    const ageMin = v.at ? Math.round((Date.now() - v.at) / 60000) : null;
    const health = !v.ok ? "中斷（用後備／模擬值）" : ageMin > 5 ? `過期（${ageMin} 分鐘前）` : "正常";
    return `<tr><td>${esc(name)}</td><td class="${v.ok && ageMin <= 5 ? "dev ok" : "dev warn"}">${health}</td><td>${esc(v.detail || "")}</td></tr>`;
  }).join("");
  body.innerHTML = `
    <h3>即時數據來源</h3>
    <table class="calib"><thead><tr><th>來源</th><th>狀態</th><th>備註</th></tr></thead>
    <tbody>${liveRows || `<tr><td colspan="3">尚未有數據來源狀態</td></tr>`}</tbody></table>
    <h3>靜態數據集</h3>
    <table class="calib"><thead><tr><th>數據</th><th>檔案</th><th>生成日期</th></tr></thead>
    <tbody>${rows.join("")}</tbody></table>
    <p class="hint">${esc(inventory)} 每週自動更新 workflow 會重跑數據 pipeline 並開 PR（唔自動 merge）。
    授權：政府數據按 <a href="https://data.gov.hk/en/terms-and-conditions" target="_blank" rel="noopener">DATA.GOV.HK 條款</a> 使用並標明出處；
    地點／道路／軌道 © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>（ODbL）；
    暗色底圖磚 © Esri；彩色底圖磚 © OpenStreetMap 貢獻者（可在「更多 → 設定」切換）。模擬推算同真實數據喺介面上有標明。</p>`;
}

/* ---------- 4. District comparison ---------- */
function districtSummary(id) {
  const e = ctx.engine();
  const d = ctx.districts.find((x) => x.id === id);
  const agents = e.agents.filter((a) => a.districtId === id);
  const acts = {};
  const places = {};
  for (const a of agents) { acts[a.activity] = (acts[a.activity] || 0) + 1; if (a.place) places[a.place] = (places[a.place] || 0) + 1; }
  const topAct = Object.entries(acts).sort((x, y) => y[1] - x[1]).slice(0, 3)
    .map(([k, v]) => `${ctx.activities[k]?.label || k} ${pct(v, agents.length || 1).toFixed(0)}%`).join("、");
  const busiest = Object.entries(places).sort((x, y) => y[1] - x[1])[0]?.[0] || "—";
  const nearVehicles = e.vehicles.filter((v) => Math.hypot(v.lat - d.lat, v.lng - d.lng) < 0.03);
  const loads = nearVehicles.filter((v) => v.realCapacity)
    .map((v) => (v.passengers?.size || 0) / v.realCapacity);
  const h = e.simTime.getHours();
  const phase = h < 6 ? "深夜休息" : h < 10 ? "朝早通勤" : h < 14 ? "午飯時間" : h < 18 ? "下午活動" : h < 22 ? "黃昏／夜生活" : "夜深";
  return { d, agents: agents.length, represented: Math.round(agents.length * e.representedScale()),
    topAct, busiest, vehicles: nearVehicles.length,
    avgLoad: loads.length ? pct(loads.reduce((x, y) => x + y, 0), loads.length) : 0, phase };
}
function renderCompare(body) {
  const opts = (sel) => ctx.districts.map((d) =>
    `<option value="${d.id}" ${d.id === sel ? "selected" : ""}>${esc(d.name)}</option>`).join("");
  body.innerHTML = `<div class="feat-grid2">
      <label>${t("districtA")}<select id="cmpA">${opts("KT")}</select></label>
      <label>${t("districtB")}<select id="cmpB">${opts("CW")}</select></label></div>
    <div id="cmpOut"></div>`;
  const draw = () => {
    const a = districtSummary($("cmpA").value); const b = districtSummary($("cmpB").value);
    const row = (label, x, y) => `<tr><td>${label}</td><td>${esc(x)}</td><td>${esc(y)}</td></tr>`;
    $("cmpOut").innerHTML = `<table class="calib"><thead><tr><th></th><th>${esc(a.d.name)}</th><th>${esc(b.d.name)}</th></tr></thead><tbody>
      ${row("模擬市民", a.agents.toLocaleString(), b.agents.toLocaleString())}
      ${row("代表人口", `約 ${a.represented.toLocaleString()}`, `約 ${b.represented.toLocaleString()}`)}
      ${row("主要活動", a.topAct, b.topAct)}
      ${row("最旺地點", a.busiest, b.busiest)}
      ${row("附近車輛", a.vehicles, b.vehicles)}
      ${row("平均載客率", `${a.avgLoad.toFixed(0)}%`, `${b.avgLoad.toFixed(0)}%`)}
      ${row("節奏階段", a.phase, b.phase)}
    </tbody></table><p class="hint">以市民居住地區計算；載客率為模擬估計。</p>`;
  };
  $("cmpA").onchange = draw; $("cmpB").onchange = draw; draw();
}

/* ---------- 5. What-if scenarios ---------- */
const MTR_LINE_NAMES = ["荃灣綫", "港島綫", "觀塘綫", "將軍澳綫", "東涌綫", "東鐵綫", "屯馬綫", "南港島綫", "迪士尼綫", "機場快綫"];
const TUNNELS = ["西區海底隧道", "海底隧道（紅磡）", "東區海底隧道"];
function renderScenario(body) {
  const active = ctx.engine().world.scenario;
  body.innerHTML = `<p class="hint">${t("simNote")}</p>
    <div class="feat-scenarios">
      <button type="button" data-sc="t8">🌀 八號風球</button>
      <label>港鐵停駛<select id="scLine">${MTR_LINE_NAMES.map((n) => `<option>${n}</option>`).join("")}</select>
        <button type="button" data-sc="mtr">套用</button></label>
      <label>過海隧道封閉<select id="scTunnel">${TUNNELS.map((n) => `<option>${n}</option>`).join("")}</select>
        <button type="button" data-sc="tunnel">套用</button></label>
      <button type="button" data-sc="kaitak">🎤 啟德演唱會散場（50,000 人）</button>
      <button type="button" data-sc="coliseum">🎤 紅館演唱會散場（12,500 人）</button>
      ${active ? `<button type="button" data-sc="exit" class="ghost">${t("exitScenario")}</button>` : ""}
    </div>
    <p class="hint" id="scNote">${active ? `${t("scenarioBanner")}：${esc(active)}` : ""}</p>`;
  body.querySelectorAll("[data-sc]").forEach((btn) => {
    btn.onclick = () => {
      const kind = btn.dataset.sc;
      if (kind === "exit") ctx.exitScenario();
      else ctx.applyScenario(kind, {
        line: $("scLine")?.value, tunnel: $("scTunnel")?.value,
      });
      renderScenario(body);
    };
  });
}
export function showScenarioBanner(label) {
  const b = $("scenarioBanner");
  if (!b) return;
  if (!label) { b.classList.add("hidden"); b.textContent = ""; return; }
  b.textContent = `⚠️ ${t("scenarioBanner")}：${label}（${t("simNote")}）`;
  b.classList.remove("hidden");
}

/* ---------- 6. Time replay ---------- */
function renderReplay(body) {
  const e = ctx.engine();
  const local = new Date(e.simTime.getTime() - e.simTime.getTimezoneOffset() * 60000)
    .toISOString().slice(0, 16);
  body.innerHTML = `
    <p class="hint">模擬由種子＋時間確定性重算；同一種子同一時間，畫面一致。播放／暫停／速度用返底部時間加速器。</p>
    <label>日期時間<input type="datetime-local" id="replayWhen" value="${local}"></label>
    <div class="row-btns"><button type="button" id="replayGo">${t("jump")}</button></div>
    <label>今日時間軸<input type="range" id="replaySlider" min="0" max="1439"
      value="${e.simTime.getHours() * 60 + e.simTime.getMinutes()}"></label>
    <div class="row-btns">
      <button type="button" data-jump="rush">${t("earlier")}</button>
      <button type="button" data-jump="tomorrow">${t("tomorrow")}</button>
      <button type="button" data-jump="weekend">${t("weekend")}</button>
      <button type="button" data-jump="holiday">${t("holiday")}</button>
    </div>`;
  const jump = (date) => { ctx.jumpTo(date); renderReplay(body); };
  $("replayGo").onclick = () => { const v = $("replayWhen").value; if (v) jump(new Date(v)); };
  $("replaySlider").onchange = (ev) => {
    const d = new Date(ctx.engine().simTime);
    d.setHours(Math.floor(ev.target.value / 60), ev.target.value % 60, 0, 0);
    jump(d);
  };
  body.querySelectorAll("[data-jump]").forEach((btn) => {
    btn.onclick = () => {
      const now = new Date(ctx.engine().simTime); const d = new Date(now);
      if (btn.dataset.jump === "rush") d.setHours(8, 15, 0, 0);
      if (btn.dataset.jump === "tomorrow") d.setDate(d.getDate() + 1);
      if (btn.dataset.jump === "weekend") { do { d.setDate(d.getDate() + 1); } while (![0, 6].includes(d.getDay())); d.setHours(14, 0, 0, 0); }
      if (btn.dataset.jump === "holiday") {
        const holidays = ["2026-12-25", "2026-12-26", "2027-01-01", "2027-02-06", "2027-02-07", "2027-02-08", "2027-04-03", "2027-04-05", "2027-04-06", "2027-05-01", "2027-05-13", "2027-06-09", "2027-07-01"];
        const next = holidays.map((h) => new Date(`${h}T14:00:00`)).find((h) => h > now) || new Date("2027-01-01T14:00:00");
        jump(next); return;
      }
      jump(d);
    };
  });
}

/* ---------- 7. Settings / language / a11y ---------- */
function renderSettings(body) {
  const tier = localStorage.getItem("hkpulse-quality") || "auto";
  const balanced = $("togBalance") ? $("togBalance").checked : true;
  const battery = localStorage.getItem("hkpulse-battery-saver") === "1";
  const lowEnd = localStorage.getItem("hkpulse-lowend") === "1";
  const sound = !!ctx.state?.().soundOn;
  body.innerHTML = `
    <label>${t("language")}<select id="featLang">
      <option value="zh-HK">繁體中文（廣東話）</option>
      <option value="zh-CN">简体中文</option>
      <option value="en">English</option></select></label>
    <label>${t("basemap")}<select id="featBasemap">
      <option value="dark">${t("basemapDark")}</option><option value="colour">${t("basemapColour")}</option></select></label>
    <label>${t("citizenTier")}<select id="featTier">
      <option value="auto">${t("tierAuto")}</option>
      <option value="4000">4,000</option><option value="6000">6,000</option>
      <option value="10000">10,000</option><option value="15000">15,000</option>
      <option value="20000">20,000</option>
      ${tier !== "auto" && !["4000","6000","10000","15000","20000"].includes(tier) ? `<option value="${esc(tier)}">${Number(tier).toLocaleString()}</option>` : ""}</select></label>
    <label>${t("customCitizens")}<span class="quality-custom-row">
      <input id="featTierCustom" type="number" min="3000" step="500" inputmode="numeric" placeholder="30000" value="${tier !== "auto" ? esc(tier) : ""}">
      <button type="button" id="featTierCustomApply">${t("customApply")}</button></span></label>
    <p class="hint" id="featTierCustomWarn" role="status">${t("customWarn")}</p>
    <fieldset class="feat-layers"><legend>${t("showLayers")}</legend>
      ${["people","vehicles","labels","rail"].map((k) => `<label class="feat-check"><input type="checkbox" data-feat-layer="${k}" ${ctx.renderer()?.layers?.[k] !== false ? "checked" : ""}> ${t("layer" + k[0].toUpperCase() + k.slice(1))}</label>`).join("")}
    </fieldset>
    <label class="feat-check"><input type="checkbox" id="featBalance" ${balanced ? "checked" : ""}> ${t("balanced")}</label>
    <label class="feat-check"><input type="checkbox" id="featBattery" ${battery ? "checked" : ""}> ${t("battery")}</label>
    <label class="feat-check"><input type="checkbox" id="featLowEnd" ${lowEnd ? "checked" : ""}> ${t("lowEnd")}</label>
    <label class="feat-check"><input type="checkbox" id="featSound" ${sound ? "checked" : ""}> ${t("sound")}</label>
    <label>${t("fontSize")}<select id="featFont">
      <option value="normal">${t("normal")}</option><option value="large">${t("large")}</option>
      <option value="xlarge">${t("xlarge")}</option></select></label>
    <label class="feat-check"><input type="checkbox" id="featCb" ${localStorage.getItem("hkpulse-cb") === "1" ? "checked" : ""}> ${t("colourBlind")}</label>
    <label class="feat-check"><input type="checkbox" id="featRm" ${localStorage.getItem("hkpulse-rm") === "1" ? "checked" : ""}> ${t("reducedMotion")}</label>
    <p class="hint">${t("reloadNote")}</p>
    <div class="row-btns"><button type="button" id="featReset">${t("resetPrefs")}</button></div>
    <p class="hint">地點、路線同市民名保持官方／原名；動態內容（市民卡等）以廣東話為主。
    鍵盤：<kbd>/</kbd> 搜尋、<kbd>Space</kbd> 暫停、<kbd>f</kbd> 隨機追蹤、<kbd>m</kbd> 更多、<kbd>Esc</kbd> 關閉。</p>`;
  $("featLang").value = lang;
  $("featFont").value = localStorage.getItem("hkpulse-font") || "normal";
  $("featBasemap").value = localStorage.getItem("hkpulse-basemap") === "colour" ? "colour" : "dark";
  $("featTier").value = tier;
  $("featBasemap").onchange = (e) => { ctx.renderer()?.setBasemapMode?.(e.target.value); };
  $("featLang").onchange = (e) => { lang = e.target.value; applyLanguage(true); renderTab(); };
  $("featFont").onchange = (e) => { localStorage.setItem("hkpulse-font", e.target.value); applyA11y(); };
  $("featCb").onchange = (e) => { localStorage.setItem("hkpulse-cb", e.target.checked ? "1" : "0"); applyA11y(); };
  $("featRm").onchange = (e) => { localStorage.setItem("hkpulse-rm", e.target.checked ? "1" : "0"); applyA11y(); };
  const applyTier = (value) => {
    const q = $("qualitySelect");
    if (q) {
      if (![...q.options].some((o) => o.value === String(value))) {
        const opt = document.createElement("option");
        opt.value = String(value); opt.textContent = Number(value).toLocaleString();
        q.appendChild(opt);
      }
      q.value = String(value); q.dispatchEvent(new Event("change"));
    } else {
      // Mirror app.js huge-count arming if the left panel is absent.
      try {
        if (Number(value) > 200000) sessionStorage.setItem("hkpulse-huge-count-armed", String(value));
        else sessionStorage.removeItem("hkpulse-huge-count-armed");
      } catch { /* ignore */ }
      localStorage.setItem("hkpulse-quality", String(value)); window.__hkpulseSaveResume?.(); location.reload();
    }
  };
  $("featTier").onchange = (e) => applyTier(e.target.value);
  $("featTierCustomApply").onclick = () => {
    const n = Math.floor(Number($("featTierCustom").value));
    if (!Number.isSafeInteger(n) || n < 3000) { $("featTierCustomWarn").textContent = t("customInvalid"); $("featTierCustom").focus(); return; }
    if (n > 50000 && !window.confirm(t("customConfirm"))) return;
    applyTier(n);
  };
  body.querySelectorAll("[data-feat-layer]").forEach((c) => {
    c.onchange = () => ctx.renderer()?.setLayer(c.dataset.featLayer, c.checked);
  });
  $("featBalance").onchange = (e) => {
    const tog = $("togBalance");
    if (tog) { tog.checked = e.target.checked; tog.dispatchEvent(new Event("change")); }
    else if (ctx.renderer()) ctx.renderer().balanceMode = e.target.checked;
  };
  $("featBattery").onchange = (e) => {
    if (e.target.checked) { localStorage.setItem("hkpulse-battery-saver", "1"); localStorage.setItem("hkpulse-lowend", "1"); }
    else { localStorage.removeItem("hkpulse-battery-saver"); localStorage.removeItem("hkpulse-lowend"); }
    window.__hkpulseSaveResume?.(); location.reload();
  };
  $("featLowEnd").onchange = (e) => {
    if (e.target.checked) { localStorage.setItem("hkpulse-lowend", "1"); localStorage.setItem("hkpulse-tier", "6000"); }
    else { localStorage.removeItem("hkpulse-lowend"); localStorage.removeItem("hkpulse-battery-saver"); }
    window.__hkpulseSaveResume?.(); location.reload();
  };
  $("featSound").onchange = () => { $("btnSound")?.click(); };
  $("featReset").onclick = (e) => {
    for (const k of Object.keys(localStorage)) if (k.startsWith("hkpulse-")) localStorage.removeItem(k);
    e.target.textContent = t("resetDone");
    window.__hkpulseSaveResume?.(); location.reload();
  };
}

/* ---------- 8. Changelog ---------- */
function renderChangelog(body) {
  body.innerHTML = CHANGELOG.map((c) => `
    <h3>${esc(c.date)} · v${esc(c.version)}</h3>
    <ul>${c.items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>`).join("");
}

/* ---------- Share link ---------- */
export function shareUrl() {
  const e = ctx.engine(); const r = ctx.renderer(); const st = ctx.state();
  const centre = r?.map?.getCenter?.();
  const p = new URLSearchParams();
  if (e.seedValue != null) p.set("seed", String(e.seedValue));
  p.set("t", e.simTime.toISOString());
  if (centre) { p.set("lat", centre.lat.toFixed(5)); p.set("lng", centre.lng.toFixed(5)); p.set("z", String(r.getZoom())); }
  p.set("tier", String(e.agents.length));
  if (st.selected) p.set("sel", String(st.selected.id));
  if (st.follow) p.set("follow", String(st.follow.id));
  if (st.selectedVehicle) p.set("veh", `${st.selectedVehicle.kind}:${st.selectedVehicle.routeLabel || st.selectedVehicle.route || ""}`);
  if (e.world.scenario) p.set("sc", e.world.scenario);
  p.set("lang", lang);
  return `${location.origin}${location.pathname}?${p.toString()}`;
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register(`sw.js?v=${APP_VERSION}`).then((reg) => {
    reg.addEventListener("updatefound", () => {
      const sw = reg.installing;
      sw?.addEventListener("statechange", () => {
        if (sw.state === "installed" && navigator.serviceWorker.controller) {
          const toast = $("updateToast");
          toast.classList.remove("hidden");
          toast.onclick = () => { window.__hkpulseSaveResume?.(); window.__hkpulseUpdateAccepted = true; sw.postMessage({ type: "SKIP_WAITING" }); };
        }
      });
    });
  }).catch(() => { /* offline cache is progressive enhancement */ });
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!reloading && window.__hkpulseUpdateAccepted) { reloading = true; location.reload(); }
  });
}

export function initFeatures(context) {
  ctx = context;
  const share = parseShareParams();
  if (share.lang && STR[share.lang]) lang = share.lang;
  document.body.insertAdjacentHTML("beforeend", sheetHtml());
  applyLanguage(); applyA11y(); registerServiceWorker();
  $("featClose").onclick = closeSheet;
  $("featSheet").addEventListener("click", (e) => { if (e.target.id === "featSheet") closeSheet(); });
  document.querySelectorAll("[data-feat-tab]").forEach((b) =>
    b.onclick = () => { activeTab = b.dataset.featTab; renderTab(); });
  $("btnMore")?.addEventListener("click", () => openSheet("calibration"));
  $("btnSettings")?.addEventListener("click", () => openSheet("settings"));
  $("btnShare")?.addEventListener("click", async (ev) => {
    const url = shareUrl();
    if (navigator.share) { navigator.share({ title: "HK Pulse Live", url }).catch(() => {}); return; }
    await navigator.clipboard.writeText(url).catch(() => {});
    const old = ev.target.textContent; ev.target.textContent = t("copied");
    setTimeout(() => { ev.target.textContent = old; }, 1600);
  });
  window.addEventListener("keydown", (e) => {
    if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;
    if (e.key === "m") openSheet(activeTab);
    if (e.key === "Escape") closeSheet();
  });
  // Changelog once per version.
  if (localStorage.getItem("hkpulse-changelog-seen") !== APP_VERSION) {
    localStorage.setItem("hkpulse-changelog-seen", APP_VERSION);
    setTimeout(() => openSheet("changelog"), 1200);
  }
  return { openSheet, shareUrl, showScenarioBanner };
}
