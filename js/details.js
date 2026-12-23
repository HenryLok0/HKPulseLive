/* City detail layer: state-derived micro detail for citizens, places,
 * stations, vehicles and districts. Pure functions, no engine state.
 * Every label exists in zh-HK / zh-CN / en. Numbers are transparent
 * model estimates calibrated to Hong Kong rhythms (opening hours,
 * patronage-by-hour profiles, school/work hours), not measurements. */

export function detLang() {
  try {
    const l = localStorage.getItem("hkpulse-lang");
    return ["zh-HK", "zh-CN", "en"].includes(l) ? l : "zh-HK";
  } catch { return "zh-HK"; }
}
const pick = (obj, lang) => obj[lang] || obj["zh-HK"];
const hash01 = (n) => {
  let x = Math.imul((n | 0) ^ 0x9e3779b9, 2654435761);
  x ^= x >>> 15;
  return ((x >>> 0) % 10000) / 10000;
};
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const bell = (h, centre, width) => Math.exp(-((h - centre) ** 2) / (2 * width * width));

/* ---------------- habits / personality (batch 1 #3) ---------------- */
export const HABITS = {
  punctual: { "zh-HK": "準時，寧願早到等", "zh-CN": "准时，宁愿早到等", en: "Punctual, prefers arriving early" },
  late: { "zh-HK": "成日趕尾班車咁款", "zh-CN": "常常赶着出门", en: "Often rushing out the door" },
  yumcha: { "zh-HK": "鍾意飲茶", "zh-CN": "喜欢饮茶", en: "Loves yum cha" },
  run: { "zh-HK": "放工跑步", "zh-CN": "下班跑步", en: "Runs after work" },
  market: { "zh-HK": "鍾意行街市買餸", "zh-CN": "喜欢逛街市买菜", en: "Shops at wet markets" },
  friday: { "zh-HK": "星期五晚出街", "zh-CN": "星期五晚出街", en: "Friday nights out" },
  homebody: { "zh-HK": "放假多數留喺屋企", "zh-CN": "假期多留在家", en: "Mostly stays home on days off" },
  hike: { "zh-HK": "週末行山", "zh-CN": "周末行山", en: "Weekend hiker" },
  cafe: { "zh-HK": "鍾意去咖啡店坐", "zh-CN": "喜欢去咖啡店坐", en: "Cafe regular" },
  mahjong: { "zh-HK": "鍾意打麻雀", "zh-CN": "喜欢打麻将", en: "Mahjong player" },
  earlyBird: { "zh-HK": "晨運客", "zh-CN": "晨运客", en: "Morning exerciser" },
  nightOwl: { "zh-HK": "夜貓子", "zh-CN": "夜猫子", en: "Night owl" },
};
export const habitLabel = (id, lang = detLang()) => pick(HABITS[id] || {}, lang) || id;

// Deterministic per citizen (stable across days and replays): 2 habits
// drawn from an age/role-weighted pool.
export function habitsFor(agent) {
  if (agent.habits?.length) return agent.habits;
  const pool = [];
  const add = (id, w) => { for (let i = 0; i < w; i += 1) pool.push(id); };
  add("punctual", 3); add("late", 2); add("homebody", 3); add("cafe", 2);
  if (agent.age >= 55) { add("yumcha", 4); add("earlyBird", 4); add("market", 3); add("mahjong", 2); }
  else if (agent.age >= 35) { add("yumcha", 2); add("market", 3); add("run", 2); add("mahjong", 2); }
  else if (agent.age >= 18) { add("run", 3); add("friday", 3); add("hike", 2); add("nightOwl", 2); }
  else { add("hike", 1); add("cafe", 1); }
  if (["home", "helper", "retiree"].includes(agent.role)) add("market", 3);
  if (agent.personality === "outgoing") add("friday", 2);
  if (agent.personality === "homebody") add("homebody", 3);
  const out = [];
  let salt = 0;
  while (out.length < 2 && salt < 12) {
    const id = pool[Math.floor(hash01(agent.id * 131 + salt * 17) * pool.length)];
    if (!out.includes(id)) out.push(id);
    salt += 1;
  }
  return out;
}

/* ---------------- inner voice (batch 2 #1) ---------------- */
const VOICE = {
  waitLong: [
    { "zh-HK": "等咗咁耐，架車去咗邊……", "zh-CN": "等了这么久，车去哪了……", en: "Been waiting ages, where is that vehicle..." },
    { "zh-HK": "再唔嚟就遲到啦。", "zh-CN": "再不来就迟到了。", en: "If it does not come soon I will be late." },
  ],
  wait: [
    { "zh-HK": "差唔多到啦，睇定啲。", "zh-CN": "差不多到了，看着点。", en: "Should be here soon, keep an eye out." },
  ],
  crowded: [
    { "zh-HK": "逼到郁唔到，忍多幾個站。", "zh-CN": "挤得动不了，忍多几站。", en: "Packed solid, just a few more stops." },
    { "zh-HK": "唔該借借……唔該借借。", "zh-CN": "借过……借过。", en: "Excuse me... excuse me." },
  ],
  afterWork: [
    { "zh-HK": "終於放工，返屋企沖涼瞓覺。", "zh-CN": "终于下班，回家洗澡睡觉。", en: "Finally off work, home for a shower." },
    { "zh-HK": "今日都幾攰，買個外賣算。", "zh-CN": "今天挺累，买个外卖算了。", en: "Long day, takeaway tonight." },
  ],
  rain: [
    { "zh-HK": "落雨最煩，鞋都濕晒。", "zh-CN": "下雨最烦，鞋都湿了。", en: "Rain is the worst, shoes are soaked." },
    { "zh-HK": "好彩有帶遮。", "zh-CN": "幸好带了伞。", en: "Good thing I brought an umbrella." },
  ],
  meal: [
    { "zh-HK": "呢餐幾好食，下次再嚟。", "zh-CN": "这餐挺好吃，下次再来。", en: "That was good, coming back again." },
    { "zh-HK": "食飽先有力做嘢。", "zh-CN": "吃饱才有力气干活。", en: "Fed and ready to get on with the day." },
  ],
  work: [
    { "zh-HK": "做埋呢樣就差唔多。", "zh-CN": "做完这个就差不多了。", en: "Finish this and that is nearly it." },
  ],
  school: [
    { "zh-HK": "今日堂書都幾悶。", "zh-CN": "今天的课挺闷。", en: "Today's lesson is a bit dull." },
  ],
  home: [
    { "zh-HK": "喺屋企最舒服。", "zh-CN": "在家最舒服。", en: "Home is the comfiest place." },
    { "zh-HK": "碌下手機先。", "zh-CN": "刷一下手机先。", en: "A quick scroll first." },
  ],
  sleep: [
    { "zh-HK": "瞓得好冧。", "zh-CN": "睡得好沉。", en: "Fast asleep." },
  ],
  exercise: [
    { "zh-HK": "出身汗，成個人鬆晒。", "zh-CN": "出身汗，整个人松了。", en: "A good sweat clears the head." },
  ],
  shop: [
    { "zh-HK": "睇下有冇平嘢先。", "zh-CN": "看看有没有便宜货。", en: "See if anything is on sale." },
  ],
  nightlife: [
    { "zh-HK": "今晚唔醉無歸。", "zh-CN": "今晚不醉无归。", en: "Out for the night." },
  ],
  commute: [
    { "zh-HK": "就快到，準備落車。", "zh-CN": "快到了，准备下车。", en: "Nearly there, get ready to alight." },
  ],
  festival: [
    { "zh-HK": "節日氣氛真係唔同啲。", "zh-CN": "节日气氛真的不一样。", en: "Festival days feel different." },
  ],
};
export function innerVoice(agent, world = {}, hour = 12, loadRatio = 0, lang = detLang()) {
  let key = null;
  const raining = (world.rainstorm || 0) >= 1 || (world.rainIntensity || 0) >= 20;
  if (agent.activity === "wait") key = (world.mtrDelay || hour >= 7.3 && hour < 9.6) ? "waitLong" : "wait";
  else if ((agent.activity === "commute") && loadRatio > 0.75) key = "crowded";
  else if (raining && ["commute", "wait", "shop", "outing"].includes(agent.activity)) key = "rain";
  else if (agent.activity === "commute" && hour >= 17 && hour < 20) key = "afterWork";
  else if (VOICE[agent.activity]) key = agent.activity;
  else if (agent.activity === "chores" || agent.activity === "shelter") key = "home";
  else if (agent.activity === "outing" || agent.activity === "leisure") key = "shop";
  else if (agent.activity === "hospital") key = "wait";
  if (!key) key = "home";
  const lines = VOICE[key];
  const idx = Math.floor(hash01(agent.id * 57 + Math.floor(hour)) * lines.length);
  return pick(lines[idx], lang);
}

/* ---------------- clothing + carried items (1#4, 2#2) ---------------- */
export function clothingCue(agent, world = {}, month = 1, lang = detLang()) {
  const raining = (world.rainstorm || 0) >= 1 || (world.rainIntensity || 0) >= 20;
  if (raining && !["sleep", "home", "shelter"].includes(agent.activity)) {
    return { id: "umbrella", color: "#38bdf8", label: pick({ "zh-HK": "擔住遮", "zh-CN": "撑着伞", en: "With an umbrella" }, lang) };
  }
  if (agent.role === "construction" && agent.activity === "work") {
    return { id: "helmet", color: "#facc15", label: pick({ "zh-HK": "戴安全帽", "zh-CN": "戴安全帽", en: "Safety helmet" }, lang) };
  }
  if (["primary", "secondary"].includes(agent.role) && ["school", "commute", "wait"].includes(agent.activity)) {
    return { id: "uniform", color: "#5b8cff", label: pick({ "zh-HK": "著校服", "zh-CN": "穿校服", en: "School uniform" }, lang) };
  }
  if (agent.jobTitle === "nurse" && agent.activity === "work") {
    return { id: "nurse", color: "#f8fafc", label: pick({ "zh-HK": "著護士制服", "zh-CN": "穿护士制服", en: "Nurse uniform" }, lang) };
  }
  if ((world.cold || month === 12 || month <= 2) && !["sleep", "home"].includes(agent.activity)) {
    return { id: "coat", color: "#94a3b8", label: pick({ "zh-HK": "著厚褸", "zh-CN": "穿厚外套", en: "Warm coat" }, lang) };
  }
  if (world.hot && !["sleep", "home"].includes(agent.activity)) {
    return { id: "tee", color: "#fda4af", label: pick({ "zh-HK": "短袖衫", "zh-CN": "短袖衫", en: "Short sleeves" }, lang) };
  }
  return null;
}
export function carriedItem(agent, hour = 12, lang = detLang()) {
  const place = String(agent.place || "");
  const going = String(agent.goingTo || agent.nextPlace || "");
  if (/機場/.test(place + going) || agent.role === "tourist" && agent.activity === "commute") {
    return { id: "suitcase", label: pick({ "zh-HK": "拖住行李箱", "zh-CN": "拖着行李箱", en: "Pulling a suitcase" }, lang) };
  }
  if (["primary", "secondary"].includes(agent.role) && ["school", "commute", "wait"].includes(agent.activity)) {
    return { id: "schoolbag", label: pick({ "zh-HK": "孭書包", "zh-CN": "背书包", en: "School bag" }, lang) };
  }
  if ((agent.activity === "shop" || /街市|超市|商場/.test(place)) && hour >= 8) {
    return { id: "shopping", label: pick({ "zh-HK": "拎住購物袋", "zh-CN": "拎着购物袋", en: "Shopping bags" }, lang) };
  }
  if (agent.activity === "exercise" && agent.hobby === "hike") {
    return { id: "poles", label: pick({ "zh-HK": "拎行山杖", "zh-CN": "拿登山杖", en: "Hiking poles" }, lang) };
  }
  if (agent.activity === "exercise") {
    return { id: "gym", label: pick({ "zh-HK": "孭運動袋", "zh-CN": "背运动袋", en: "Gym bag" }, lang) };
  }
  if (agent.activity === "commute" && hour >= 17.5 && hour < 20.5 && hash01(agent.id * 91) < 0.4) {
    return { id: "takeaway", label: pick({ "zh-HK": "拎住外賣", "zh-CN": "拎着外卖", en: "Carrying takeaway" }, lang) };
  }
  if (["office", "finance", "it", "civil"].includes(agent.role) && ["commute", "wait", "work"].includes(agent.activity)) {
    return { id: "briefcase", label: pick({ "zh-HK": "拎公事包", "zh-CN": "拎公文包", en: "Briefcase" }, lang) };
  }
  return null;
}

/* ---------------- place popularity (1#5) ---------------- */
const BUSY_CURVES = {
  restaurant: { peak: [[7.5, 0.55, 1.1], [12.7, 1, 1.0], [19.2, 0.95, 1.3], [22.5, 0.35, 1.2]], open: [6.5, 23.5] },
  market: { peak: [[7.5, 1, 1.3], [11, 0.7, 1.4], [17.8, 0.85, 1.1]], open: [6, 20] },
  mall: { peak: [[13, 0.7, 2.2], [16, 0.9, 2.4], [19.5, 0.8, 1.8]], open: [10, 22.5], weekendBoost: 1.35 },
  park: { peak: [[7, 0.85, 1.2], [10, 0.5, 1.8], [16.5, 0.8, 1.6], [20, 0.55, 1.4]], open: [5.5, 23] },
  bar: { peak: [[21.5, 0.8, 1.4], [23.8, 1, 1.6]], open: [17, 27] },
  supermarket: { peak: [[11, 0.7, 1.8], [18.5, 1, 1.5], [21, 0.6, 1.2]], open: [8, 23] },
  school: { peak: [[7.8, 1, 0.5], [15.8, 0.9, 0.6]], open: [7, 18] },
  hospital: { peak: [[9.5, 1, 1.6], [14.5, 0.8, 1.6]], open: [0, 24] },
  convenience: { peak: [[8, 0.7, 1.0], [13, 0.6, 1.2], [22, 0.65, 1.6], [1.5, 0.4, 1.6]], open: [0, 24] },
  office: { peak: [[9.5, 0.9, 1.2], [14.5, 1, 1.8]], open: [8, 19] },
  station: { peak: [[8.2, 1, 0.9], [18.2, 1, 1.0], [13, 0.45, 1.4]], open: [5.5, 25] },
};
export function placeKind(typeOrName = "") {
  const s = String(typeOrName);
  if (/茶餐廳|餐廳|酒樓|食肆|restaurant|catering|food/i.test(s)) return "restaurant";
  if (/街市|market/i.test(s) && !/超市/.test(s)) return "market";
  if (/超市|supermarket/i.test(s)) return "supermarket";
  if (/商場|mall|廣場/i.test(s)) return "mall";
  if (/公園|park|遊樂場|海濱/i.test(s)) return "park";
  if (/酒吧|bar/i.test(s)) return "bar";
  if (/學校|小學|中學|幼稚園|school/i.test(s)) return "school";
  if (/醫院|診所|hospital|clinic/i.test(s)) return "hospital";
  if (/便利店|convenience/i.test(s)) return "convenience";
  if (/站|station/i.test(s)) return "station";
  if (/辦公|寫字樓|office/i.test(s)) return "office";
  return "mall";
}
export function placeBusy(typeOrName, hour, rest = false, lang = detLang()) {
  const kind = placeKind(typeOrName);
  const curve = BUSY_CURVES[kind];
  const [open, close] = curve.open;
  const hh = hour < 4 && close > 24 ? hour + 24 : hour;
  const isOpen = hh >= open && hh <= close;
  let level = 0;
  if (isOpen) {
    for (const [centre, amp, width] of curve.peak) {
      level = Math.max(level, amp * bell(hh, centre < 4 ? centre + 24 : centre, width));
    }
    if (rest && curve.weekendBoost) level *= curve.weekendBoost;
    if (rest && (kind === "office" || kind === "school")) level *= 0.12;
    if (!rest && kind === "park" && hour < 9) level *= 1.1;
  }
  level = clamp01(level);
  const label = !isOpen
    ? pick({ "zh-HK": "已休息", "zh-CN": "已休息", en: "Closed" }, lang)
    : level > 0.8 ? pick({ "zh-HK": "好旺，要排隊", "zh-CN": "很旺，要排队", en: "Very busy, queuing" }, lang)
      : level > 0.55 ? pick({ "zh-HK": "幾多人", "zh-CN": "挺多人", en: "Fairly busy" }, lang)
        : level > 0.3 ? pick({ "zh-HK": "人流一般", "zh-CN": "人流一般", en: "Moderate" }, lang)
          : pick({ "zh-HK": "清靜", "zh-CN": "清静", en: "Quiet" }, lang);
  return { kind, level, open: isOpen, label, queue: Math.round(level * level * 18) };
}

/* ---------------- station crowding (1#6) ---------------- */
const BUSY_STATIONS = /金鐘|中環|旺角|尖沙咀|銅鑼灣|九龍塘|沙田|荃灣|觀塘|大圍|紅磡|油麻地|太子|北角|鰂魚涌|調景嶺|將軍澳|東涌|上水|元朗|屯門|天水圍/;
export function stationCrowding(name, hour, rest = false, delayed = false, lang = detLang()) {
  const base = BUSY_STATIONS.test(String(name)) ? 1 : 0.62;
  let level = Math.max(
    bell(hour, 8.2, rest ? 1.3 : 0.85),
    bell(hour, 18.2, rest ? 1.6 : 1.0) * 0.95,
    bell(hour, 13, 1.6) * 0.45,
    bell(hour, 22.5, 1.2) * 0.3,
  ) * base * (rest ? 0.62 : 1);
  if (delayed) level = Math.min(1, level * 1.35 + 0.15);
  if (hour < 5.5 || hour > 24.8) level = Math.min(level, 0.05);
  level = clamp01(level);
  const label = level > 0.8
    ? pick({ "zh-HK": "月台好逼", "zh-CN": "月台很挤", en: "Platform very crowded" }, lang)
    : level > 0.55 ? pick({ "zh-HK": "月台幾多人", "zh-CN": "月台挺多人", en: "Platform busy" }, lang)
      : level > 0.3 ? pick({ "zh-HK": "人流一般", "zh-CN": "人流一般", en: "Moderate" }, lang)
        : pick({ "zh-HK": "月台清靜", "zh-CN": "月台清静", en: "Platform quiet" }, lang);
  return { level, label };
}

/* ---------------- queues (2#6, 2#7) ---------------- */
export function queueLength(kind, hour, headwayMins = 8, waiting = 0) {
  const peak = Math.max(bell(hour, 8.2, 1), bell(hour, 18.2, 1.1));
  if (kind === "busStop") {
    // Longer headway -> more people accumulate between buses.
    return Math.round(clamp01(peak * 0.85 + 0.12) * (4 + headwayMins * 1.6) + Math.min(12, waiting));
  }
  if (kind === "taxiStand") {
    const late = bell(hour < 4 ? hour + 24 : hour, 23.5, 1.6);
    return Math.round(2 + peak * 7 + late * 9);
  }
  if (kind === "loading") {
    const morning = bell(hour, 9.5, 2.2);
    const afternoon = bell(hour, 15, 2);
    return Math.round(1 + Math.max(morning, afternoon) * 6);
  }
  if (kind === "lift") {
    const out = bell(hour, 8, 0.7);
    const home = bell(hour, 18.6, 0.9);
    return Math.round(1 + Math.max(out, home) * 9);
  }
  return 0;
}
export function pedestrianFlow(hour, rest = false, lang = detLang()) {
  // Footbridge/subway direction follows the commute tide.
  const morning = bell(hour, 8.2, 1) * (rest ? 0.35 : 1);
  const evening = bell(hour, 18.2, 1.1) * (rest ? 0.5 : 1);
  const level = clamp01(Math.max(morning, evening, bell(hour, 13, 2) * 0.4));
  const direction = morning > evening
    ? pick({ "zh-HK": "人流向車站／市區", "zh-CN": "人流向车站／市区", en: "Flowing towards stations and town" }, lang)
    : evening > 0.25
      ? pick({ "zh-HK": "人流返屋苑方向", "zh-CN": "人流回屋苑方向", en: "Flowing back towards housing estates" }, lang)
      : pick({ "zh-HK": "人流疏落", "zh-CN": "人流疏落", en: "Light flow" }, lang);
  return { level, direction, liftQueue: queueLength("lift", hour) };
}

/* ---------------- liveliness / noise (2#5) ---------------- */
const LIVELY_DISTRICTS = { "油尖旺": 1, "灣仔": 0.9, "中西區": 0.88, "深水埗": 0.85, "觀塘": 0.8, "九龍城": 0.72, "東區": 0.7, "沙田": 0.66, "荃灣": 0.68, "離島": 0.4, "西貢": 0.45, "北區": 0.5 };
export function liveliness(district, hour, rest = false, lang = detLang()) {
  const base = LIVELY_DISTRICTS[district] ?? 0.6;
  const day = Math.max(bell(hour, 8.5, 1.6) * 0.8, bell(hour, 13, 2.4) * 0.9,
    bell(hour, 18.5, 2.2), bell(hour, 21.5, 1.8) * 0.85);
  const night = hour >= 0 && hour < 5 ? 0.14 : 0;
  const level = clamp01(base * Math.max(day, night) * (rest ? 1.05 : 1));
  const db = Math.round(42 + level * 38);
  const label = level > 0.75
    ? pick({ "zh-HK": "好熱鬧", "zh-CN": "好热闹", en: "Buzzing" }, lang)
    : level > 0.5 ? pick({ "zh-HK": "幾熱鬧", "zh-CN": "挺热闹", en: "Lively" }, lang)
      : level > 0.28 ? pick({ "zh-HK": "一般", "zh-CN": "一般", en: "Moderate" }, lang)
        : pick({ "zh-HK": "寧靜", "zh-CN": "宁静", en: "Quiet" }, lang);
  return { level, db, label };
}

/* ---------------- signage / lighting character (2#8) ---------------- */
export function signageCharacter(district, month, hour, lang = detLang()) {
  const night = hour >= 18.5 || hour < 6;
  if (month === 12 && night && ["油尖旺", "中西區", "灣仔"].includes(district)) {
    return pick({ "zh-HK": "聖誕燈飾亮起", "zh-CN": "圣诞灯饰亮起", en: "Christmas lights on" }, lang);
  }
  if (!night) return pick({ "zh-HK": "日光之下招牌低調", "zh-CN": "日光下招牌低调", en: "Signs muted in daylight" }, lang);
  const map = {
    "油尖旺": { "zh-HK": "霓虹招牌最密", "zh-CN": "霓虹招牌最密", en: "Densest neon signs" },
    "灣仔": { "zh-HK": "酒吧招牌同寫字樓燈", "zh-CN": "酒吧招牌与写字楼灯", en: "Bar signs and office lights" },
    "中西區": { "zh-HK": "金融大廈燈光", "zh-CN": "金融大厦灯光", en: "Finance tower lighting" },
    "深水埗": { "zh-HK": "街市小店燈火", "zh-CN": "街市小店灯火", en: "Market and small-shop lights" },
    "離島": { "zh-HK": "碼頭燈火，夜空清", "zh-CN": "码头灯火，夜空清", en: "Pier lights, clear night sky" },
  };
  return pick(map[district] || { "zh-HK": "屋苑窗燈為主", "zh-CN": "屋苑窗灯为主", en: "Mostly estate window lights" }, lang);
}

/* ---------------- window lights (1#7) ---------------- */
export function windowLitShare(hour, sleepShare = 0.3, homeShare = 0.4) {
  const dark = hour >= 18.2 || hour < 6.8;
  if (!dark) return 0;
  // Awake-at-home households light most windows; sleeping ones a few.
  const awakeHome = Math.max(0, homeShare);
  const share = awakeHome * 0.85 + sleepShare * 0.06 + 0.05;
  return clamp01(share);
}
export function officeLitShare(hour, rest = false) {
  if (rest) return hour >= 10 && hour < 17 ? 0.18 : 0.05;
  if (hour >= 9 && hour < 18) return 0.92;
  if (hour >= 18 && hour < 20) return 0.55;
  if (hour >= 20 && hour < 22) return 0.28;
  if (hour >= 22 || hour < 7) return 0.08;
  return 0.4;
}

/* ---------------- sea / weather detail (2#9) ---------------- */
export function seaWeather(world = {}, month = 1, lang = detLang()) {
  const wind = world.typhoon >= 8 ? 9 : world.typhoon >= 3 ? 6 : world.jam ? 4 : 3;
  const waveM = world.typhoon >= 8 ? 3.2 : world.typhoon >= 3 ? 1.6 : 0.6;
  const fog = !!world.fog || (month >= 2 && month <= 4 && (world.humidity || 0) > 88);
  const rain = clamp01(((world.rainIntensity || 0) / 70) + (world.rainstorm || 0) * 0.3);
  const umbrellaShare = clamp01(rain * 1.15);
  const waveLabel = waveM > 2.5
    ? pick({ "zh-HK": "大浪，渡輪受影響", "zh-CN": "大浪，渡轮受影响", en: "Rough seas, ferries affected" }, lang)
    : waveM > 1.2 ? pick({ "zh-HK": "浪幾大", "zh-CN": "浪挺大", en: "Choppy" }, lang)
      : pick({ "zh-HK": "海面平靜", "zh-CN": "海面平静", en: "Calm seas" }, lang);
  const fogLabel = fog
    ? pick({ "zh-HK": "山頂有霧", "zh-CN": "山顶有雾", en: "Fog on the peaks" }, lang)
    : pick({ "zh-HK": "能見度良好", "zh-CN": "能见度良好", en: "Good visibility" }, lang);
  return { wind, waveM, fog, rain, umbrellaShare, waveLabel, fogLabel };
}

/* ---------------- walking speed (2#4) ---------------- */
export function walkSpeedFactor(agent, hour, world = {}) {
  let f = 1;
  if (agent.age >= 75) f *= 0.82;
  else if (agent.age >= 65) f *= 0.9;
  else if (agent.age <= 11) f *= 1.08; // children scamper, with pauses netted in
  else if (agent.age <= 17) f *= 1.05;
  const rushing = (hour >= 7.3 && hour < 9.6) || (hour >= 17 && hour < 19.6);
  if (rushing && ["commute", "wait"].includes(agent.activity)) f *= 1.14;
  if ((world.rainstorm || 0) >= 1 || (world.rainIntensity || 0) >= 20) f *= 0.92;
  if (world.hot && hour >= 11 && hour < 16) f *= 0.95;
  if ((agent.habits || []).includes("punctual")) f *= 1.03;
  if ((agent.habits || []).includes("late")) f *= 1.07;
  return f;
}

/* ---------------- deep-night rhythm (2#10) ---------------- */
export function nightRhythm(hour, lang = detLang()) {
  const items = [];
  const add = (zh, cn, en) => items.push(pick({ "zh-HK": zh, "zh-CN": cn, en }, lang));
  if (hour >= 0 && hour < 5) {
    add("便利店通宵營業", "便利店通宵营业", "Convenience stores open all night");
    add("通宵巴士疏落行駛", "通宵巴士疏落行驶", "Overnight buses running sparsely");
  }
  if (hour >= 2 && hour < 5) add("批發市場開始入貨", "批发市场开始入货", "Wholesale markets taking deliveries");
  if (hour >= 3.5 && hour < 6) add("派報同送麵包車出動", "派报与送面包车出动", "Newspaper and bakery deliveries");
  if (hour >= 4 && hour < 6) add("清潔同街市檔販開工", "清洁与街市档贩开工", "Cleaners and market vendors starting");
  if (hour >= 22.5 || hour < 1) add("夜更交更、的士交更", "夜更交更、的士交更", "Night-shift and taxi changeovers");
  return items;
}
export const isDeepNight = (hour) => hour >= 0 && hour < 5;

/* ---------------- festivals by real dates (1#10) ---------------- */
// Lunar festival dates (Gregorian) from the Hong Kong Observatory
// calendar. Flower markets run in the days before Lunar New Year.
const FESTIVALS = {
  2025: { cny: "2025-01-29", bun: "2025-05-05", dragon: "2025-05-31", yulan: "2025-09-06", midautumn: "2025-10-06" },
  2026: { cny: "2026-02-17", bun: "2026-05-24", dragon: "2026-06-19", yulan: "2026-08-27", midautumn: "2026-09-25" },
  2027: { cny: "2027-02-06", bun: "2027-05-13", dragon: "2027-06-09", yulan: "2027-08-16", midautumn: "2027-09-15" },
  2028: { cny: "2028-01-26", bun: "2028-05-02", dragon: "2028-05-28", yulan: "2028-09-03", midautumn: "2028-10-03" },
};
const FESTIVAL_INFO = {
  flowerMarket: {
    label: { "zh-HK": "年宵花市", "zh-CN": "年宵花市", en: "Lunar New Year flower market" },
    place: { "zh-HK": "維園年宵花市", "zh-CN": "维园年宵花市", en: "Victoria Park flower market" },
    lat: 22.2823, lng: 114.1886, share: 0.012, hours: [15, 24],
  },
  cny: {
    label: { "zh-HK": "農曆新年派利是拜年", "zh-CN": "农历新年派利是拜年", en: "Lunar New Year visits and lai see" },
    place: { "zh-HK": "拜年探親", "zh-CN": "拜年探亲", en: "New Year family visits" },
    lat: 22.3193, lng: 114.1694, share: 0.02, hours: [9, 21],
  },
  bun: {
    label: { "zh-HK": "長洲太平清醮搶包山", "zh-CN": "长洲太平清醮抢包山", en: "Cheung Chau Bun Festival" },
    place: { "zh-HK": "長洲北帝廟", "zh-CN": "长洲北帝庙", en: "Cheung Chau Pak Tai Temple" },
    lat: 22.2109, lng: 114.0288, share: 0.006, hours: [10, 24],
  },
  dragon: {
    label: { "zh-HK": "端午龍舟競渡", "zh-CN": "端午龙舟竞渡", en: "Dragon Boat Festival races" },
    place: { "zh-HK": "赤柱龍舟賽", "zh-CN": "赤柱龙舟赛", en: "Stanley dragon boat races" },
    lat: 22.2196, lng: 114.2128, share: 0.008, hours: [8, 17],
  },
  yulan: {
    label: { "zh-HK": "盂蘭節燒街衣", "zh-CN": "盂兰节烧街衣", en: "Yu Lan Festival offerings" },
    place: { "zh-HK": "盂蘭勝會", "zh-CN": "盂兰胜会", en: "Yu Lan gatherings" },
    lat: 22.2872, lng: 114.1496, share: 0.005, hours: [18, 24],
  },
  midautumn: {
    label: { "zh-HK": "中秋賞月玩燈籠", "zh-CN": "中秋赏月玩灯笼", en: "Mid-Autumn moon viewing" },
    place: { "zh-HK": "維園賞月", "zh-CN": "维园赏月", en: "Moon viewing at Victoria Park" },
    lat: 22.2823, lng: 114.1886, share: 0.016, hours: [18, 24],
  },
  christmas: {
    label: { "zh-HK": "聖誕燈飾人流", "zh-CN": "圣诞灯饰人流", en: "Christmas lights crowds" },
    place: { "zh-HK": "尖沙咀海旁聖誕燈飾", "zh-CN": "尖沙咀海旁圣诞灯饰", en: "Tsim Sha Tsui Christmas lights" },
    lat: 22.2974, lng: 114.1722, share: 0.014, hours: [17, 24],
  },
};
const dayMs = 86400000;
export function festivalOn(date, lang = detLang()) {
  const y = date.getFullYear();
  const table = FESTIVALS[y] || FESTIVALS[y - 1];
  if (!table) return null;
  const today = Date.UTC(y, date.getMonth(), date.getDate());
  const diff = (key) => Math.round((today - Date.parse(`${table[key]}T00:00:00Z`)) / dayMs);
  let id = null;
  if (diff("cny") >= -4 && diff("cny") < 0) id = "flowerMarket";
  else if (diff("cny") >= 0 && diff("cny") <= 2) id = "cny";
  else if (diff("bun") === 0) id = "bun";
  else if (diff("dragon") === 0) id = "dragon";
  else if (diff("yulan") === 0) id = "yulan";
  else if (diff("midautumn") === 0 || diff("midautumn") === 1) id = "midautumn";
  else if (date.getMonth() === 11 && date.getDate() >= 20 && date.getDate() <= 26) id = "christmas";
  if (!id) return null;
  const info = FESTIVAL_INFO[id];
  return {
    id, lat: info.lat, lng: info.lng, share: info.share, hours: info.hours,
    label: pick(info.label, lang), place: pick(info.place, lang),
  };
}

/* ---------------- announcements (1#9) ---------------- */
export function announcements(world = {}, events = [], hour = 12, lang = detLang()) {
  const out = [];
  const live = (world.liveWarnings || []).length > 0;
  if (world.typhoon >= 8) {
    out.push({ kind: "weather", simulated: !live, text: pick({ "zh-HK": "八號風球生效，市民留喺室內，交通大幅減少", "zh-CN": "八号风球生效，市民留在室内，交通大幅减少", en: "Typhoon signal 8 in force, stay indoors" }, lang) });
  } else if (world.rainstorm >= 2) {
    out.push({ kind: "weather", simulated: !live, text: pick({ "zh-HK": "暴雨警告，行程可能延誤，市民改搭有蓋交通", "zh-CN": "暴雨警告，行程可能延误", en: "Rainstorm warning, journeys may be delayed" }, lang) });
  }
  if ((world.suspendedLines || []).length) {
    out.push({ kind: "rail", simulated: true, text: pick({ "zh-HK": "港鐵有綫路暫停，乘客改搭巴士", "zh-CN": "港铁有线路暂停，乘客改搭巴士", en: "An MTR line is suspended, use buses instead" }, lang) });
  } else if (world.mtrDelay || (world.delayedLines || []).length) {
    out.push({ kind: "rail", simulated: !live, text: pick({ "zh-HK": "港鐵班次延誤，月台較擠迫，市民提早出門", "zh-CN": "港铁班次延误，月台较挤迫", en: "MTR delays, platforms crowded" }, lang) });
  }
  if ((world.closedTunnels || []).length) {
    out.push({ kind: "road", simulated: true, text: pick({ "zh-HK": "過海隧道封閉，車輛改行其他隧道", "zh-CN": "过海隧道封闭，车辆改行其他隧道", en: "A cross-harbour tunnel is closed" }, lang) });
  } else if (world.jam) {
    out.push({ kind: "road", simulated: true, text: pick({ "zh-HK": "主要幹道擠塞，巴士行程延長", "zh-CN": "主要干道挤塞，巴士行程延长", en: "Major roads congested, buses slower" }, lang) });
  }
  for (const ev of events || []) {
    if (hour >= ev.end && hour <= ev.end + 1) {
      out.push({
        kind: "event", simulated: true,
        text: `${ev.venue?.name || ""}${pick({ "zh-HK": "活動散場，周邊車站人流增加", "zh-CN": "活动散场，周边车站人流增加", en: " event ending, nearby stations busy" }, lang)}`,
      });
    }
  }
  return out;
}

/* ---------------- companions (2#3) ---------------- */
export function companionKind(agent, hour, rest) {
  if (!agent.companionId) return null;
  if (["leisure", "shop", "outing", "exercise", "nightlife", "meals"].includes(agent.activity)) return "together";
  return "apart";
}
export function soloShare(activity, rest) {
  const table = {
    commute: 0.92, wait: 0.9, work: 0.85, school: 0.7, shop: rest ? 0.45 : 0.62,
    leisure: rest ? 0.38 : 0.55, outing: rest ? 0.35 : 0.5, exercise: 0.68,
    nightlife: 0.3, meals: rest ? 0.42 : 0.6,
  };
  return table[activity] ?? 0.8;
}
