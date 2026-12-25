/* Static geography, schedules, and lookup tables for the HK Pulse simulation. */

export const HK_POPULATION = 7530000;
export const AGENT_COUNT_DESKTOP = 10000;
export const AGENT_COUNT_MOBILE = 4200;

// 17 top-level activity categories. Detail lives in each citizen's
// sub-activity (e.g. 屋企休息 -> 睇電視 / 碌手機 / 沖涼), not in more
// distribution categories. Old lunch/eat merged into meals, panic into shop,
// border/airport/event into outing. Northbound day trips （北上消費） and
// multi-day outbound travel （外遊） are their own categories (owner
// decision 2026-12-24): a measurable slice of Hong Kong is across the
// border or abroad on any given day, and hiding them inside home/leisure
// overstated how many people are actually in the city.
export const ACTIVITIES = {
  sleep: { label: "瞓覺", color: "#6b7c93", heat: 0.15 },
  home: { label: "屋企休息", color: "#8aa0b8", heat: 0.35 },
  meals: { label: "煮飯／食飯", color: "#ff7a59", heat: 0.85 },
  chores: { label: "家務／照顧家人", color: "#a3b18a", heat: 0.5 },
  work: { label: "返工", color: "#3dd6c6", heat: 0.7 },
  school: { label: "返學", color: "#5b8cff", heat: 0.75 },
  commute: { label: "通勤", color: "#ffb020", heat: 1.0 },
  wait: { label: "等車", color: "#ffd166", heat: 0.9 },
  shop: { label: "購物／辦事", color: "#f472b6", heat: 0.8 },
  exercise: { label: "運動／戶外", color: "#34d399", heat: 0.65 },
  leisure: { label: "休閒／娛樂", color: "#c084fc", heat: 0.7 },
  nightlife: { label: "夜生活", color: "#e879f9", heat: 0.9 },
  hospital: { label: "醫療", color: "#f87171", heat: 0.55 },
  outing: { label: "活動／出行", color: "#38bdf8", heat: 0.95 },
  // Weather-affected: distribution label only; citizen card/sub-activity
  // carries the specific reason (typhoon at home, rain in a mall, heat).
  shelter: { label: "天氣影響", labelCn: "天气影响", labelEn: "Weather-affected", color: "#94a3b8", heat: 0.5 },
  northbound: { label: "北上消費", labelCn: "北上消费", labelEn: "Northbound day trip", color: "#f59e0b", heat: 0.85 },
  outbound: { label: "外遊", labelCn: "外游", labelEn: "Travelling abroad", color: "#a78bfa", heat: 0.2 },
};

// Role weights roughly follow Hong Kong Census 2021 labour-force and age structure:
// high retiree share (ageing population), large service/retail workforce, small
// finance and IT shares, and about 4% foreign domestic helpers.
// Role weights = % of population, calibrated to C&SD GHS 2025 industry
// mix + population groups and Census 2021 (see data/jobs-manifest.json):
// employed ~49.7%, retired ~22.3%, students ~13.5%, household duties
// ~7.5%, FDH helpers ~5.1% of population (10.3% of employed). Tourist
// is a visitor overlay, not a resident share.
export const ROLES = [
  { id: "primary", label: "小學生", weight: 4.5, schedule: "student", ageMin: 6, ageMax: 11, female: 0.49, work: "primary" },
  { id: "secondary", label: "中學生", weight: 4.5, schedule: "student", ageMin: 12, ageMax: 17, female: 0.49, work: "secondary" },
  { id: "university", label: "大學生", weight: 4.5, schedule: "student", ageMin: 18, ageMax: 24, female: 0.53, work: "university" },
  { id: "office", label: "文職", weight: 10.6, schedule: "office", ageMin: 20, ageMax: 62, female: 0.56, kids: true, work: "office" },
  { id: "finance", label: "金融從業", weight: 3.6, schedule: "office", ageMin: 22, ageMax: 60, female: 0.47, kids: true, work: "finance" },
  { id: "civil", label: "公務員", weight: 1.8, schedule: "office", ageMin: 21, ageMax: 60, female: 0.48, kids: true, work: "civil" },
  { id: "it", label: "資訊科技", weight: 0.9, schedule: "office", ageMin: 22, ageMax: 55, female: 0.32, kids: true, work: "it" },
  { id: "teacher", label: "教師", weight: 3.2, schedule: "office", ageMin: 23, ageMax: 60, female: 0.74, kids: true, work: "school" },
  { id: "medical", label: "醫護", weight: 2.3, schedule: "retail", ageMin: 22, ageMax: 62, female: 0.73, kids: true, work: "hospital" },
  { id: "retail", label: "零售店員", weight: 3.2, schedule: "retail", ageMin: 18, ageMax: 62, female: 0.62, kids: true, work: "retail" },
  { id: "catering", label: "飲食業", weight: 2.9, schedule: "retail", ageMin: 18, ageMax: 62, female: 0.46, kids: true, work: "catering" },
  { id: "construction", label: "建造業", weight: 4.6, schedule: "office", ageMin: 20, ageMax: 64, female: 0.11, kids: true, work: "construction" },
  { id: "driver", label: "運輸物流", weight: 3.9, schedule: "driver", ageMin: 21, ageMax: 64, female: 0.08, kids: true, work: "transport" },
  { id: "gig", label: "外賣速遞", weight: 0.2, schedule: "driver", ageMin: 18, ageMax: 55, female: 0.22, kids: true, work: "gig" },
  { id: "cleaning", label: "清潔", weight: 1.1, schedule: "office", ageMin: 28, ageMax: 66, female: 0.64, kids: true, work: "cleaning" },
  { id: "security", label: "保安", weight: 0.9, schedule: "night", ageMin: 24, ageMax: 65, female: 0.18, kids: true, work: "security" },
  { id: "night", label: "夜更", weight: 1.0, schedule: "night", ageMin: 20, ageMax: 60, female: 0.38, kids: true, work: "night" },
  { id: "helper", label: "家務助理", weight: 5.1, schedule: "home", ageMin: 24, ageMax: 58, female: 0.97, kids: false, work: "home" },
  { id: "home", label: "家庭照顧者", weight: 7.5, schedule: "home", ageMin: 28, ageMax: 64, female: 0.78, kids: true, work: "home" },
  { id: "retiree", label: "退休人士", weight: 22.3, schedule: "retiree", ageMin: 65, ageMax: 88, female: 0.54, work: "home" },
  { id: "tourist", label: "旅客", weight: 3.4, schedule: "tourist", ageMin: 16, ageMax: 72, female: 0.52, work: "hotel" },
];

// Specific job titles inside the 14 employed roles (98 titles).
// Parent role weights above are unchanged: title weights are shares
// WITHIN the parent role and sum to 100 per role, so the calibrated
// population/role mix does not move. Each title maps to one of the
// 9 official occupation groups and one of the 21 industries in
// data/jobs-manifest.json (C&SD GHS 2025), a workplace place-type key
// (WORKPLACE_TYPES below; real registry places only), an engine
// schedule (office / retail=shift / driver=early-mobile / night) and
// a descriptive pattern. Within-role title shares, sex ratios and
// age ranges are labelled estimates from Hong Kong labour structure
// (no official title-level table is published); group/industry
// benchmarks in the calibration panel come from the manifest.
export const OCCUPATION_GROUPS = [
  { id: "managers", label: "經理", labelCn: "经理", labelEn: "Managers", sharePct: 11.61 },
  { id: "professionals", label: "專業人員", labelCn: "专业人员", labelEn: "Professionals", sharePct: 12.6 },
  { id: "associate", label: "輔助專業人員", labelCn: "辅助专业人员", labelEn: "Associate professionals", sharePct: 16.47 },
  { id: "clerical", label: "文書支援人員", labelCn: "文书支援人员", labelEn: "Clerical support workers", sharePct: 12.08 },
  { id: "services", label: "服務及銷售人員", labelCn: "服务及销售人员", labelEn: "Services and sales workers", sharePct: 18.99 },
  { id: "craft", label: "工藝及有關人員", labelCn: "工艺及有关人员", labelEn: "Craft and related trades workers", sharePct: 5.96 },
  { id: "operators", label: "機台及機器操作員", labelCn: "机台及机器操作员", labelEn: "Plant and machine operators and assemblers", sharePct: 4.0 },
  { id: "elementary", label: "非技術工人", labelCn: "非技术工人", labelEn: "Elementary occupations", sharePct: 18.08 },
  { id: "other", label: "其他職業", labelCn: "其他职业", labelEn: "Other occupations", sharePct: 0.21 },
];
export const INDUSTRIES = [
  { id: "manufacturing", label: "製造業", labelCn: "制造业", labelEn: "Manufacturing" },
  { id: "construction", label: "建造業", labelCn: "建造业", labelEn: "Construction" },
  { id: "import_export", label: "進出口貿易及批發", labelCn: "进出口贸易及批发", labelEn: "Import/export trade and wholesale" },
  { id: "retail", label: "零售業", labelCn: "零售业", labelEn: "Retail" },
  { id: "accommodation", label: "住宿服務", labelCn: "住宿服务", labelEn: "Accommodation services" },
  { id: "food_beverage", label: "餐飲服務", labelCn: "餐饮服务", labelEn: "Food and beverage service activities" },
  { id: "transport_storage", label: "運輸及倉庫", labelCn: "运输及仓库", labelEn: "Transportation and storage" },
  { id: "postal_courier", label: "郵政及速遞", labelCn: "邮政及速递", labelEn: "Postal and courier activities" },
  { id: "info_comm", label: "資訊及通訊", labelCn: "资讯及通讯", labelEn: "Information and communications" },
  { id: "financing", label: "金融業", labelCn: "金融业", labelEn: "Financing" },
  { id: "insurance", label: "保險業", labelCn: "保险业", labelEn: "Insurance" },
  { id: "real_estate", label: "地產業", labelCn: "地产业", labelEn: "Real estate" },
  { id: "professional_business", label: "專業及商用服務", labelCn: "专业及商用服务", labelEn: "Professional and business services" },
  { id: "cleaning", label: "清潔及同類服務", labelCn: "清洁及同类服务", labelEn: "Cleaning and similar activities" },
  { id: "public_admin", label: "公共行政", labelCn: "公共行政", labelEn: "Public administration" },
  { id: "education", label: "教育", labelCn: "教育", labelEn: "Education" },
  { id: "health", label: "人類保健活動", labelCn: "人类保健活动", labelEn: "Human health activities" },
  { id: "social_work", label: "社會工作活動", labelCn: "社会工作活动", labelEn: "Social work activities" },
  { id: "arts_entertainment", label: "藝術、娛樂及康樂", labelCn: "艺术、娱乐及康乐", labelEn: "Arts, entertainment and recreation" },
  { id: "other_services", label: "其他服務活動", labelCn: "其他服务活动", labelEn: "Other service activities" },
  { id: "other_industries", label: "其他行業", labelCn: "其他行业", labelEn: "Other industries" },
];
export const JOB_TITLES = [
  // office
  { id: "clerk", role: "office", label: "文員", labelCn: "文员", labelEn: "Clerk", weight: 18, occ: "clerical", industry: "professional_business", work: "office", schedule: "office", pattern: "office", female: 0.62, ageMin: 20, ageMax: 60 },
  { id: "admin_officer", role: "office", label: "行政主任", labelCn: "行政主任", labelEn: "Administrative officer", weight: 8, occ: "associate", industry: "professional_business", work: "office", schedule: "office", pattern: "office", female: 0.58, ageMin: 24, ageMax: 60 },
  { id: "accounts_clerk", role: "office", label: "會計文員", labelCn: "会计文员", labelEn: "Accounts clerk", weight: 8, occ: "clerical", industry: "professional_business", work: "office", schedule: "office", pattern: "office", female: 0.68, ageMin: 20, ageMax: 58 },
  { id: "accountant", role: "office", label: "會計師", labelCn: "会计师", labelEn: "Accountant", weight: 6, occ: "professionals", industry: "professional_business", work: "office", schedule: "office", pattern: "office", female: 0.52, ageMin: 25, ageMax: 62 },
  { id: "lawyer", role: "office", label: "律師", labelCn: "律师", labelEn: "Lawyer", weight: 3, occ: "professionals", industry: "professional_business", work: "office", schedule: "office", pattern: "office", female: 0.48, ageMin: 25, ageMax: 65 },
  { id: "hr_officer", role: "office", label: "人力資源主任", labelCn: "人力资源主任", labelEn: "Human resources officer", weight: 5, occ: "associate", industry: "professional_business", work: "office", schedule: "office", pattern: "office", female: 0.68, ageMin: 24, ageMax: 58 },
  { id: "marketing_officer", role: "office", label: "市場推廣主任", labelCn: "市场推广主任", labelEn: "Marketing officer", weight: 7, occ: "associate", industry: "professional_business", work: "office", schedule: "office", pattern: "office", female: 0.58, ageMin: 22, ageMax: 55 },
  { id: "designer", role: "office", label: "設計師", labelCn: "设计师", labelEn: "Designer", weight: 6, occ: "associate", industry: "arts_entertainment", work: "office", schedule: "office", pattern: "office", female: 0.52, ageMin: 21, ageMax: 55 },
  { id: "journalist", role: "office", label: "記者", labelCn: "记者", labelEn: "Journalist", weight: 3, occ: "associate", industry: "info_comm", work: "office", schedule: "office", pattern: "shift", female: 0.5, ageMin: 22, ageMax: 58 },
  { id: "secretary", role: "office", label: "秘書", labelCn: "秘书", labelEn: "Secretary", weight: 8, occ: "clerical", industry: "professional_business", work: "office", schedule: "office", pattern: "office", female: 0.85, ageMin: 21, ageMax: 58 },
  { id: "customer_service", role: "office", label: "客戶服務主任", labelCn: "客户服务主任", labelEn: "Customer service officer", weight: 10, occ: "services", industry: "professional_business", work: "office", schedule: "office", pattern: "shift", female: 0.62, ageMin: 20, ageMax: 55 },
  // finance
  { id: "bank_clerk", role: "finance", label: "銀行職員", labelCn: "银行职员", labelEn: "Bank clerk", weight: 26, occ: "clerical", industry: "financing", work: "office", schedule: "office", pattern: "office", female: 0.62, ageMin: 20, ageMax: 58 },
  { id: "financial_adviser", role: "finance", label: "理財顧問", labelCn: "理财顾问", labelEn: "Financial adviser", weight: 16, occ: "associate", industry: "financing", work: "office", schedule: "office", pattern: "office", female: 0.45, ageMin: 23, ageMax: 60 },
  { id: "insurance_agent", role: "finance", label: "保險經紀", labelCn: "保险经纪", labelEn: "Insurance agent", weight: 20, occ: "services", industry: "insurance", work: "office", schedule: "office", pattern: "shift", female: 0.55, ageMin: 21, ageMax: 62 },
  { id: "stockbroker", role: "finance", label: "證券經紀", labelCn: "证券经纪", labelEn: "Stockbroker", weight: 8, occ: "associate", industry: "financing", work: "office", schedule: "office", pattern: "office", female: 0.35, ageMin: 23, ageMax: 60 },
  { id: "estate_agent", role: "finance", label: "地產代理", labelCn: "地产代理", labelEn: "Estate agent", weight: 17, occ: "services", industry: "real_estate", work: "retail", schedule: "retail", pattern: "weekend", female: 0.42, ageMin: 20, ageMax: 62 },
  { id: "fund_manager", role: "finance", label: "基金經理", labelCn: "基金经理", labelEn: "Fund manager", weight: 3, occ: "managers", industry: "financing", work: "office", schedule: "office", pattern: "office", female: 0.35, ageMin: 28, ageMax: 60 },
  // civil
  { id: "gov_clerk", role: "civil", label: "政府文員", labelCn: "政府文员", labelEn: "Government clerk", weight: 34, occ: "clerical", industry: "public_admin", work: "civil", schedule: "office", pattern: "office", female: 0.58, ageMin: 20, ageMax: 60 },
  { id: "police_officer", role: "civil", label: "警員", labelCn: "警员", labelEn: "Police officer", weight: 18, occ: "services", industry: "public_admin", work: "police", schedule: "retail", pattern: "shift", female: 0.25, ageMin: 19, ageMax: 55 },
  { id: "firefighter", role: "civil", label: "消防員", labelCn: "消防员", labelEn: "Firefighter", weight: 8, occ: "services", industry: "public_admin", work: "fire", schedule: "retail", pattern: "shift", female: 0.08, ageMin: 19, ageMax: 55 },
  { id: "immigration_officer", role: "civil", label: "入境事務主任", labelCn: "入境事务主任", labelEn: "Immigration officer", weight: 6, occ: "associate", industry: "public_admin", work: "civil", schedule: "retail", pattern: "shift", female: 0.45, ageMin: 21, ageMax: 58 },
  { id: "customs_officer", role: "civil", label: "海關關員", labelCn: "海关关员", labelEn: "Customs officer", weight: 6, occ: "associate", industry: "public_admin", work: "civil", schedule: "retail", pattern: "shift", female: 0.35, ageMin: 20, ageMax: 58 },
  { id: "postman", role: "civil", label: "郵差", labelCn: "邮差", labelEn: "Postman", weight: 6, occ: "elementary", industry: "postal_courier", work: "civil", schedule: "driver", pattern: "early", female: 0.25, ageMin: 20, ageMax: 60 },
  { id: "librarian", role: "civil", label: "圖書館員", labelCn: "图书馆员", labelEn: "Librarian", weight: 4, occ: "associate", industry: "arts_entertainment", work: "library", schedule: "retail", pattern: "weekend", female: 0.7, ageMin: 22, ageMax: 60 },
  { id: "housing_officer", role: "civil", label: "房屋署職員", labelCn: "房屋署职员", labelEn: "Housing officer", weight: 12, occ: "associate", industry: "public_admin", work: "civil", schedule: "office", pattern: "office", female: 0.52, ageMin: 22, ageMax: 60 },
  // it
  { id: "programmer", role: "it", label: "程式員", labelCn: "程序员", labelEn: "Programmer", weight: 34, occ: "associate", industry: "info_comm", work: "it", schedule: "office", pattern: "office", female: 0.28, ageMin: 21, ageMax: 52 },
  { id: "systems_analyst", role: "it", label: "系統分析員", labelCn: "系统分析员", labelEn: "Systems analyst", weight: 14, occ: "associate", industry: "info_comm", work: "it", schedule: "office", pattern: "office", female: 0.32, ageMin: 24, ageMax: 55 },
  { id: "network_engineer", role: "it", label: "網絡工程師", labelCn: "网络工程师", labelEn: "Network engineer", weight: 12, occ: "associate", industry: "info_comm", work: "it", schedule: "retail", pattern: "shift", female: 0.18, ageMin: 22, ageMax: 55 },
  { id: "data_analyst", role: "it", label: "數據分析師", labelCn: "数据分析师", labelEn: "Data analyst", weight: 14, occ: "associate", industry: "info_comm", work: "it", schedule: "office", pattern: "office", female: 0.42, ageMin: 22, ageMax: 52 },
  { id: "it_support", role: "it", label: "資訊科技支援員", labelCn: "资讯科技支援员", labelEn: "IT support technician", weight: 16, occ: "associate", industry: "info_comm", work: "it", schedule: "office", pattern: "office", female: 0.25, ageMin: 20, ageMax: 55 },
  { id: "product_manager", role: "it", label: "產品經理", labelCn: "产品经理", labelEn: "Product manager", weight: 10, occ: "managers", industry: "info_comm", work: "it", schedule: "office", pattern: "office", female: 0.42, ageMin: 26, ageMax: 55 },
  // teacher
  { id: "kindergarten_teacher", role: "teacher", label: "幼稚園老師", labelCn: "幼儿园老师", labelEn: "Kindergarten teacher", weight: 18, occ: "professionals", industry: "education", work: "kindergarten", schedule: "office", pattern: "office", female: 0.95, ageMin: 21, ageMax: 58 },
  { id: "primary_teacher", role: "teacher", label: "小學老師", labelCn: "小学老师", labelEn: "Primary school teacher", weight: 30, occ: "professionals", industry: "education", work: "primary", schedule: "office", pattern: "office", female: 0.8, ageMin: 22, ageMax: 60 },
  { id: "secondary_teacher", role: "teacher", label: "中學老師", labelCn: "中学老师", labelEn: "Secondary school teacher", weight: 34, occ: "professionals", industry: "education", work: "secondary", schedule: "office", pattern: "office", female: 0.62, ageMin: 22, ageMax: 60 },
  { id: "lecturer", role: "teacher", label: "大學講師", labelCn: "大学讲师", labelEn: "University lecturer", weight: 6, occ: "professionals", industry: "education", work: "university", schedule: "office", pattern: "office", female: 0.45, ageMin: 28, ageMax: 65 },
  { id: "tutor", role: "teacher", label: "補習老師", labelCn: "补习老师", labelEn: "Tutor", weight: 8, occ: "associate", industry: "education", work: "school", schedule: "retail", pattern: "weekend", female: 0.55, ageMin: 20, ageMax: 60 },
  { id: "special_teacher", role: "teacher", label: "特殊教育老師", labelCn: "特殊教育老师", labelEn: "Special education teacher", weight: 4, occ: "professionals", industry: "education", work: "special_school", schedule: "office", pattern: "office", female: 0.78, ageMin: 22, ageMax: 60 },
  // medical
  { id: "nurse", role: "medical", label: "護士", labelCn: "护士", labelEn: "Nurse", weight: 47, occ: "professionals", industry: "health", work: "hospital", schedule: "retail", pattern: "shift", female: 0.85, ageMin: 21, ageMax: 60 },
  { id: "doctor", role: "medical", label: "醫生", labelCn: "医生", labelEn: "Doctor", weight: 12, occ: "professionals", industry: "health", work: "hospital", schedule: "retail", pattern: "shift", female: 0.45, ageMin: 26, ageMax: 65 },
  { id: "pharmacist", role: "medical", label: "藥劑師", labelCn: "药剂师", labelEn: "Pharmacist", weight: 6, occ: "professionals", industry: "health", work: "pharmacy", schedule: "retail", pattern: "shift", female: 0.62, ageMin: 23, ageMax: 62 },
  { id: "physiotherapist", role: "medical", label: "物理治療師", labelCn: "物理治疗师", labelEn: "Physiotherapist", weight: 10, occ: "professionals", industry: "health", work: "clinic", schedule: "office", pattern: "office", female: 0.55, ageMin: 23, ageMax: 60 },
  { id: "ambulance_officer", role: "medical", label: "救護員", labelCn: "救护员", labelEn: "Ambulance officer", weight: 8, occ: "services", industry: "health", work: "fire", schedule: "retail", pattern: "shift", female: 0.22, ageMin: 20, ageMax: 55 },
  { id: "dentist", role: "medical", label: "牙醫", labelCn: "牙医", labelEn: "Dentist", weight: 4, occ: "professionals", industry: "health", work: "clinic", schedule: "office", pattern: "office", female: 0.45, ageMin: 25, ageMax: 65 },
  { id: "chinese_medicine_practitioner", role: "medical", label: "中醫師", labelCn: "中医师", labelEn: "Chinese medicine practitioner", weight: 5, occ: "professionals", industry: "health", work: "clinic", schedule: "retail", pattern: "weekend", female: 0.5, ageMin: 25, ageMax: 68 },
  { id: "healthcare_assistant", role: "medical", label: "健康服務助理", labelCn: "健康服务助理", labelEn: "Healthcare assistant", weight: 8, occ: "elementary", industry: "health", work: "elderly", schedule: "retail", pattern: "shift", female: 0.78, ageMin: 20, ageMax: 62 },
  // retail
  { id: "shop_assistant", role: "retail", label: "店員", labelCn: "店员", labelEn: "Shop assistant", weight: 20, occ: "services", industry: "retail", work: "retail", schedule: "retail", pattern: "weekend", female: 0.62, ageMin: 18, ageMax: 60 },
  { id: "disney_cast_member", role: "retail", label: "迪士尼樂園演藝人員", labelCn: "迪士尼乐园演艺人员", labelEn: "Hong Kong Disneyland cast member", weight: 2, occ: "services", industry: "arts_entertainment", work: "disney", schedule: "retail", pattern: "weekend", female: 0.55, ageMin: 18, ageMax: 55 },
  { id: "ocean_park_staff", role: "retail", label: "海洋公園職員", labelCn: "海洋公园职员", labelEn: "Ocean Park staff", weight: 2, occ: "services", industry: "arts_entertainment", work: "oceanpark", schedule: "retail", pattern: "weekend", female: 0.5, ageMin: 18, ageMax: 58 },
  { id: "cashier", role: "retail", label: "收銀員", labelCn: "收银员", labelEn: "Cashier", weight: 10, occ: "services", industry: "retail", work: "retail", schedule: "retail", pattern: "weekend", female: 0.72, ageMin: 18, ageMax: 62 },
  { id: "convenience_store_clerk", role: "retail", label: "便利店店員", labelCn: "便利店店员", labelEn: "Convenience store clerk", weight: 12, occ: "services", industry: "retail", work: "retail", schedule: "retail", pattern: "shift", female: 0.5, ageMin: 18, ageMax: 58 },
  { id: "pharmacy_assistant", role: "retail", label: "藥房職員", labelCn: "药房职员", labelEn: "Pharmacy assistant", weight: 6, occ: "services", industry: "retail", work: "pharmacy", schedule: "retail", pattern: "weekend", female: 0.6, ageMin: 19, ageMax: 60 },
  { id: "market_vendor", role: "retail", label: "街市檔販", labelCn: "街市摊贩", labelEn: "Market vendor", weight: 10, occ: "services", industry: "retail", work: "market", schedule: "driver", pattern: "early", female: 0.48, ageMin: 25, ageMax: 68 },
  { id: "supermarket_staff", role: "retail", label: "超市職員", labelCn: "超市职员", labelEn: "Supermarket staff", weight: 12, occ: "services", industry: "retail", work: "supermarket", schedule: "retail", pattern: "weekend", female: 0.62, ageMin: 18, ageMax: 62 },
  // catering
  { id: "waiter", role: "catering", label: "侍應", labelCn: "侍应", labelEn: "Waiter", weight: 24, occ: "services", industry: "food_beverage", work: "catering", schedule: "retail", pattern: "shift", female: 0.55, ageMin: 18, ageMax: 60 },
  { id: "chef", role: "catering", label: "廚師", labelCn: "厨师", labelEn: "Chef", weight: 20, occ: "craft", industry: "food_beverage", work: "catering", schedule: "retail", pattern: "shift", female: 0.18, ageMin: 19, ageMax: 62 },
  { id: "cha_chaan_teng_staff", role: "catering", label: "茶餐廳伙計", labelCn: "茶餐厅伙计", labelEn: "Cha chaan teng staff", weight: 16, occ: "services", industry: "food_beverage", work: "catering", schedule: "driver", pattern: "early", female: 0.45, ageMin: 18, ageMax: 65 },
  { id: "barista", role: "catering", label: "咖啡師", labelCn: "咖啡师", labelEn: "Barista", weight: 8, occ: "services", industry: "food_beverage", work: "cafe", schedule: "retail", pattern: "weekend", female: 0.55, ageMin: 18, ageMax: 50 },
  { id: "baker", role: "catering", label: "麵包師傅", labelCn: "面包师傅", labelEn: "Baker", weight: 8, occ: "craft", industry: "food_beverage", work: "catering", schedule: "driver", pattern: "early", female: 0.3, ageMin: 19, ageMax: 60 },
  { id: "bartender", role: "catering", label: "酒吧侍應", labelCn: "酒吧侍应", labelEn: "Bartender", weight: 6, occ: "services", industry: "food_beverage", work: "bar", schedule: "night", pattern: "night", female: 0.35, ageMin: 20, ageMax: 55 },
  { id: "housekeeper", role: "catering", label: "酒店房務員", labelCn: "酒店房务员", labelEn: "Hotel housekeeper", weight: 8, occ: "elementary", industry: "accommodation", work: "hotel", schedule: "retail", pattern: "shift", female: 0.72, ageMin: 20, ageMax: 62 },
  // construction
  { id: "construction_worker", role: "construction", label: "地盤工人", labelCn: "地盘工人", labelEn: "Construction worker", weight: 30, occ: "elementary", industry: "construction", work: "construction", schedule: "office", pattern: "early", female: 0.06, ageMin: 20, ageMax: 64 },
  { id: "electrician", role: "construction", label: "電工", labelCn: "电工", labelEn: "Electrician", weight: 12, occ: "craft", industry: "construction", work: "construction", schedule: "office", pattern: "office", female: 0.04, ageMin: 20, ageMax: 62 },
  { id: "plumber", role: "construction", label: "水喉匠", labelCn: "水喉匠", labelEn: "Plumber", weight: 8, occ: "craft", industry: "construction", work: "construction", schedule: "office", pattern: "office", female: 0.03, ageMin: 20, ageMax: 62 },
  { id: "bar_bender", role: "construction", label: "紮鐵工人", labelCn: "扎铁工人", labelEn: "Bar bender", weight: 8, occ: "craft", industry: "construction", work: "construction", schedule: "office", pattern: "early", female: 0.02, ageMin: 20, ageMax: 62 },
  { id: "scaffolder", role: "construction", label: "棚架工人", labelCn: "棚架工人", labelEn: "Scaffolder", weight: 6, occ: "craft", industry: "construction", work: "construction", schedule: "office", pattern: "early", female: 0.02, ageMin: 20, ageMax: 60 },
  { id: "renovation_worker", role: "construction", label: "裝修師傅", labelCn: "装修师傅", labelEn: "Renovation worker", weight: 12, occ: "craft", industry: "construction", work: "construction", schedule: "office", pattern: "office", female: 0.05, ageMin: 21, ageMax: 64 },
  { id: "engineer", role: "construction", label: "工程師", labelCn: "工程师", labelEn: "Engineer", weight: 8, occ: "professionals", industry: "construction", work: "office", schedule: "office", pattern: "office", female: 0.22, ageMin: 23, ageMax: 62 },
  { id: "site_foreman", role: "construction", label: "地盤管工", labelCn: "地盘管工", labelEn: "Site foreman", weight: 8, occ: "associate", industry: "construction", work: "construction", schedule: "office", pattern: "early", female: 0.05, ageMin: 28, ageMax: 64 },
  // driver
  { id: "truck_driver", role: "driver", label: "貨車司機", labelCn: "货车司机", labelEn: "Truck driver", weight: 26, occ: "operators", industry: "transport_storage", work: "transport", schedule: "driver", pattern: "early", female: 0.04, ageMin: 23, ageMax: 64 },
  { id: "bus_driver", role: "driver", label: "巴士司機", labelCn: "巴士司机", labelEn: "Bus driver", weight: 14, occ: "operators", industry: "transport_storage", work: "depot", schedule: "driver", pattern: "shift", female: 0.08, ageMin: 23, ageMax: 62 },
  { id: "taxi_driver", role: "driver", label: "的士司機", labelCn: "的士司机", labelEn: "Taxi driver", weight: 18, occ: "operators", industry: "transport_storage", work: "transport", schedule: "driver", pattern: "shift", female: 0.06, ageMin: 24, ageMax: 68 },
  { id: "minibus_driver", role: "driver", label: "小巴司機", labelCn: "小巴司机", labelEn: "Minibus driver", weight: 10, occ: "operators", industry: "transport_storage", work: "depot", schedule: "driver", pattern: "shift", female: 0.05, ageMin: 24, ageMax: 65 },
  { id: "train_driver", role: "driver", label: "港鐵車長", labelCn: "港铁车长", labelEn: "Train driver", weight: 5, occ: "operators", industry: "transport_storage", work: "depot", schedule: "retail", pattern: "shift", female: 0.15, ageMin: 21, ageMax: 60 },
  { id: "courier", role: "driver", label: "速遞員", labelCn: "速递员", labelEn: "Courier", weight: 10, occ: "elementary", industry: "postal_courier", work: "transport", schedule: "driver", pattern: "office", female: 0.15, ageMin: 20, ageMax: 60 },
  { id: "warehouse_worker", role: "driver", label: "倉務員", labelCn: "仓务员", labelEn: "Warehouse worker", weight: 9, occ: "elementary", industry: "transport_storage", work: "warehouse", schedule: "retail", pattern: "shift", female: 0.25, ageMin: 19, ageMax: 62 },
  { id: "seafarer", role: "driver", label: "船員", labelCn: "船员", labelEn: "Seafarer", weight: 3, occ: "operators", industry: "transport_storage", work: "pier", schedule: "retail", pattern: "shift", female: 0.08, ageMin: 20, ageMax: 60 },
  { id: "cabin_crew", role: "driver", label: "機艙服務員", labelCn: "机舱服务员", labelEn: "Cabin crew", weight: 5, occ: "services", industry: "transport_storage", work: "airport", schedule: "retail", pattern: "shift", female: 0.7, ageMin: 20, ageMax: 50 },
  // gig
  { id: "food_delivery_rider", role: "gig", label: "外賣員", labelCn: "外卖员", labelEn: "Food delivery rider", weight: 62, occ: "elementary", industry: "postal_courier", work: "gig", schedule: "driver", pattern: "shift", female: 0.2, ageMin: 18, ageMax: 55 },
  { id: "parcel_delivery_courier", role: "gig", label: "速遞派件員", labelCn: "速递派件员", labelEn: "Parcel delivery courier", weight: 28, occ: "elementary", industry: "postal_courier", work: "gig", schedule: "driver", pattern: "office", female: 0.2, ageMin: 18, ageMax: 58 },
  { id: "ride_hailing_driver", role: "gig", label: "網約車司機", labelCn: "网约车司机", labelEn: "Ride-hailing driver", weight: 10, occ: "operators", industry: "transport_storage", work: "transport", schedule: "driver", pattern: "shift", female: 0.1, ageMin: 23, ageMax: 62 },
  // cleaning
  { id: "cleaner", role: "cleaning", label: "清潔工", labelCn: "清洁工", labelEn: "Cleaner", weight: 58, occ: "elementary", industry: "cleaning", work: "cleaning", schedule: "office", pattern: "office", female: 0.65, ageMin: 28, ageMax: 66 },
  { id: "street_cleaner", role: "cleaning", label: "街道清潔工", labelCn: "街道清洁工", labelEn: "Street cleaner", weight: 18, occ: "elementary", industry: "cleaning", work: "cleaning", schedule: "driver", pattern: "early", female: 0.55, ageMin: 30, ageMax: 66 },
  { id: "dishwasher", role: "cleaning", label: "洗碗工", labelCn: "洗碗工", labelEn: "Dishwasher", weight: 12, occ: "elementary", industry: "food_beverage", work: "catering", schedule: "retail", pattern: "shift", female: 0.68, ageMin: 25, ageMax: 66 },
  { id: "refuse_collector", role: "cleaning", label: "垃圾車工人", labelCn: "垃圾车工人", labelEn: "Refuse collector", weight: 12, occ: "elementary", industry: "cleaning", work: "cleaning", schedule: "driver", pattern: "early", female: 0.12, ageMin: 25, ageMax: 62 },
  // security
  { id: "security_guard", role: "security", label: "保安員", labelCn: "保安员", labelEn: "Security guard", weight: 74, occ: "services", industry: "other_services", work: "security", schedule: "night", pattern: "shift", female: 0.22, ageMin: 24, ageMax: 65 },
  { id: "building_caretaker", role: "security", label: "大廈管理員", labelCn: "大厦管理员", labelEn: "Building caretaker", weight: 26, occ: "services", industry: "real_estate", work: "security", schedule: "office", pattern: "shift", female: 0.3, ageMin: 35, ageMax: 68 },
  // night
  { id: "night_nurse", role: "night", label: "夜更護士", labelCn: "夜更护士", labelEn: "Night-shift nurse", weight: 18, occ: "professionals", industry: "health", work: "hospital", schedule: "night", pattern: "night", female: 0.85, ageMin: 21, ageMax: 58 },
  { id: "night_warehouse_worker", role: "night", label: "夜更倉務員", labelCn: "夜更仓务员", labelEn: "Night warehouse worker", weight: 26, occ: "elementary", industry: "transport_storage", work: "warehouse", schedule: "night", pattern: "night", female: 0.2, ageMin: 20, ageMax: 60 },
  { id: "night_convenience_clerk", role: "night", label: "通宵便利店店員", labelCn: "通宵便利店店员", labelEn: "Overnight convenience store clerk", weight: 14, occ: "services", industry: "retail", work: "retail", schedule: "night", pattern: "night", female: 0.4, ageMin: 18, ageMax: 55 },
  { id: "night_driver", role: "night", label: "夜更司機", labelCn: "夜更司机", labelEn: "Night-shift driver", weight: 16, occ: "operators", industry: "transport_storage", work: "transport", schedule: "night", pattern: "night", female: 0.05, ageMin: 23, ageMax: 62 },
  { id: "night_cleaner", role: "night", label: "夜更清潔工", labelCn: "夜更清洁工", labelEn: "Night cleaner", weight: 26, occ: "elementary", industry: "cleaning", work: "cleaning", schedule: "night", pattern: "night", female: 0.6, ageMin: 28, ageMax: 64 },
  // retail
  { id: "hairdresser", role: "retail", label: "理髮師", labelCn: "理发师", labelEn: "Hairdresser", weight: 6, occ: "services", industry: "other_services", work: "salon", schedule: "retail", pattern: "weekend", female: 0.45, ageMin: 19, ageMax: 60 },
  { id: "beautician", role: "retail", label: "美容師", labelCn: "美容师", labelEn: "Beautician", weight: 4, occ: "services", industry: "other_services", work: "salon", schedule: "retail", pattern: "weekend", female: 0.92, ageMin: 19, ageMax: 55 },
  { id: "fitness_coach", role: "retail", label: "健身教練", labelCn: "健身教练", labelEn: "Fitness coach", weight: 4, occ: "services", industry: "arts_entertainment", work: "gym", schedule: "retail", pattern: "weekend", female: 0.38, ageMin: 20, ageMax: 50 },
  // civil
  { id: "social_worker", role: "civil", label: "社工", labelCn: "社工", labelEn: "Social worker", weight: 6, occ: "professionals", industry: "social_work", work: "social", schedule: "office", pattern: "office", female: 0.72, ageMin: 22, ageMax: 60 },
  // office
  { id: "office_manager", role: "office", label: "經理", labelCn: "经理", labelEn: "Manager", weight: 18, occ: "managers", industry: "professional_business", work: "office", schedule: "office", pattern: "office", female: 0.42, ageMin: 28, ageMax: 62 },
  // retail
  { id: "retail_manager", role: "retail", label: "店舖經理", labelCn: "店铺经理", labelEn: "Shop manager", weight: 12, occ: "managers", industry: "retail", work: "mall", schedule: "retail", pattern: "weekend", female: 0.52, ageMin: 26, ageMax: 60 },
  // catering
  { id: "restaurant_manager", role: "catering", label: "餐廳經理", labelCn: "餐厅经理", labelEn: "Restaurant manager", weight: 10, occ: "managers", industry: "food_beverage", work: "catering", schedule: "retail", pattern: "shift", female: 0.4, ageMin: 26, ageMax: 60 },
  // finance
  { id: "bank_manager", role: "finance", label: "銀行經理", labelCn: "银行经理", labelEn: "Bank manager", weight: 10, occ: "managers", industry: "financing", work: "office", schedule: "office", pattern: "office", female: 0.45, ageMin: 30, ageMax: 60 },
  // construction
  { id: "project_manager", role: "construction", label: "項目經理", labelCn: "项目经理", labelEn: "Project manager", weight: 8, occ: "managers", industry: "construction", work: "office", schedule: "office", pattern: "office", female: 0.18, ageMin: 28, ageMax: 62 },
];
export const JOB_TITLES_BY_ROLE = {};
for (const job of JOB_TITLES) (JOB_TITLES_BY_ROLE[job.role] ||= []).push(job);
export function jobTitleById(id) { return JOB_TITLES.find((j) => j.id === id) || null; }
export function jobTitleLabel(job, lang = "zh-HK") {
  if (!job) return "";
  return lang === "en" ? job.labelEn : lang === "zh-CN" ? job.labelCn : job.label;
}

// Monthly income (modelled estimates, owner decision 2026-12-24).
// Benchmarks: C&SD Annual Earnings and Hours Survey, May-Jun 2025 --
// overall median monthly wage HK$21,200 (GHS median employment
// earnings HK$22,300 in Q2 2025); managers/professionals/associate
// professionals combined HK$32,700 in AEHS, split in GHS 2025 as
// managers ~HK$48,000, professionals ~HK$46,000, associate
// ~HK$27,000, clerical ~HK$19,500, services/sales ~HK$17,000,
// craft ~HK$21,000; elementary HK$14,900 in AEHS; industry medians e.g. retail HK$15,000, food
// and beverage HK$15,800, construction HK$26,300, land transport
// HK$22,200, financing/insurance HK$34,000, education/public admin
// (excl. Government) HK$34,100. That survey excludes government
// employees and live-in domestic helpers, so civil-service and helper
// figures are separate estimates (helper floor: Minimum Allowable
// Wage HK$5,100/month for contracts from 30 Sep 2025, Labour Dept).
// No official title-level wage table exists: per-title medians below
// are derived estimates anchored to the group/industry medians above,
// and each citizen varies around the title median (age curve from the
// same survey: 15-24 HK$15,200, 25-34 HK$22,900, 35-44 HK$25,000,
// 45-54 HK$21,500, 55+ HK$17,000). Students get allowance, retirees
// pension/allowance, carers no personal income, tourists none -- all
// labelled estimates, never presented as real earnings.
export const INCOME_BENCHMARKS = {
  overall: 22300,
  byGroup: { managers: 48000, professionals: 46000, associate: 27000,
    clerical: 19500, services: 17000, craft: 21000, operators: 24000,
    elementary: 15500, other: 22300 },
  source: "C&SD AEHS May-Jun 2025 + GHS 2025 median employment earnings by occupation",
};
export const JOB_INCOME_MEDIANS = { clerk: 17500, admin_officer: 24000, accounts_clerk: 18500, accountant: 38000, lawyer: 65000, hr_officer: 26000, marketing_officer: 27000, designer: 24000, journalist: 22000, secretary: 19000, customer_service: 19000, office_manager: 48000, bank_clerk: 23000, financial_adviser: 32000, insurance_agent: 26000, stockbroker: 38000, estate_agent: 24000, fund_manager: 75000, bank_manager: 55000, gov_clerk: 21000, police_officer: 30000, firefighter: 30000, immigration_officer: 34000, customs_officer: 28000, postman: 19000, librarian: 26000, housing_officer: 28000, social_worker: 32000, programmer: 30000, systems_analyst: 38000, network_engineer: 34000, data_analyst: 34000, it_support: 22000, product_manager: 55000, kindergarten_teacher: 24000, primary_teacher: 34000, secondary_teacher: 38000, lecturer: 55000, tutor: 20000, special_teacher: 36000, nurse: 38000, doctor: 90000, pharmacist: 45000, physiotherapist: 36000, ambulance_officer: 28000, dentist: 80000, chinese_medicine_practitioner: 32000, healthcare_assistant: 17000, shop_assistant: 16000, cashier: 14500, convenience_store_clerk: 15000, pharmacy_assistant: 17000, market_vendor: 22000, supermarket_staff: 15500, hairdresser: 20000, beautician: 19000, fitness_coach: 22000, retail_manager: 30000, waiter: 16000, chef: 22000, cha_chaan_teng_staff: 15500, barista: 16000, baker: 19000, bartender: 19000, housekeeper: 15000, restaurant_manager: 32000, construction_worker: 23000, electrician: 30000, plumber: 30000, bar_bender: 34000, scaffolder: 32000, renovation_worker: 30000, engineer: 45000, site_foreman: 38000, project_manager: 60000, truck_driver: 24000, bus_driver: 24000, taxi_driver: 22000, minibus_driver: 20000, train_driver: 32000, courier: 17500, warehouse_worker: 17000, seafarer: 28000, cabin_crew: 24000, food_delivery_rider: 18000, parcel_delivery_courier: 17500, ride_hailing_driver: 23000, cleaner: 14500, street_cleaner: 15000, dishwasher: 15000, refuse_collector: 19000, security_guard: 16500, building_caretaker: 16500, night_nurse: 42000, night_warehouse_worker: 19000, night_convenience_clerk: 16500, night_driver: 26000, night_cleaner: 15500, disney_cast_member: 17500, ocean_park_staff: 17000 };
export const ROLE_INCOME = {
  primary: { median: 800, kind: "allowance" },
  secondary: { median: 1500, kind: "allowance" },
  university: { median: 3500, kind: "allowance" },
  helper: { median: 5600, kind: "wage", floor: 5100 },
  retiree: { median: 4500, kind: "pension" },
  home: { median: 0, kind: "none" },
  tourist: { median: 0, kind: "none" },
};
export const INCOME_BANDS = [
  { id: "lt15", min: 0, max: 15000, label: "月入 HK$15,000 以下", labelCn: "月入 HK$15,000 以下", labelEn: "Under HK$15,000/mo" },
  { id: "15to25", min: 15000, max: 25000, label: "月入 HK$15,000–25,000", labelCn: "月入 HK$15,000–25,000", labelEn: "HK$15,000–25,000/mo" },
  { id: "25to40", min: 25000, max: 40000, label: "月入 HK$25,000–40,000", labelCn: "月入 HK$25,000–40,000", labelEn: "HK$25,000–40,000/mo" },
  { id: "40to60", min: 40000, max: 60000, label: "月入 HK$40,000–60,000", labelCn: "月入 HK$40,000–60,000", labelEn: "HK$40,000–60,000/mo" },
  { id: "60plus", min: 60000, max: Infinity, label: "月入 HK$60,000 以上", labelCn: "月入 HK$60,000 以上", labelEn: "HK$60,000+/mo" },
];
export function incomeBandOf(monthly) {
  if (!monthly) return null;
  return INCOME_BANDS.find((b) => monthly >= b.min && monthly < b.max)?.id || null;
}
// Deterministic per-citizen variation (hash of id, so the engine RNG
// stream and every other calibrated draw stay untouched).
export function incomeForCitizen({ id = 0, role = "", jobTitle = null, age = 35 } = {}) {
  const spec = jobTitle && JOB_INCOME_MEDIANS[jobTitle]
    ? { median: JOB_INCOME_MEDIANS[jobTitle], kind: "wage" }
    : ROLE_INCOME[role];
  if (!spec || !spec.median) return { monthly: 0, kind: "none", median: 0, band: null };
  let h = (id * 2654435761) >>> 0;
  const next = () => { h = (h * 1664525 + 1013904223) >>> 0; return h / 4294967296; };
  const z = (next() + next() + next() + next() - 2) / 1.15; // ~normal
  const ageFactor = spec.kind !== "wage" ? 1
    : age < 25 ? 0.82 : age < 35 ? 0.97 : age < 45 ? 1.08 : age < 55 ? 1.02 : 0.88;
  const sigma = spec.kind === "wage" ? 0.34 : 0.3;
  let monthly = spec.median * ageFactor * Math.exp(sigma * z);
  monthly = Math.min(spec.median * 2.8, Math.max(spec.median * 0.45, monthly));
  if (spec.floor) monthly = Math.max(spec.floor, monthly);
  monthly = Math.round(monthly / 100) * 100;
  return { monthly, kind: spec.kind, median: spec.median, band: incomeBandOf(monthly) };
}
export function formatHKD(amount, lang = "zh-HK") {
  const n = Math.round(amount || 0).toLocaleString(lang === "en" ? "en-HK" : lang);
  return `HK$${n}`;
}

// Activity-by-hour calibration targets (% of population, rows = hour
// 0..23, columns in ACTIVITY_ORDER). Derived transparently from Hong
// Kong evidence — there is no official HK time-use table at this
// granularity, so these are labelled estimates, not measurements:
//  - Sleep: HK sleep surveys (working people commonly in bed
//    23:00-00:00, average adult sleep ~6.5-7h, mean bedtime around
//    00:55 / wake 07:57 in global sleep-survey data; adolescents
//    ~23:24 on school nights, later at weekends; children and
//    elderly earlier). Sleep therefore peaks 03:00-05:00, NOT 23:00.
//  - Work/school: Census 2021 + GHS labour structure, school hours,
//    shift-work shares (retail/catering/medical/night).
//  - Commute/wait: MTR/bus patronage-by-hour peak profiles
//    (07:30-09:30 and 17:30-19:30 peaks, late-evening taper to
//    last-train levels).
//  - Meals/shop/leisure/nightlife: retail & catering trading hours,
//    dinner 19:00-21:00 concentration, small Fri/Sat nightlife.
//  - Northbound （北上消費） / outbound （外遊） (modelled estimates,
//    owner decision 2026-12-24): Immigration Department figures via
//    press reporting put Hong Kong resident northbound trips at
//    ~95M in 2024 (~260k/day, ~3.5% of population as trips, incl.
//    cross-border workers/students) with ordinary Saturdays at
//    360k-400k departures (~5%); the leisure day-trip share present
//    across the border at midday is modelled lower (~0.7% weekday,
//    ~3.6% weekend, higher on public holidays). Resident air
//    departures were ~11.7M in 2025; with multi-day trips that is
//    roughly 2% of residents abroad on a typical day, higher over
//    Christmas/New Year, Easter and summer. Existing curves are
//    scaled down by the absent share so rows still sum to ~100.
// tests/validate-activity.mjs asserts simulated shares stay within
// tolerance bands of these curves at checkpoint hours.
export const ACTIVITY_ORDER = [
  "sleep", "home", "meals", "chores", "work", "school", "commute",
  "wait", "shop", "exercise", "leisure", "nightlife", "hospital",
  "outing", "shelter", "northbound", "outbound",
];
export const ACTIVITY_TARGETS = {
  weekday: [
    [50.9, 32.3, 1.8, 0.8, 2.2, 0.0, 1.6, 0.3, 0.5, 0.1, 5.1, 1.5, 0.2, 0.8, 0.0, 0.1, 2.0],
    [72.5, 11.8, 1.2, 0.4, 2.3, 0.0, 1.6, 0.3, 0.4, 0.0, 4.1, 1.9, 0.2, 1.5, 0.0, 0.0, 2.0],
    [83.3, 6.4, 0.7, 0.3, 2.1, 0.0, 0.9, 0.2, 0.2, 0.0, 2.3, 1.0, 0.2, 0.6, 0.0, 0.0, 2.0],
    [90.6, 2.0, 0.4, 0.2, 2.0, 0.0, 0.6, 0.1, 0.1, 0.0, 0.7, 0.4, 0.2, 0.8, 0.0, 0.0, 2.0],
    [90.2, 2.9, 0.5, 0.2, 2.1, 0.0, 0.8, 0.1, 0.1, 0.2, 0.6, 0.2, 0.2, 0.0, 0.0, 0.0, 2.0],
    [86.1, 4.4, 0.9, 0.3, 2.5, 0.0, 1.7, 0.3, 0.4, 0.7, 0.5, 0.1, 0.2, 0.0, 0.0, 0.0, 2.0],
    [82.3, 5.4, 1.6, 0.5, 2.5, 0.0, 2.2, 0.4, 0.6, 1.2, 1.0, 0.0, 0.2, 0.2, 0.0, 0.1, 2.0],
    [38.9, 20.5, 6.2, 2.1, 5.1, 2.1, 11.2, 2.1, 1.7, 3.5, 2.4, 0.1, 0.3, 1.7, 0.0, 0.2, 2.0],
    [11.7, 31.2, 6.3, 1.8, 8.8, 8.8, 14.6, 2.0, 2.7, 3.1, 3.3, 0.0, 0.5, 2.7, 0.0, 0.5, 2.0],
    [7.3, 15.5, 5.2, 4.1, 30.9, 13.4, 4.1, 0.7, 6.1, 1.8, 4.7, 0.1, 1.1, 2.4, 0.0, 0.7, 2.0],
    [4.0, 14.3, 3.6, 4.6, 34.7, 13.8, 2.0, 0.4, 7.7, 1.8, 5.6, 0.1, 1.5, 3.1, 0.0, 0.7, 2.0],
    [3.1, 13.5, 5.2, 4.2, 35.4, 14.0, 2.3, 0.4, 7.3, 1.7, 5.7, 0.1, 1.3, 3.1, 0.0, 0.7, 2.0],
    [3.1, 11.8, 17.1, 3.2, 27.8, 12.8, 3.2, 0.6, 6.4, 1.7, 5.4, 0.1, 0.9, 3.2, 0.0, 0.7, 2.0],
    [4.2, 11.7, 19.1, 3.2, 25.4, 13.2, 3.2, 0.5, 5.8, 1.6, 5.3, 0.1, 0.9, 3.2, 0.0, 0.7, 2.0],
    [5.3, 12.7, 4.3, 4.3, 35.0, 12.7, 2.5, 0.4, 6.9, 2.1, 6.4, 0.1, 1.3, 3.2, 0.0, 0.7, 2.0],
    [4.9, 12.8, 3.7, 4.3, 35.3, 9.6, 4.3, 0.8, 6.9, 2.8, 6.9, 0.1, 1.3, 3.6, 0.0, 0.7, 2.0],
    [3.8, 14.3, 4.4, 5.0, 31.8, 3.3, 9.8, 1.8, 6.6, 3.7, 7.7, 0.1, 1.1, 4.0, 0.0, 0.7, 2.0],
    [2.9, 18.5, 5.8, 4.5, 28.3, 1.0, 9.3, 1.8, 4.4, 3.5, 8.5, 0.1, 0.9, 8.1, 0.0, 0.6, 2.0],
    [2.0, 29.3, 10.7, 3.7, 18.0, 0.6, 9.3, 1.6, 4.4, 2.9, 8.8, 0.1, 0.6, 5.7, 0.0, 0.5, 2.0],
    [2.4, 24.0, 20.4, 4.2, 8.4, 0.6, 7.2, 1.2, 8.4, 4.1, 10.8, 0.5, 0.6, 4.8, 0.0, 0.3, 2.0],
    [2.6, 30.0, 15.0, 4.4, 6.3, 0.6, 5.0, 0.9, 10.0, 3.7, 12.5, 0.9, 0.5, 5.5, 0.0, 0.2, 2.0],
    [4.7, 36.7, 9.2, 4.6, 5.3, 0.4, 3.9, 0.7, 9.2, 2.8, 13.1, 1.3, 0.5, 5.5, 0.0, 0.1, 2.0],
    [12.4, 43.1, 5.1, 3.8, 4.3, 0.3, 3.3, 0.5, 5.7, 1.6, 10.8, 2.1, 0.4, 4.6, 0.0, 0.1, 2.0],
    [27.4, 39.2, 3.4, 2.7, 2.4, 0.0, 1.8, 0.3, 1.6, 0.4, 12.7, 2.4, 0.3, 3.4, 0.0, 0.1, 2.0],
  ],
  weekend: [
    [40.1, 41.1, 2.0, 1.4, 2.0, 0.0, 1.4, 0.3, 0.5, 0.1, 5.7, 2.7, 0.2, 0.5, 0.0, 0.1, 2.0],
    [72.0, 11.4, 1.6, 0.5, 2.1, 0.0, 2.1, 0.4, 0.6, 0.0, 2.6, 3.5, 0.2, 1.1, 0.0, 0.1, 2.0],
    [81.5, 7.2, 0.8, 0.3, 2.0, 0.0, 1.2, 0.2, 0.3, 0.0, 1.9, 2.1, 0.2, 0.5, 0.0, 0.0, 2.0],
    [86.7, 5.0, 0.5, 0.2, 1.8, 0.0, 0.8, 0.1, 0.2, 0.0, 1.2, 1.0, 0.2, 0.4, 0.0, 0.0, 2.0],
    [88.4, 4.0, 0.5, 0.2, 1.9, 0.0, 0.8, 0.1, 0.1, 0.1, 1.0, 0.5, 0.2, 0.3, 0.0, 0.0, 2.0],
    [83.4, 6.0, 1.0, 0.4, 2.2, 0.0, 1.4, 0.3, 0.4, 0.7, 1.4, 0.2, 0.2, 0.6, 0.0, 0.0, 2.0],
    [86.2, 3.9, 1.4, 0.5, 2.2, 0.0, 1.2, 0.3, 0.5, 0.8, 0.8, 0.0, 0.2, 0.1, 0.0, 0.1, 2.0],
    [51.9, 18.6, 5.2, 1.9, 3.5, 0.1, 4.1, 0.7, 1.7, 4.1, 3.7, 0.1, 0.3, 1.7, 0.0, 0.6, 2.0],
    [36.7, 27.0, 7.2, 2.5, 4.3, 0.1, 3.3, 0.7, 3.3, 4.1, 6.0, 0.0, 0.5, 0.9, 0.0, 1.4, 2.0],
    [15.8, 25.0, 9.1, 4.1, 7.9, 0.4, 5.6, 1.1, 7.9, 4.1, 10.2, 0.1, 0.8, 3.4, 0.0, 2.4, 2.0],
    [4.7, 30.3, 7.0, 3.2, 5.7, 0.3, 3.2, 0.7, 12.3, 4.2, 15.2, 0.1, 1.0, 6.8, 0.0, 3.2, 2.0],
    [6.1, 21.4, 8.3, 4.7, 10.7, 0.5, 5.7, 1.0, 13.0, 3.8, 13.6, 0.1, 1.0, 4.5, 0.0, 3.5, 2.0],
    [4.4, 18.4, 18.4, 4.1, 10.4, 0.5, 5.1, 0.9, 11.0, 3.2, 12.6, 0.1, 0.9, 4.3, 0.0, 3.6, 2.0],
    [3.3, 25.5, 18.9, 3.4, 5.7, 0.3, 3.0, 0.7, 8.0, 3.4, 15.6, 0.1, 0.9, 5.7, 0.0, 3.6, 2.0],
    [7.4, 20.8, 6.1, 4.9, 11.0, 0.5, 5.4, 0.9, 12.3, 4.2, 14.7, 0.1, 1.2, 4.9, 0.0, 3.6, 2.0],
    [6.6, 20.6, 5.5, 4.8, 11.5, 0.5, 5.6, 0.9, 12.1, 4.8, 15.1, 0.1, 1.2, 5.1, 0.0, 3.6, 2.0],
    [5.5, 21.6, 6.0, 5.0, 11.4, 0.4, 6.0, 1.0, 11.4, 5.5, 14.4, 0.1, 1.0, 5.0, 0.0, 3.5, 2.0],
    [4.6, 22.5, 7.1, 5.0, 10.1, 0.3, 6.4, 1.2, 10.7, 5.7, 14.9, 0.1, 0.9, 5.0, 0.0, 3.3, 2.0],
    [1.9, 30.4, 10.4, 3.4, 5.7, 0.2, 2.5, 0.6, 8.1, 6.2, 18.1, 0.3, 0.7, 6.6, 0.0, 3.0, 2.0],
    [3.4, 22.5, 19.1, 3.9, 6.2, 0.2, 5.6, 1.0, 9.0, 4.5, 13.5, 0.7, 0.7, 5.2, 0.0, 2.6, 2.0],
    [3.1, 29.2, 14.3, 4.1, 5.4, 0.2, 5.0, 0.9, 10.2, 4.0, 12.9, 1.4, 0.6, 4.8, 0.0, 2.0, 2.0],
    [5.0, 32.4, 8.7, 4.3, 4.9, 0.1, 4.3, 0.8, 9.4, 3.2, 14.9, 2.5, 0.5, 5.7, 0.0, 1.4, 2.0],
    [13.0, 38.1, 5.3, 3.6, 4.1, 0.1, 3.6, 0.6, 6.5, 1.7, 11.9, 3.6, 0.4, 4.8, 0.0, 0.8, 2.0],
    [22.4, 44.9, 3.7, 3.3, 2.3, 0.0, 1.6, 0.3, 1.2, 0.4, 10.2, 3.5, 0.3, 3.4, 0.0, 0.4, 2.0],
  ],
};

// Operator display names for the Cantonese UI. Internal operator
// codes (TRAM, KMB, GMB...) stay in data/code; only labels localise.
export const OPERATOR_LABELS = {
  TRAM: "電車", PTRAM: "山頂纜車", KMB: "九巴", CTB: "城巴",
  "KMB+CTB": "九巴／城巴", "LWB+CTB": "龍運／城巴", LWB: "龍運巴士",
  NLB: "嶼巴", GMB: "專線小巴", FERRY: "渡輪", MTR: "港鐵",
  LRTFeeder: "港鐵巴士", XB: "跨境巴士", DB: "愉景灣巴士", PI: "珀麗灣巴士",
};
export const OPERATOR_LABELS_BY_LANG = {
  "zh-HK": OPERATOR_LABELS,
  "zh-CN": {
    TRAM: "电车", PTRAM: "山顶缆车", KMB: "九巴", CTB: "城巴",
    "KMB+CTB": "九巴／城巴", "LWB+CTB": "龙运／城巴", LWB: "龙运巴士",
    NLB: "屿巴", GMB: "专线小巴", FERRY: "渡轮", MTR: "港铁",
    LRTFeeder: "港铁巴士", XB: "跨境巴士", DB: "愉景湾巴士", PI: "珀丽湾巴士",
  },
  en: {
    TRAM: "Tram", PTRAM: "Peak Tram", KMB: "KMB", CTB: "Citybus",
    "KMB+CTB": "KMB/Citybus", "LWB+CTB": "Long Win/Citybus", LWB: "Long Win Bus",
    NLB: "New Lantao Bus", GMB: "Green minibus", FERRY: "Ferry", MTR: "MTR",
    LRTFeeder: "MTR Bus", XB: "Cross-boundary bus", DB: "Discovery Bay bus", PI: "Park Island bus",
  },
};
export function operatorLabel(code, lang = "zh-HK") {
  return (OPERATOR_LABELS_BY_LANG[lang] || OPERATOR_LABELS)[code] || code || "";
}

// MTR/LRT service headways (minutes) by line: [peak, off-peak].
// The MTR open-data CSVs carry no timetable, so these are labelled
// estimates from published service frequencies (urban lines ~2-2.5
// min at peak, Airport Express ~10 min). Fleet size per direction =
// (one-way run + terminus layover) / headway, so e.g. the Tsuen Wan
// Line runs ~15-17 trains per direction at peak (~30+ total), not a
// capped sample. Evening/late periods scale off-peak headways.
export const RAIL_HEADWAYS = {
  TWL: [2.1, 3.6], ISL: [2.2, 3.8], KTL: [2.4, 4.0], EAL: [3.0, 5.0],
  TML: [3.2, 5.5], TCL: [3.5, 6.0], TKL: [2.8, 5.0], SIL: [3.5, 6.0],
  AEL: [10, 12], DRL: [6, 10],
};
export const LRT_HEADWAY = [9, 13];

// Published fleet/patronage benchmarks for the calibration panel
// (labelled approximations from operator/TD published figures).
export const FLEET_BENCHMARKS = {
  bus: { label: "巴士", fleet: 6100, peakInService: 5000, note: "專營巴士車隊約 6,100 架，繁忙時間約 5,000 架行駛中" },
  minibus: { label: "小巴", fleet: 4300, peakInService: 3600, note: "公共小巴約 4,300 架（綠色約 3,300、紅色約 1,000）" },
  mtr: { label: "港鐵", fleet: 360, peakInService: 300, note: "港鐵列車約 360 列，繁忙時間約 300 列行駛中" },
  lrt: { label: "輕鐵", fleet: 140, peakInService: 110, note: "輕鐵車輛約 140 架（部分重聯行駛）" },
  tram: { label: "電車", fleet: 165, peakInService: 120, note: "電車約 165 架，繁忙時間約 120 架行駛中" },
  ferry: { label: "渡輪", fleet: 110, peakInService: 80, note: "持牌渡輪約 110 艘（連街渡）" },
  taxi: { label: "的士", fleet: 18163, peakInService: 13000, note: "的士牌照 18,163 個，繁忙時間約 13,000 架行駛中" },
};

// Hong Kong surnames with population-frequency weights (per ~1,000
// residents). The Census and Statistics Department does not publish an
// official surname-frequency table, so the order and weights are a
// labelled estimate following the commonly cited Hong Kong surname
// ranking （陳李張黃何林梁吳劉鄭王…), calibrated so the top surname is
// roughly 7-8% of the population and the long tail stays rare. Drawing
// uniformly from a short list would make rare surnames as common as
// 陳 and break coincidental same-surname rates for couples.
export const SURNAMES = [
  ["陳", 78], ["李", 69], ["張", 62], ["黃", 57], ["何", 51],
  ["林", 46], ["梁", 43], ["吳", 40], ["劉", 38], ["鄭", 36],
  ["王", 34], ["蔡", 32], ["楊", 30], ["周", 28], ["徐", 26],
  ["葉", 24], ["蘇", 23], ["潘", 21], ["鄧", 20], ["馮", 19],
  ["曾", 18], ["彭", 17], ["鍾", 16], ["譚", 15], ["朱", 14],
  ["盧", 13], ["蕭", 13], ["羅", 12], ["高", 12], ["謝", 11],
  ["郭", 11], ["伍", 10], ["石", 9], ["沈", 9], ["余", 9],
  ["范", 8], ["區", 8], ["麥", 7], ["岑", 7], ["冼", 6],
  ["程", 6], ["龔", 6], ["洪", 6], ["阮", 5], ["胡", 5],
  ["杜", 5], ["尹", 5], ["簡", 5], ["唐", 5], ["廖", 5],
  ["賀", 4], ["傅", 4], ["錢", 4], ["湯", 4], ["莫", 4],
  ["戴", 4], ["汪", 3], ["田", 3], ["任", 3], ["姜", 3],
  ["方", 3], ["江", 3], ["鮑", 3], ["史", 3], ["熊", 3],
  ["金", 3], ["陸", 3], ["孔", 2], ["白", 2], ["崔", 2],
  ["康", 2], ["毛", 2], ["邱", 2], ["秦", 2], ["袁", 2],
  ["常", 2], ["萬", 2], ["戚", 1], ["韋", 1], ["鄒", 1],
].map(([name, weight]) => ({ name, weight }));
export const GIVEN_M = [
  "家豪", "志明", "俊傑", "浩然", "子軒", "文傑", "天佑", "柏宇", "晉賢", "國強",
  "偉倫", "俊熙", "梓軒", "嘉俊", "志豪", "永康", "卓然", "浩軒", "敬軒", "逸朗",
  "子謙", "卓霖", "浩霖", "雋熙", "朗然", "柏霖", "信宏", "卓峰", "學勤", "日朗",
];
export const GIVEN_F = [
  "詠詩", "嘉欣", "曉彤", "芷晴", "凱琳", "雅婷", "思穎", "樂怡", "心怡", "穎彤",
  "美琪", "麗華", "詠琳", "凱晴", "家怡", "雪瑩", "詩敏", "婉婷", "綺雯", "若琳",
  "卓怡", "希彤", "善盈", "雅雯", "樂兒", "芯悅", "朗晴", "嘉瑩", "倩怡", "穎珊",
];
export const GIVEN = [...GIVEN_M, ...GIVEN_F];
// Older-generation given names for parents/grandparents aged 55+,
// so a 78-year-old does not carry a newborn-popular name.
export const GIVEN_M_OLDER = [
  "國強", "建國", "志強", "永年", "兆輝", "炳坤", "榮昌", "德明",
  "廣源", "漢文", "耀宗", "錦添", "福全", "樹根", "金水", "有財",
  "炳南", "維新", "啟明", "達明", "偉明", "家明", "子明", "文輝",
  "志輝", "國輝", "永昌", "昌明", "天成", "守仁",
];
export const GIVEN_F_OLDER = [
  "美玲", "玉蘭", "秀英", "桂芳", "鳳儀", "惠珍", "少芬", "銀好",
  "蓮娣", "彩雲", "玉珍", "麗娟", "淑芬", "惠芬", "秀珍", "美珍",
  "玉英", "桂英", "鳳珍", "惠玲", "少玲", "銀鳳", "彩鳳", "玉蓮",
  "秀蓮", "美蓮", "桂蓮", "鳳蓮", "惠蓮", "少蓮",
];

// District populations: C&SD 2025 land-based non-institutional population
// by District Council district, in thousands (sum 7,404k). Home district
// sampling is proportional to these; within a district, homes sample
// residential places by housing-capacity weight (see opendata.js).
export const DISTRICTS = [
  { id: "CW", name: "中西區", lat: 22.284, lng: 114.146, pop: 229, work: 1.4, homes: [
    { name: "帝后華庭", lat: 22.286, lng: 114.150, park: "上環假日行人坊", market: "上環街市", mall: "信德中心" },
    { name: "縉城峰", lat: 22.285, lng: 114.142, park: "中山紀念公園", market: "正街街市", mall: "正街" },
    { name: "泓都", lat: 22.281, lng: 114.129, park: "堅尼地城臨時遊樂場", market: "堅尼地城街市", mall: "西寶城" },
    { name: "尚賢居", lat: 22.282, lng: 114.155, park: "香港動植物公園", market: "中環街市", mall: "國際金融中心商場" },
    { name: "羅便臣道", lat: 22.278, lng: 114.148, park: "香港動植物公園", market: "正街街市", mall: "國際金融中心商場" },
  ], primary: [
    { name: "李陞小學", lat: 22.285, lng: 114.143 },
    { name: "聖嘉勒小學", lat: 22.283, lng: 114.148 },
  ], secondary: [
    { name: "英皇書院", lat: 22.285, lng: 114.136 },
    { name: "聖保羅書院", lat: 22.278, lng: 114.145 },
  ] },
  { id: "WC", name: "灣仔", lat: 22.277, lng: 114.178, pop: 161, work: 1.3, homes: [
    { name: "尚翹峰", lat: 22.2772, lng: 114.1730, park: "修頓遊樂場", market: "灣仔街市", mall: "利東街" },
    { name: "銅鑼灣廣場", lat: 22.2802, lng: 114.1840, park: "維多利亞公園", market: "銅鑼灣街市", mall: "時代廣場" },
    { name: "樂活道", lat: 22.2703, lng: 114.1860, park: "跑馬地遊樂場", market: "灣仔街市", mall: "時代廣場" },
    { name: "大坑道", lat: 22.2770, lng: 114.1915, park: "大坑蓮花宮一帶", market: "銅鑼灣街市", mall: "利園" },
  ], primary: [
    { name: "軒尼詩道官立小學", lat: 22.276, lng: 114.176 },
  ], secondary: [
    { name: "皇仁書院", lat: 22.278, lng: 114.191 },
    { name: "鄧肇堅維多利亞官立中學", lat: 22.275, lng: 114.176 },
  ] },
  { id: "EST", name: "東區", lat: 22.284, lng: 114.220, pop: 503, work: 0.8, homes: [
    { name: "和富中心", lat: 22.291, lng: 114.200, park: "北角碼頭主題區", market: "北角街市", mall: "北角匯" },
    { name: "太古城", lat: 22.288, lng: 114.210, park: "鰂魚涌公園", market: "鰂魚涌街市", mall: "太古城中心" },
    { name: "康怡花園", lat: 22.285, lng: 114.217, park: "太古公園", market: "太古街市", mall: "太古城中心" },
    { name: "鯉景灣", lat: 22.282, lng: 114.222, park: "西灣河遊樂場", market: "西灣河街市", mall: "西灣河文娛中心" },
    { name: "筲箕灣東大街", lat: 22.279, lng: 114.229, park: "筲箕灣公園", market: "筲箕灣街市", mall: "筲箕灣廣場" },
    { name: "柴灣邨", lat: 22.2646, lng: 114.2371, park: "柴灣公園", market: "柴灣街市", mall: "新翠商場" },
    { name: "小西灣邨", lat: 22.265, lng: 114.237, park: "小西灣公園", market: "小西灣街市", mall: "小西灣廣場" },
  ], primary: [
    { name: "北角官立小學", lat: 22.290, lng: 114.198 },
    { name: "太古小學", lat: 22.286, lng: 114.217 },
    { name: "筲箕灣官立小學", lat: 22.279, lng: 114.228 },
  ], secondary: [
    { name: "筲箕灣官立中學", lat: 22.278, lng: 114.226 },
    { name: "中華基金中學", lat: 22.266, lng: 114.236 },
  ] },
  { id: "STH", name: "南區", lat: 22.246, lng: 114.158, pop: 252, work: 0.6, homes: [
    { name: "香港仔中心", lat: 22.248, lng: 114.155, park: "香港仔海濱公園", market: "香港仔街市", mall: "香港仔中心" },
    { name: "海怡半島", lat: 22.243, lng: 114.149, park: "鴨脷洲公園", market: "鴨脷洲街市", mall: "海怡半島商場" },
    { name: "南濤閣", lat: 22.248, lng: 114.168, park: "黃竹坑遊樂場", market: "香港仔街市", mall: "THE SOUTHSIDE" },
    { name: "華富邨", lat: 22.261, lng: 114.136, park: "華富邨遊樂場", market: "華富街市", mall: "華富商場" },
    { name: "淺水灣花園", lat: 22.237, lng: 114.197, park: "淺水灣泳灘", market: "香港仔街市", mall: "淺水灣影灣園" },
    { name: "赤柱大街", lat: 22.219, lng: 114.212, park: "赤柱海濱", market: "赤柱街市", mall: "赤柱廣場" },
  ], primary: [
    { name: "香港南區官立小學", lat: 22.248, lng: 114.156 },
  ], secondary: [
    { name: "聖伯多祿中學", lat: 22.247, lng: 114.154 },
    { name: "香港仔工業學校", lat: 22.249, lng: 114.153 },
  ] },
  { id: "YTM", name: "油尖旺", lat: 22.311, lng: 114.170, pop: 297, work: 1.5, homes: [
    { name: "港景峰", lat: 22.305, lng: 114.171, park: "九龍公園", market: "尖沙咀街市", mall: "海港城" },
    { name: "The Austin", lat: 22.312, lng: 114.170, park: "佐敦道休憩處", market: "油麻地街市", mall: "恆豐中心" },
    { name: "旺角帝柏海灣", lat: 22.319, lng: 114.169, park: "晏架街遊樂場", market: "旺角街市", mall: "朗豪坊" },
    { name: "名鑄", lat: 22.298, lng: 114.173, park: "尖沙咀海濱花園", market: "尖沙咀街市", mall: "K11" },
  ], primary: [
    { name: "油麻地天主教小學", lat: 22.313, lng: 114.170 },
  ], secondary: [
    { name: "伊利沙伯中學", lat: 22.309, lng: 114.176 },
    { name: "拔萃女書院", lat: 22.321, lng: 114.174 },
  ] },
  { id: "SSP", name: "深水埗", lat: 22.331, lng: 114.162, pop: 430, work: 0.9, homes: [
    { name: "富昌邨", lat: 22.331, lng: 114.162, park: "深水埗公園", market: "北河街街市", mall: "西九龍中心" },
    { name: "蘇屋邨", lat: 22.337, lng: 114.156, park: "長沙灣遊樂場", market: "長沙灣街市", mall: "長沙灣廣場" },
    { name: "美孚新邨", lat: 22.338, lng: 114.148, park: "荔枝角公園", market: "長沙灣街市", mall: "昇悅商場" },
    { name: "石硤尾邨", lat: 22.324, lng: 114.168, park: "石硤尾公園", market: "北河街街市", mall: "深水埗黃金電腦商場" },
  ], primary: [
    { name: "深水埗官立小學", lat: 22.330, lng: 114.163 },
  ], secondary: [
    { name: "長沙灣天主教英文中學", lat: 22.336, lng: 114.155 },
  ] },
  { id: "KC", name: "九龍城", lat: 22.328, lng: 114.191, pop: 422, work: 0.9, homes: [
    { name: "九龍城寨公園附近", lat: 22.328, lng: 114.187, park: "九龍寨城公園", market: "九龍城街市", mall: "九龍城廣場" },
    { name: "翔龍灣", lat: 22.322, lng: 114.191, park: "土瓜灣遊樂場", market: "土瓜灣街市", mall: "翔龍灣廣場" },
    { name: "又一居", lat: 22.3370, lng: 114.1763, park: "九龍仔公園", market: "九龍城街市", mall: "又一城" },
    { name: "何文田邨", lat: 22.318, lng: 114.180, park: "何文田公園", market: "紅磡街市", mall: "何文田廣場" },
  ], primary: [
    { name: "農圃道官立小學", lat: 22.326, lng: 114.188 },
  ], secondary: [
    { name: "喇沙書院", lat: 22.323, lng: 114.180 },
    { name: "瑪利諾修院學校", lat: 22.327, lng: 114.176 },
  ] },
  { id: "WTS", name: "黃大仙", lat: 22.342, lng: 114.195, pop: 402, work: 0.6, homes: [
    { name: "黃大仙下邨", lat: 22.342, lng: 114.194, park: "黃大仙公園", market: "黃大仙街市", mall: "黃大仙中心" },
    { name: "樂富邨", lat: 22.338, lng: 114.187, park: "樂富公園", market: "樂富街市", mall: "樂富廣場" },
    { name: "龍蟠苑", lat: 22.335, lng: 114.209, park: "鑽石山活水公園", market: "鑽石山街市", mall: "荷里活廣場" },
    { name: "慈雲山邨", lat: 22.348, lng: 114.200, park: "慈雲山邨遊樂場", market: "慈雲山街市", mall: "慈雲山中心" },
  ], primary: [
    { name: "黃大仙官立小學", lat: 22.341, lng: 114.195 },
  ], secondary: [
    { name: "彩虹邨天主教英文中學", lat: 22.334, lng: 114.209 },
  ] },
  { id: "KT", name: "觀塘", lat: 22.313, lng: 114.226, pop: 663, work: 1.2, homes: [
    { name: "觀塘花園大廈", lat: 22.312, lng: 114.226, park: "觀塘海濱花園", market: "觀塘街市", mall: "apm" },
    { name: "淘大花園", lat: 22.316, lng: 114.219, park: "牛頭角公園", market: "牛頭角街市", mall: "淘大商場" },
    { name: "德福花園", lat: 22.323, lng: 114.214, park: "九龍灣公園", market: "九龍灣街市", mall: "德福廣場" },
    { name: "平田邨", lat: 22.3095, lng: 114.2365, park: "藍田公園", market: "藍田街市", mall: "匯景廣場" },
    { name: "翠屏邨", lat: 22.319, lng: 114.231, park: "翠屏河一帶", market: "觀塘街市", mall: "翠屏商場" },
  ], primary: [
    { name: "觀塘官立小學", lat: 22.313, lng: 114.225 },
  ], secondary: [
    { name: "觀塘官立中學", lat: 22.314, lng: 114.222 },
    { name: "藍田聖保祿中學", lat: 22.308, lng: 114.234 },
  ] },
  { id: "KWT", name: "葵青", lat: 22.360, lng: 114.130, pop: 485, work: 1.0, homes: [
    { name: "葵芳邨", lat: 22.357, lng: 114.128, park: "葵芳邨遊樂場", market: "葵芳街市", mall: "新都會廣場" },
    { name: "葵興邨", lat: 22.363, lng: 114.131, park: "葵興邨遊樂場", market: "葵興街市", mall: "葵興商場" },
    { name: "荔景邨", lat: 22.368, lng: 114.136, park: "葵涌運動場", market: "葵涌街市", mall: "葵涌廣場" },
    { name: "青衣邨", lat: 22.354, lng: 114.108, park: "青衣海濱公園", market: "青衣街市", mall: "青衣城" },
    { name: "長康邨", lat: 22.345, lng: 114.110, park: "長康邨遊樂場", market: "長康街市", mall: "長康商場" },
  ], primary: [
    { name: "葵涌循道小學", lat: 22.363, lng: 114.132 },
  ], secondary: [
    { name: "佛教善德英文中學", lat: 22.358, lng: 114.128 },
  ] },
  { id: "TW", name: "荃灣", lat: 22.373, lng: 114.117, pop: 299, work: 0.9, homes: [
    { name: "荃灣市中心", lat: 22.373, lng: 114.117, park: "荃灣公園", market: "荃灣街市", mall: "荃灣廣場" },
    { name: "如心廣場", lat: 22.371, lng: 114.114, park: "荃灣海濱公園", market: "荃灣街市", mall: "如心廣場" },
    { name: "海濱花園", lat: 22.368, lng: 114.110, park: "荃灣海濱公園", market: "荃灣街市", mall: "灣景廣場" },
    { name: "大窩口邨", lat: 22.376, lng: 114.125, park: "大窩口邨遊樂場", market: "大窩口街市", mall: "大窩口商場" },
  ], primary: [
    { name: "荃灣公立何傳耀紀念小學", lat: 22.372, lng: 114.116 },
  ], secondary: [
    { name: "荃灣官立中學", lat: 22.375, lng: 114.118 },
  ] },
  { id: "TM", name: "屯門", lat: 22.391, lng: 113.977, pop: 539, work: 0.6, homes: [
    { name: "安定邨", lat: 22.395, lng: 113.973, park: "安定邨遊樂場", market: "安定街市", mall: "安定商場" },
    { name: "屯門市中心", lat: 22.391, lng: 113.977, park: "屯門公園", market: "屯門街市", mall: "屯門市廣場" },
    { name: "湖景邨", lat: 22.387, lng: 113.966, park: "蝴蝶灣公園", market: "蝴蝶街市", mall: "湖景商場" },
    { name: "良景邨", lat: 22.401, lng: 113.976, park: "良景邨遊樂場", market: "良景街市", mall: "良景商場" },
  ], primary: [
    { name: "屯門官立小學", lat: 22.393, lng: 113.976 },
  ], secondary: [
    { name: "屯門官立中學", lat: 22.394, lng: 113.975 },
  ] },
  { id: "YL", name: "元朗", lat: 22.445, lng: 114.030, pop: 675, work: 0.6, homes: [
    { name: "元朗廣場", lat: 22.446, lng: 114.035, park: "元朗公園", market: "元朗街市", mall: "形點" },
    { name: "水邊圍邨", lat: 22.444, lng: 114.022, park: "水邊圍邨遊樂場", market: "元朗街市", mall: "水邊圍商場" },
    { name: "嘉湖山莊", lat: 22.448, lng: 114.005, park: "天水圍公園", market: "天水圍街市", mall: "天耀廣場" },
    { name: "朗屏邨", lat: 22.458, lng: 114.028, park: "朗屏邨遊樂場", market: "朗屏街市", mall: "屏商場" },
  ], primary: [
    { name: "元朗官立小學", lat: 22.445, lng: 114.032 },
  ], secondary: [
    { name: "元朗公立中學", lat: 22.444, lng: 114.028 },
    { name: "天水圍官立中學", lat: 22.456, lng: 114.003 },
  ] },
  { id: "NTH", name: "北區", lat: 22.496, lng: 114.132, pop: 336, work: 0.5, homes: [
    { name: "上水中心", lat: 22.501, lng: 114.128, park: "上水公園", market: "上水街市", mall: "上水廣場" },
    { name: "粉嶺名都", lat: 22.492, lng: 114.139, park: "粉嶺遊樂場", market: "粉嶺街市", mall: "粉嶺名都商場" },
    { name: "聯和墟", lat: 22.496, lng: 114.142, park: "聯和墟遊樂場", market: "聯和墟街市", mall: "粉嶺名都商場" },
    { name: "彩園邨", lat: 22.504, lng: 114.128, park: "彩園邨遊樂場", market: "上水街市", mall: "彩園商場" },
  ], primary: [
    { name: "上水官立小學", lat: 22.502, lng: 114.128 },
  ], secondary: [
    { name: "上水官立中學", lat: 22.503, lng: 114.127 },
    { name: "粉嶺官立中學", lat: 22.493, lng: 114.140 },
  ] },
  { id: "TP", name: "大埔", lat: 22.451, lng: 114.169, pop: 327, work: 0.6, homes: [
    { name: "大埔舊墟", lat: 22.445, lng: 114.171, park: "大埔海濱公園", market: "大埔墟街市", mall: "大埔超級城" },
    { name: "大埔中心", lat: 22.451, lng: 114.169, park: "大埔中央公園", market: "大埔街市", mall: "大埔超級城" },
    { name: "太和邨", lat: 22.453, lng: 114.164, park: "太和邨遊樂場", market: "太和街市", mall: "太和廣場" },
    { name: "運頭塘邨", lat: 22.458, lng: 114.174, park: "運頭塘邨遊樂場", market: "大埔街市", mall: "運頭塘商場" },
  ], primary: [
    { name: "大埔官立小學", lat: 22.450, lng: 114.168 },
  ], secondary: [
    { name: "大埔官立中學", lat: 22.452, lng: 114.167 },
    { name: "王肇枝中學", lat: 22.448, lng: 114.170 },
  ] },
  { id: "ST", name: "沙田", lat: 22.382, lng: 114.189, pop: 687, work: 0.8, homes: [
    { name: "沙田市中心", lat: 22.383, lng: 114.188, park: "沙田公園", market: "沙田街市", mall: "新城市廣場" },
    { name: "沙田第一城", lat: 22.377, lng: 114.195, park: "城門河畔", market: "沙田街市", mall: "置富第一城" },
    { name: "大圍顯徑", lat: 22.373, lng: 114.179, park: "大圍遊樂場", market: "大圍街市", mall: "圍方" },
    { name: "乙明邨", lat: 22.387, lng: 114.196, park: "乙明邨遊樂場", market: "沙田街市", mall: "乙明商場" },
    { name: "馬鞍山新港城", lat: 22.425, lng: 114.232, park: "馬鞍山公園", market: "馬鞍山街市", mall: "新港城中心" },
    { name: "火炭駿景園", lat: 22.398, lng: 114.193, park: "火炭遊樂場", market: "火炭街市", mall: "火炭商場" },
  ], primary: [
    { name: "沙田官立小學", lat: 22.381, lng: 114.190 },
  ], secondary: [
    { name: "沙田官立中學", lat: 22.380, lng: 114.191 },
    { name: "馬鞍山崇真中學", lat: 22.424, lng: 114.231 },
  ] },
  { id: "SK", name: "西貢", lat: 22.315, lng: 114.260, pop: 501, work: 0.5, homes: [
    { name: "將軍澳中心", lat: 22.307, lng: 114.260, park: "寶康公園", market: "將軍澳街市", mall: "PopCorn" },
    { name: "新都城", lat: 22.316, lng: 114.265, park: "寶翠公園", market: "寶琳街市", mall: "新都城" },
    { name: "東港城", lat: 22.323, lng: 114.258, park: "坑口文曲里公園", market: "坑口街市", mall: "東港城" },
    { name: "彩明苑", lat: 22.3040, lng: 114.2524, park: "調景嶺遊樂場", market: "調景嶺街市", mall: "彩明商場" },
    { name: "西貢市中心", lat: 22.382, lng: 114.272, park: "西貢海濱公園", market: "西貢街市", mall: "西貢苑一帶" },
    { name: "尚德邨", lat: 22.308, lng: 114.252, park: "尚德公園", market: "將軍澳街市", mall: "尚德商場" },
  ], primary: [
    { name: "將軍澳官立小學", lat: 22.308, lng: 114.259 },
  ], secondary: [
    { name: "將軍澳官立中學", lat: 22.309, lng: 114.258 },
  ] },
  { id: "ILD", name: "離島", lat: 22.289, lng: 113.941, pop: 196, work: 0.7, homes: [
    { name: "東涌映灣園", lat: 22.289, lng: 113.941, park: "東涌北公園", market: "東涌街市", mall: "東薈城" },
    { name: "東涌市中心", lat: 22.281, lng: 113.943, park: "東涌北公園", market: "東涌街市", mall: "東薈城" },
    { name: "梅窩銀灣邨", lat: 22.210, lng: 114.029, park: "長沙泳灘", market: "梅窩街市", mall: "梅窩" },
    { name: "梅窩銀礦灣", lat: 22.206, lng: 114.028, park: "長沙泳灘", market: "梅窩街市", mall: "梅窩" },
    { name: "迎東邨", lat: 22.316, lng: 113.937, park: "東涌北公園", market: "東涌街市", mall: "東薈城" },
  ], primary: [
    { name: "東涌天主教學校", lat: 22.286, lng: 113.943 },
  ], secondary: [
    { name: "嗇色園主辦可譽中學", lat: 22.285, lng: 113.941 },
  ] },
];

export const POIS = {
  central: { name: "中環", lat: 22.2819, lng: 114.1582 },
  admiralty: { name: "金鐘", lat: 22.2793, lng: 114.1647 },
  wanChai: { name: "灣仔", lat: 22.2775, lng: 114.1731 },
  cwb: { name: "銅鑼灣", lat: 22.2804, lng: 114.1840 },
  tst: { name: "尖沙咀", lat: 22.2974, lng: 114.1722 },
  mongKok: { name: "旺角", lat: 22.3193, lng: 114.1694 },
  lkf: { name: "蘭桂坊", lat: 22.2808, lng: 114.1556 },
  ifc: { name: "國際金融中心", lat: 22.2855, lng: 114.1580 },
  airport: { name: "香港國際機場", lat: 22.3080, lng: 113.9185 },
  disney: { name: "迪士尼", lat: 22.3130, lng: 114.0410 },
  oceanPark: { name: "海洋公園", lat: 22.2467, lng: 114.1756 },
  kaiTak: { name: "啟德", lat: 22.3240, lng: 114.2030 },
  coliseum: { name: "香港體育館（紅館）", lat: 22.3015, lng: 114.1820 },
  shaTinRace: { name: "沙田馬場", lat: 22.4006, lng: 114.2035 },
  harbour: { name: "尖沙咀海旁", lat: 22.2948, lng: 114.1718 },
  loWu: { name: "羅湖", lat: 22.5283, lng: 114.1133 },
  lokMaChau: { name: "落馬洲", lat: 22.5147, lng: 114.0656 },
  szBay: { name: "深圳灣", lat: 22.5010, lng: 113.9440 },
  heungYuenWai: { name: "香園圍", lat: 22.5530, lng: 114.1530 },
  hzmb: { name: "港珠澳大橋香港口岸", lat: 22.3160, lng: 113.9480 },
  westKowloon: { name: "西九龍站", lat: 22.3049, lng: 114.1668 },
  hku: { name: "香港大學", lat: 22.2830, lng: 114.1371 },
  cuhk: { name: "中文大學", lat: 22.4196, lng: 114.2068 },
  ust: { name: "科技大學", lat: 22.3364, lng: 114.2655 },
  polyu: { name: "理工大學", lat: 22.3047, lng: 114.1796 },
  qeh: { name: "伊利沙伯醫院", lat: 22.3092, lng: 114.1754 },
  qmh: { name: "瑪麗醫院", lat: 22.2704, lng: 114.1313 },
  pwh: { name: "威爾斯親王醫院", lat: 22.3796, lng: 114.2014 },
  pmh: { name: "瑪嘉烈醫院", lat: 22.3406, lng: 114.1347 },
  pyneh: { name: "東區尤德夫人那打素醫院", lat: 22.2695, lng: 114.2364 },
  wetMarket: { name: "街市", lat: 22.3180, lng: 114.1700 },
  supermarket: { name: "超市", lat: 22.3120, lng: 114.2250 },
  peak: { name: "山頂", lat: 22.2759, lng: 114.1455 },
  westK: { name: "西九", lat: 22.3030, lng: 114.1600 },
};

export function mtrPaths(line) {
  return [line.stations, ...(line.branches || [])];
}

export const MTR_LINES = {
  TWL: { name: "荃灣綫", color: "#E2231A", stations: ["CEN", "ADM", "TST", "JOR", "YMT", "MOK", "PRE", "SSP", "CSW", "LCK", "MEF", "LAK", "KWF", "KWH", "TWH", "TSW"] },
  ISL: { name: "港島綫", color: "#007DC5", stations: ["KET", "HKU", "SYP", "SHW", "CEN", "ADM", "WAC", "CAB", "TIH", "FOH", "NOP", "QUB", "TAK", "SWH", "SKW", "HFC", "CHW"] },
  KTL: { name: "觀塘綫", color: "#00A040", stations: ["WHA", "HOM", "YMT", "MOK", "PRE", "SKM", "KOT", "LOF", "WTS", "DIH", "CHH", "KOB", "NTK", "KWT", "LAT", "YAT", "TIK"] },
  TKL: { name: "將軍澳綫", color: "#7D499D", stations: ["NOP", "QUB", "YAT", "TIK", "TKO", "HAH", "POA"], branches: [["TKO", "LHP"]] },
  EAL: { name: "東鐵綫", color: "#53B7E8", stations: ["ADM", "EXC", "HUH", "MKK", "KOT", "TAW", "SHT", "FOT", "UNI", "TAP", "TWO", "FAN", "SHS", "LOW"], branches: [["SHS", "LMC"]] },
  TML: { name: "屯馬綫", color: "#923011", stations: ["WKS", "MOS", "CIO", "STW", "TAW", "HIK", "DIH", "KAT", "HOM", "HUH", "ETS", "AUS", "NAC", "MEF", "TWW", "YUL", "TIS", "TUM"] },
  TCL: { name: "東涌綫", color: "#F38B00", stations: ["HOK", "KOW", "OLY", "NAC", "LAK", "TSY", "SUN", "TUC"] },
  AEL: { name: "機場快綫", color: "#00888A", stations: ["HOK", "KOW", "TSY", "AIR"] },
  SIL: { name: "南港島綫", color: "#BAC429", stations: ["ADM", "OCP", "WCH", "LET", "SOH"] },
  DRL: { name: "迪士尼綫", color: "#F173AC", stations: ["SUN", "DIS"] },
};

// Display names for MTR line codes: the UI never shows raw codes
// (ISL/TWL/...) — Cantonese/Traditional, Simplified, English.
export const MTR_LINE_NAMES = {
  TWL: { "zh-HK": "荃灣綫", "zh-CN": "荃湾线", en: "Tsuen Wan Line" },
  ISL: { "zh-HK": "港島綫", "zh-CN": "港岛线", en: "Island Line" },
  KTL: { "zh-HK": "觀塘綫", "zh-CN": "观塘线", en: "Kwun Tong Line" },
  TKL: { "zh-HK": "將軍澳綫", "zh-CN": "将军澳线", en: "Tseung Kwan O Line" },
  EAL: { "zh-HK": "東鐵綫", "zh-CN": "东铁线", en: "East Rail Line" },
  TML: { "zh-HK": "屯馬綫", "zh-CN": "屯马线", en: "Tuen Ma Line" },
  TCL: { "zh-HK": "東涌綫", "zh-CN": "东涌线", en: "Tung Chung Line" },
  AEL: { "zh-HK": "機場快綫", "zh-CN": "机场快线", en: "Airport Express" },
  SIL: { "zh-HK": "南港島綫", "zh-CN": "南港岛线", en: "South Island Line" },
  DRL: { "zh-HK": "迪士尼綫", "zh-CN": "迪士尼线", en: "Disneyland Resort Line" },
};
export function mtrLineName(code, lang = "zh-HK") {
  const entry = MTR_LINE_NAMES[code];
  if (!entry) return code;
  return entry[lang] || entry["zh-HK"];
}

// "Walking to the station to catch X" label, derived from the actual
// next trip leg (mode/route/board stop), never guessed from the
// citizen's overall mode. nextLeg: {mode, routeName, operator,
// boardName, alightName} as annotated on walkToStop segments.
export function walkToStopLabel(nextLeg, dest, lang = "zh-HK") {
  const L = {
    "zh-HK": { walk: "步行去", station: "車站", stop: "巴士站", minibusStop: "小巴站", tramStop: "電車站", pier: "碼頭", pickup: "上車點", catch: "搭", heading: "準備去", mtr: "港鐵", lrt: "輕鐵", bus: "巴士", minibus: "小巴", tram: "電車", ferry: "渡輪", taxi: "的士", car: "私家車", line: "綫" },
    "zh-CN": { walk: "步行去", station: "车站", stop: "巴士站", minibusStop: "小巴站", tramStop: "电车站", pier: "码头", pickup: "上车点", catch: "搭", heading: "准备去", mtr: "港铁", lrt: "轻铁", bus: "巴士", minibus: "小巴", tram: "电车", ferry: "渡轮", taxi: "的士", car: "私家车", line: "线" },
    en: { walk: "Walking to ", station: " station", stop: " bus stop", minibusStop: " minibus stop", tramStop: " tram stop", pier: " pier", pickup: "the pickup point", catch: "to catch ", heading: "heading to ", mtr: "MTR", lrt: "Light Rail", bus: "bus", minibus: "minibus", tram: "tram", ferry: "ferry", taxi: "a taxi", car: "the car", line: "" },
  }[lang] || {};
  if (!nextLeg || !nextLeg.mode) {
    return lang === "en" ? `Walking to the stop, heading to ${dest}` : `${L.walk}${L.station}，${L.heading}${dest}`;
  }
  const mode = nextLeg.mode;
  const board = nextLeg.boardName || "";
  let service = "";
  if (mode === "mtr") service = lang === "en" ? `${L.mtr} ${mtrLineName(nextLeg.routeName, lang)}` : `${L.mtr}${mtrLineName(nextLeg.routeName, lang)}`;
  else if (mode === "lrt") service = `${L.lrt} ${nextLeg.routeName || ""}${lang === "en" ? "" : L.line}`.trim();
  else if (mode === "bus") service = `${nextLeg.operator || L.bus} ${nextLeg.routeName || ""}`.trim();
  else if (mode === "minibus") service = `${L.minibus} ${nextLeg.routeName || ""}`.trim();
  else if (mode === "tram") service = `${L.tram}${nextLeg.routeName ? ` ${nextLeg.routeName}` : ""}`;
  else if (mode === "ferry") service = `${L.ferry}${nextLeg.routeName ? `（${nextLeg.routeName}）` : ""}`;
  else if (mode === "taxi") service = L.taxi;
  else if (mode === "car") service = L.car;
  else service = nextLeg.routeName || mode;
  const placeWord = mode === "mtr" || mode === "lrt" ? L.station
    : mode === "bus" ? L.stop : mode === "minibus" ? L.minibusStop
    : mode === "tram" ? L.tramStop : mode === "ferry" ? L.pier : L.pickup;
  if (lang === "en") {
    const where = board ? `${board}${mode === "taxi" || mode === "car" ? "" : placeWord}` : placeWord.trim();
    return `${L.walk}${where} ${L.catch}${service}, ${L.heading}${dest}`;
  }
  const suffix = /(站|碼頭|码头)$/.test(board) ? "" : placeWord;
  const where = board ? `${board}${mode === "taxi" || mode === "car" ? L.pickup : suffix}` : placeWord;
  return `${L.walk}${where}，${L.catch}${service}，${L.heading}${dest}`;
}

export const STATIONS = {
  CEN: { name: "中環", lat: 22.2819, lng: 114.1582 },
  ADM: { name: "金鐘", lat: 22.2793, lng: 114.1647 },
  TST: { name: "尖沙咀", lat: 22.2974, lng: 114.1722 },
  JOR: { name: "佐敦", lat: 22.3047, lng: 114.1717 },
  YMT: { name: "油麻地", lat: 22.3126, lng: 114.1706 },
  MOK: { name: "旺角", lat: 22.3193, lng: 114.1694 },
  PRE: { name: "太子", lat: 22.3244, lng: 114.1682 },
  SSP: { name: "深水埗", lat: 22.3307, lng: 114.1622 },
  CSW: { name: "長沙灣", lat: 22.3356, lng: 114.1558 },
  LCK: { name: "荔枝角", lat: 22.3374, lng: 114.1481 },
  MEF: { name: "美孚", lat: 22.3376, lng: 114.1398 },
  LAK: { name: "荔景", lat: 22.3374, lng: 114.1260 },
  KWF: { name: "葵芳", lat: 22.3568, lng: 114.1278 },
  KWH: { name: "葵興", lat: 22.3631, lng: 114.1311 },
  TWH: { name: "大窩口", lat: 22.3707, lng: 114.1250 },
  TSW: { name: "荃灣", lat: 22.3736, lng: 114.1178 },
  KET: { name: "堅尼地城", lat: 22.2811, lng: 114.1286 },
  HKU: { name: "香港大學", lat: 22.2840, lng: 114.1350 },
  SYP: { name: "西營盤", lat: 22.2856, lng: 114.1424 },
  SHW: { name: "上環", lat: 22.2866, lng: 114.1500 },
  WAC: { name: "灣仔", lat: 22.2775, lng: 114.1731 },
  CAB: { name: "銅鑼灣", lat: 22.2804, lng: 114.1840 },
  TIH: { name: "天后", lat: 22.2824, lng: 114.1917 },
  FOH: { name: "炮台山", lat: 22.2880, lng: 114.1936 },
  NOP: { name: "北角", lat: 22.2915, lng: 114.2004 },
  QUB: { name: "鰂魚涌", lat: 22.2878, lng: 114.2097 },
  TAK: { name: "太古", lat: 22.2846, lng: 114.2165 },
  SWH: { name: "西灣河", lat: 22.2821, lng: 114.2218 },
  SKW: { name: "筲箕灣", lat: 22.2791, lng: 114.2287 },
  HFC: { name: "杏花邨", lat: 22.2768, lng: 114.2398 },
  CHW: { name: "柴灣", lat: 22.2646, lng: 114.2371 },
  WHA: { name: "黃埔", lat: 22.3050, lng: 114.1896 },
  HOM: { name: "何文田", lat: 22.3094, lng: 114.1826 },
  SKM: { name: "石硤尾", lat: 22.3322, lng: 114.1688 },
  KOT: { name: "九龍塘", lat: 22.3370, lng: 114.1763 },
  LOF: { name: "樂富", lat: 22.3379, lng: 114.1873 },
  WTS: { name: "黃大仙", lat: 22.3417, lng: 114.1939 },
  DIH: { name: "鑽石山", lat: 22.3400, lng: 114.2016 },
  CHH: { name: "彩虹", lat: 22.3348, lng: 114.2090 },
  KOB: { name: "九龍灣", lat: 22.3235, lng: 114.2140 },
  NTK: { name: "牛頭角", lat: 22.3154, lng: 114.2192 },
  KWT: { name: "觀塘", lat: 22.3122, lng: 114.2265 },
  LAT: { name: "藍田", lat: 22.3068, lng: 114.2332 },
  YAT: { name: "油塘", lat: 22.2980, lng: 114.2371 },
  TIK: { name: "調景嶺", lat: 22.3040, lng: 114.2524 },
  TKO: { name: "將軍澳", lat: 22.3074, lng: 114.2598 },
  HAH: { name: "坑口", lat: 22.3156, lng: 114.2645 },
  POA: { name: "寶琳", lat: 22.3225, lng: 114.2578 },
  LHP: { name: "康城", lat: 22.2956, lng: 114.2690 },
  EXC: { name: "會展", lat: 22.2817, lng: 114.1753 },
  HUH: { name: "紅磡", lat: 22.3031, lng: 114.1816 },
  MKK: { name: "旺角東", lat: 22.3220, lng: 114.1723 },
  TAW: { name: "大圍", lat: 22.3730, lng: 114.1786 },
  SHT: { name: "沙田", lat: 22.3826, lng: 114.1878 },
  FOT: { name: "火炭", lat: 22.3953, lng: 114.1982 },
  UNI: { name: "大學", lat: 22.4134, lng: 114.2101 },
  TAP: { name: "大埔墟", lat: 22.4445, lng: 114.1706 },
  TWO: { name: "太和", lat: 22.4508, lng: 114.1612 },
  FAN: { name: "粉嶺", lat: 22.4921, lng: 114.1387 },
  SHS: { name: "上水", lat: 22.5012, lng: 114.1278 },
  LOW: { name: "羅湖", lat: 22.5283, lng: 114.1133 },
  LMC: { name: "落馬洲", lat: 22.5147, lng: 114.0656 },
  WKS: { name: "烏溪沙", lat: 22.4292, lng: 114.2438 },
  MOS: { name: "馬鞍山", lat: 22.4248, lng: 114.2317 },
  CIO: { name: "第一城", lat: 22.3830, lng: 114.2037 },
  STW: { name: "沙田圍", lat: 22.3769, lng: 114.1953 },
  HIK: { name: "顯徑", lat: 22.3639, lng: 114.1710 },
  KAT: { name: "啟德", lat: 22.3304, lng: 114.1994 },
  ETS: { name: "尖東", lat: 22.2953, lng: 114.1748 },
  AUS: { name: "柯士甸", lat: 22.3046, lng: 114.1663 },
  NAC: { name: "南昌", lat: 22.3268, lng: 114.1536 },
  TWW: { name: "荃灣西", lat: 22.3685, lng: 114.1098 },
  YUL: { name: "元朗", lat: 22.4462, lng: 114.0349 },
  TIS: { name: "天水圍", lat: 22.4482, lng: 114.0046 },
  TUM: { name: "屯門", lat: 22.3950, lng: 113.9731 },
  HOK: { name: "香港", lat: 22.2849, lng: 114.1581 },
  KOW: { name: "九龍", lat: 22.3049, lng: 114.1615 },
  OLY: { name: "奧運", lat: 22.3177, lng: 114.1601 },
  TSY: { name: "青衣", lat: 22.3584, lng: 114.1074 },
  SUN: { name: "欣澳", lat: 22.3319, lng: 114.0290 },
  TUC: { name: "東涌", lat: 22.2893, lng: 113.9414 },
  AIR: { name: "機場", lat: 22.3158, lng: 113.9365 },
  AWE: { name: "博覽館", lat: 22.3210, lng: 113.9420 },
  OCP: { name: "海洋公園", lat: 22.2486, lng: 114.1745 },
  WCH: { name: "黃竹坑", lat: 22.2480, lng: 114.1680 },
  LET: { name: "利東", lat: 22.2420, lng: 114.1563 },
  SOH: { name: "海怡半島", lat: 22.2427, lng: 114.1488 },
  DIS: { name: "迪士尼", lat: 22.3154, lng: 114.0452 },
};

export const WORKPLACES = [
  POIS.ifc, POIS.central, POIS.admiralty, POIS.wanChai, POIS.cwb, POIS.tst,
  POIS.mongKok, POIS.kaiTak, STATIONS.KOB, STATIONS.KWT, STATIONS.TSW,
  STATIONS.SHT, STATIONS.TUM, STATIONS.YUL, POIS.airport, STATIONS.QUB,
];

export const UNIVERSITIES = [POIS.hku, POIS.cuhk, POIS.ust, POIS.polyu];
export const HOSPITALS = [POIS.qeh, POIS.qmh, POIS.pwh, POIS.pmh, POIS.pyneh];
export const JOB_SITES = {
  office: WORKPLACES,
  finance: [POIS.ifc, POIS.central, POIS.admiralty, STATIONS.QUB, POIS.wanChai],
  civil: [POIS.admiralty, POIS.central, POIS.wanChai, STATIONS.KOT],
  it: [POIS.ifc, POIS.kaiTak, STATIONS.KOB, POIS.cwb, STATIONS.QUB],
  retail: [POIS.cwb, POIS.tst, POIS.mongKok, POIS.wanChai, STATIONS.TSW, STATIONS.SHT, STATIONS.TUM],
  industrial: [POIS.kaiTak, STATIONS.KOB, STATIONS.KWT, STATIONS.TUM, STATIONS.YUL, POIS.airport, STATIONS.TSW],
  hospital: HOSPITALS,
};

export const HOLIDAYS = new Set([
  "2026-01-01", "2026-02-17", "2026-02-18", "2026-02-19",
  "2026-04-03", "2026-04-04", "2026-04-06", "2026-04-07",
  "2026-05-01", "2026-05-25", "2026-06-19", "2026-07-01",
  "2026-10-01", "2026-10-19", "2026-12-25", "2026-12-26",
  "2027-01-01", "2027-02-06", "2027-02-08", "2027-02-09",
]);

export const LIVE_FEEDS = {
  mtr: [
    { line: "TWL", sta: "CEN", label: "荃灣綫 中環" },
    { line: "ISL", sta: "CAB", label: "港島綫 銅鑼灣" },
    { line: "KTL", sta: "KWT", label: "觀塘綫 觀塘" },
    { line: "EAL", sta: "SHT", label: "東鐵綫 沙田" },
    { line: "TML", sta: "HUH", label: "屯馬綫 紅磡" },
    { line: "AEL", sta: "AIR", label: "機場快綫 機場" },
    { line: "EAL", sta: "LOW", label: "東鐵綫 羅湖" },
    { line: "TKL", sta: "TKO", label: "將軍澳綫 將軍澳" },
  ],
  kmb: [
    { stop: "DCFF4041D0C0ACF8", route: "1A", service: "1", label: "九巴 1A 尖沙咀碼頭" },
    { stop: "A60AE774B09A5E44", route: "40", service: "1", label: "九巴 40 荃灣大河道" },
    { stop: "A3ADFCDF8487ADB9", route: "1A", service: "1", label: "九巴 1A 中秀茂坪" },
  ],
  ctb: [
    { stop: "001145", route: "11", label: "城巴 11 中環碼頭" },
    { stop: "001027", route: "1", label: "城巴 1 中環" },
  ],
  lrt: [
    { id: 1, label: "輕鐵 屯門碼頭" },
    { id: 295, label: "輕鐵 屯門" },
    { id: 430, label: "輕鐵 天水圍" },
  ],
};

export const BORDERS = {  LWS: { name: "羅湖", lat: 22.5283, lng: 114.1133 },
  LMC: { name: "落馬洲", lat: 22.5147, lng: 114.0656 },
  LSC: { name: "落馬洲支線", lat: 22.5147, lng: 114.0656 },
  SBC: { name: "深圳灣", lat: 22.5010, lng: 113.9440 },
  HZM: { name: "港珠澳大橋", lat: 22.3160, lng: 113.9480 },
  HYW: { name: "香園圍", lat: 22.5520, lng: 114.1550 },
  MKT: { name: "文錦渡", lat: 22.5380, lng: 114.1280 },
  STK: { name: "沙頭角", lat: 22.5460, lng: 114.2230 },
  HGP: { name: "皇崗", lat: 22.5210, lng: 114.0750 },
};

export const FERRY_PIERS = {
  central: { name: "中環碼頭", lat: 22.2878, lng: 114.1600 },
  tst: { name: "尖沙咀碼頭", lat: 22.2937, lng: 114.1683 },
  wanChai: { name: "灣仔碼頭", lat: 22.2830, lng: 114.1743 },
  northPoint: { name: "北角碼頭", lat: 22.2922, lng: 114.1990 },
  hungHom: { name: "紅磡碼頭", lat: 22.2980, lng: 114.1855 },
  kowloonCity: { name: "九龍城碼頭", lat: 22.3140, lng: 114.1900 },
  kwunTong: { name: "觀塘碼頭", lat: 22.3130, lng: 114.2200 },
  muiWo: { name: "梅窩碼頭", lat: 22.2655, lng: 114.0025 },
  centralPier: { name: "中環渡輪碼頭", lat: 22.2860, lng: 114.1585 },
  cheungChau: { name: "長洲碼頭", lat: 22.2075, lng: 114.0280 },
  pengChau: { name: "坪洲碼頭", lat: 22.2855, lng: 114.0390 },
  lammaYungShueWan: { name: "榕樹灣碼頭", lat: 22.2260, lng: 114.1130 },
  lammaSokKwuWan: { name: "索罟灣碼頭", lat: 22.2055, lng: 114.1280 },
  discoveryBay: { name: "愉景灣碼頭", lat: 22.2940, lng: 114.0170 },
  tungChung: { name: "東涌碼頭", lat: 22.2870, lng: 113.9420 },
  tsimShaTsuiStar: { name: "尖沙咀天星碼頭", lat: 22.2937, lng: 114.1683 },
};

// Real franchised ferry routes operated by Star Ferry, HKKF and Sun Ferry.
export const FERRY_ROUTES = [
  { id: "star-tst-cen", operator: "天星小輪", from: "tst", to: "central", mins: 9, every: 8, fare: "低" },
  { id: "star-tst-wch", operator: "天星小輪", from: "tst", to: "wanChai", mins: 10, every: 10, fare: "低" },
  { id: "star-hh-wch", operator: "天星小輪", from: "hungHom", to: "wanChai", mins: 10, every: 15, fare: "低" },
  { id: "hkkf-cen-cheung", operator: "新渡輪", from: "centralPier", to: "cheungChau", mins: 55, every: 30, fare: "中" },
  { id: "hkkf-cen-peng", operator: "新渡輪", from: "centralPier", to: "pengChau", mins: 40, every: 45, fare: "中" },
  { id: "hkkf-cen-lamma", operator: "港九小輪", from: "centralPier", to: "lammaYungShueWan", mins: 35, every: 30, fare: "中" },
  { id: "hkkf-cen-sokkwu", operator: "港九小輪", from: "centralPier", to: "lammaSokKwuWan", mins: 40, every: 60, fare: "中" },
  { id: "sun-muiwo-cen", operator: "新渡輪", from: "centralPier", to: "muiWo", mins: 50, every: 30, fare: "中" },
  { id: "sun-tc-muiwo", operator: "新渡輪", from: "tungChung", to: "muiWo", mins: 30, every: 60, fare: "低" },
  { id: "dbay-cen", operator: "愉景灣航運", from: "discoveryBay", to: "centralPier", mins: 30, every: 30, fare: "高" },
  { id: "northpoint-kc", operator: "新渡輪", from: "northPoint", to: "kowloonCity", mins: 12, every: 20, fare: "低" },
  { id: "kwuntong-northpoint", operator: "新渡輪", from: "kwunTong", to: "northPoint", mins: 15, every: 30, fare: "低" },
];

// Approximate real pier coordinates plus which district each pier serves.
export const FERRY_TERMINALS = {  central: { name: "中環碼頭", lat: 22.2878, lng: 114.1600, districtId: "CW" },
  tst: { name: "尖沙咀碼頭", lat: 22.2937, lng: 114.1683, districtId: "YTM" },
  wanChai: { name: "灣仔碼頭", lat: 22.2830, lng: 114.1743, districtId: "WC" },
  northPoint: { name: "北角碼頭", lat: 22.2922, lng: 114.1990, districtId: "EST" },
  hungHom: { name: "紅磡碼頭", lat: 22.2980, lng: 114.1855, districtId: "KC" },
  kowloonCity: { name: "九龍城碼頭", lat: 22.3140, lng: 114.1900, districtId: "KC" },
  kwunTong: { name: "觀塘碼頭", lat: 22.3130, lng: 114.2200, districtId: "KT" },
  muiWo: { name: "梅窩碼頭", lat: 22.2655, lng: 114.0025, districtId: "ILD" },
  centralPier: { name: "中環渡輪碼頭", lat: 22.2860, lng: 114.1585, districtId: "CW" },
  cheungChau: { name: "長洲碼頭", lat: 22.2075, lng: 114.0280, districtId: "ILD" },
  pengChau: { name: "坪洲碼頭", lat: 22.2855, lng: 114.0390, districtId: "ILD" },
  lammaYungShueWan: { name: "榕樹灣碼頭", lat: 22.2260, lng: 114.1130, districtId: "ILD" },
  lammaSokKwuWan: { name: "索罟灣碼頭", lat: 22.2055, lng: 114.1280, districtId: "ILD" },
  discoveryBay: { name: "愉景灣碼頭", lat: 22.2940, lng: 114.0170, districtId: "ILD" },
  tungChung: { name: "東涌碼頭", lat: 22.2870, lng: 113.9420, districtId: "ILD" },
  tsimShaTsuiStar: { name: "尖沙咀天星碼頭", lat: 22.2937, lng: 114.1683, districtId: "YTM" },
};

// 2021 Population Census (Table 6.21) main mode of transport to work, in percent.
// Used to keep the simulated transport mix realistic instead of every agent on the MTR.
export const TRANSPORT_SHARE = {
  mtr: 43.2,
  bus: 25.0,
  walk: 10.5,
  car: 7.1,
  minibus: 5.6,
  companyBus: 2.4,
  lightRail: 1.7,
  taxi: 1.4,
  coach: 0.8,
  ferry: 0.8,
  other: 1.4,
};

// Real Hong Kong bus corridors used for trip labels and vehicle routing.
// Each route lists the districts it serves so we can pick a plausible route for a trip.
export const BUS_ROUTES = [
  { id: "1A", operator: "九巴", from: "尖沙咀碼頭", to: "中秀茂坪", via: ["YTM", "KC", "WTS", "KT"], color: "#e63946" },
  { id: "2A", operator: "九巴", from: "美孚", to: "樂華", via: ["SSP", "KC", "WTS", "KT"], color: "#e63946" },
  { id: "5", operator: "九巴", from: "尖沙咀碼頭", to: "富山邨", via: ["YTM", "KC", "WTS"], color: "#e63946" },
  { id: "6", operator: "九巴", from: "尖沙咀碼頭", to: "荔枝角", via: ["YTM", "SSP"], color: "#e63946" },
  { id: "11", operator: "九巴", from: "鑽石山站", to: "九龍站", via: ["WTS", "KC", "YTM"], color: "#e63946" },
  { id: "42C", operator: "九巴", from: "長亨", to: "藍田站", via: ["KWT", "KC", "KT"], color: "#e63946" },
  { id: "68X", operator: "九巴", from: "洪水橋", to: "佐敦", via: ["YL", "TM", "SSP", "YTM"], color: "#e63946" },
  { id: "74X", operator: "九巴", from: "大埔中心", to: "觀塘碼頭", via: ["TP", "ST", "KT"], color: "#e63946" },
  { id: "960", operator: "九巴", from: "屯門碼頭", to: "灣仔北", via: ["TM", "CW", "WC"], color: "#e63946" },
  { id: "968", operator: "九巴", from: "元朗西", to: "天后", via: ["YL", "CW", "WC", "EST"], color: "#e63946" },
  { id: "A11", operator: "城巴", from: "北角碼頭", to: "機場", via: ["EST", "WC", "CW", "YTM", "ILD"], color: "#ffb703" },
  { id: "E33", operator: "龍運", from: "屯門市中心", to: "機場博覽館", via: ["TM", "ILD"], color: "#8ecae6" },
  { id: "1", operator: "城巴", from: "摩星嶺", to: "跑馬地", via: ["CW", "WC"], color: "#ffb703" },
  { id: "8P", operator: "城巴", from: "小西灣", to: "灣仔北", via: ["EST", "WC"], color: "#ffb703" },
  { id: "72", operator: "城巴", from: "華貴邨", to: "銅鑼灣", via: ["STH", "WC"], color: "#ffb703" },
  { id: "98", operator: "城巴", from: "利東邨", to: "香港仔", via: ["STH"], color: "#ffb703" },
  { id: "269D", operator: "九巴", from: "天水圍市中心", to: "沙田市中心", via: ["YL", "ST"], color: "#e63946" },
  { id: "307", operator: "城巴", from: "上環", to: "大埔中心", via: ["CW", "ST", "TP"], color: "#ffb703" },
];

// Green minibus routes (專線小巴) that feed residential areas into MTR stations.
export const MINIBUS_ROUTES = [
  { id: "44A", operator: "綠色專線小巴", from: "青衣碼頭", to: "葵芳站", via: ["KWT"], color: "#8ac926" },
  { id: "69", operator: "綠色專線小巴", from: "將軍澳站", to: "寶琳", via: ["SK"], color: "#8ac926" },
  { id: "20A", operator: "綠色專線小巴", from: "西貢市中心", to: "彩虹站", via: ["SK", "WTS"], color: "#8ac926" },
  { id: "1", operator: "綠色專線小巴", from: "山頂", to: "中環", via: ["CW"], color: "#8ac926" },
  { id: "10", operator: "綠色專線小巴", from: "數碼港", to: "銅鑼灣", via: ["STH", "WC"], color: "#8ac926" },
  { id: "52", operator: "綠色專線小巴", from: "屯門市中心", to: "元朗市中心", via: ["TM", "YL"], color: "#8ac926" },
  { id: "101M", operator: "綠色專線小巴", from: "將軍澳站", to: "坑口", via: ["SK"], color: "#8ac926" },
];

// Light Rail (輕鐵) lines serving Tuen Mun and Yuen Long, matching the real network.
export const LRT_LINES = [
  { id: "507", from: "屯門碼頭", to: "田景", via: ["TM"], color: "#00a651" },
  { id: "610", from: "屯門碼頭", to: "元朗", via: ["TM", "YL"], color: "#00a651" },
  { id: "614", from: "屯門碼頭", to: "元朗", via: ["TM", "YL"], color: "#00a651" },
];

export const JOURNEY_LABELS = {
  "H1-CH": "紅隧→港島",
  "H1-EH": "紅隧→東區",
  "H2-CH": "東隧→港島",
  "H2-EH": "東隧→東區",
  "H3-CH": "西隧→港島",
  "H3-WH": "西隧→西區",
  "K01-CH": "九龍→紅隧",
  "SJ1-CH": "沙田→九龍",
};

export const EVENTS = [
  { id: "t1", group: "typhoon", label: "一號戒備", typhoon: 1 },
  { id: "t3", group: "typhoon", label: "三號強風", typhoon: 3 },
  { id: "t8", group: "typhoon", label: "八號風球", typhoon: 8 },
  { id: "t9", group: "typhoon", label: "九號烈風", typhoon: 9 },
  { id: "t10", group: "typhoon", label: "十號颶風", typhoon: 10 },
  { id: "rainA", group: "rain", label: "黃雨", rainstorm: 1 },
  { id: "rainR", group: "rain", label: "紅雨", rainstorm: 2 },
  { id: "rainB", group: "rain", label: "黑雨", rainstorm: 3 },
  { id: "mtr", group: "city", label: "港鐵延誤", mtrDelay: true },
  { id: "jam", group: "city", label: "過海塞車", jam: true },
  { id: "concert", group: "fun", label: "啟德演唱會", poi: "kaiTak" },
  { id: "race", group: "fun", label: "沙田賽馬", poi: "shaTinRace" },
  { id: "fireworks", group: "fun", label: "維港煙花", poi: "harbour" },
  { id: "holiday", group: "fun", label: "公眾假期", holiday: true },
];


// Unified realistic speed model (km/h). The same numbers drive both the
// trip-duration estimate and the on-map movement, so a journey can no
// longer be labelled 30 minutes but visually finish in 10.
export const SPEED_KMH = {
  walkMin: 3.5, walkMax: 5.5,
  carUrban: [22, 40], taxiUrban: [22, 40], goodsUrban: [20, 36],
  busMoving: [20, 35], minibus: [25, 45],
  mtrMax: 80, lrtMax: 35, ferry: [15, 30], tram: [10, 20],
  expresswayLimits: [70, 80, 100],
};
// Simulated-agent boarding capacities (each agent represents ~753 real
// people, so only a sample of riders are individual agents).
export const VEHICLE_CAPACITY = {
  mtr: 48, lrt: 20, bus: 14, minibus: 5, ferry: 24, tram: 16, car: 5, taxi: 5, goods: 3,
  fire: 6, police: 5, ambulance: 4,
};
// Real-person vehicle capacities for the estimated passenger load shown
// on the vehicle card: MTR 8-car train, LRT 2-car set, double-deck bus,
// 19-seat green minibus, typical inner-harbour/outlying ferry, tram.
// Maximum carrying capacity (seats + standing at design density unless
// noted). Sources: Transport Department Annual Transport Digest 2025
// fleet tables, MTR/LegCo load-factor papers, Sun Ferry / Star Ferry
// vessel information (see data/capacity-manifest.json).
export const REAL_VEHICLE_CAPACITY = {
  mtr: 2496, lrt: 245, bus: 136, minibus: 19, ferry: 484, tram: 115,
  car: 5, taxi: 5, goods: 2, fire: 6, police: 5, ambulance: 4,
};
export const CAPACITY_BY_TYPE = {
  busDoubleDeck: 136, busSingleDeck: 70, busAirport: 126,
  minibus16: 16, minibus19: 19,
  mtrUrban8: 2496, mtrEastRail9: 2845, mtrTuenMa8: 2620,
  mtrSouthIsland3: 936, mtrDisney4: 720, airportExpress: 790,
  lrtSingle: 245, lrtCoupled: 490, tram: 115, peakTram: 210,
  ferryHarbour: 484, ferryFast: 423, ferryOutlying: 1300,
  ferryKaito: 100, cableCar: 17,
};
export const CAPACITY_DEFINITION = {
  bus: "座位＋企位（領牌載客量）", minibus: "座位（唔准企）",
  mtr: "座位＋企位（設計密度約6人/平方米）", lrt: "座位＋企位（設計密度）",
  ferry: "船隻核定載客量", tram: "座位＋企位", taxi: "座位", car: "座位",
  fire: "消防員編制", police: "警員編制", ambulance: "救護員編制",
};
// Operator liveries (map colours).
export const OPERATOR_COLORS = {
  KMB: "#d22630", "KMB+CTB": "#d22630", LWB: "#f26522", "LWB+CTB": "#f26522",
  CTB: "#ffd200", NLB: "#00a651", GMB: "#8ac926", FERRY: "#22d3ee",
  TRAM: "#007a3d", PTRAM: "#7c3aed", MTR: "#9bd1ff", LRTFeeder: "#00a651",
  XB: "#f59e0b", DB: "#38bdf8", PI: "#a78bfa",
};
// Typical service headways in minutes; peak services run more often.
export const HEADWAY_MINS = {
  mtr: 3.5, lrt: 6, bus: 9, minibus: 7, ferry: 20, tram: 6,
};
// Bus/minibus termini coordinates so scheduled vehicles have real endpoints
// (route.from / route.to are display names, not always resolvable places).
export const TERMINI = {
  "尖沙咀碼頭": { lat: 22.2937, lng: 114.1683 }, "中秀茂坪": { lat: 22.3200, lng: 114.2380 },
  "美孚": { lat: 22.3376, lng: 114.1398 }, "樂華": { lat: 22.3190, lng: 114.2240 },
  "富山邨": { lat: 22.3450, lng: 114.2050 }, "荔枝角": { lat: 22.3374, lng: 114.1481 },
  "鑽石山站": { lat: 22.3400, lng: 114.2016 }, "九龍站": { lat: 22.3049, lng: 114.1615 },
  "長亨": { lat: 22.3510, lng: 114.1070 }, "藍田站": { lat: 22.3068, lng: 114.2332 },
  "洪水橋": { lat: 22.4340, lng: 113.9980 }, "佐敦": { lat: 22.3047, lng: 114.1717 },
  "大埔中心": { lat: 22.4510, lng: 114.1690 }, "觀塘碼頭": { lat: 22.3130, lng: 114.2200 },
  "屯門碼頭": { lat: 22.3720, lng: 113.9660 }, "灣仔北": { lat: 22.2830, lng: 114.1743 },
  "元朗西": { lat: 22.4420, lng: 114.0250 }, "天后": { lat: 22.2824, lng: 114.1917 },
  "北角碼頭": { lat: 22.2922, lng: 114.1990 }, "機場": { lat: 22.3158, lng: 113.9365 },
  "屯門市中心": { lat: 22.3910, lng: 113.9770 }, "機場博覽館": { lat: 22.3210, lng: 113.9420 },
  "摩星嶺": { lat: 22.2760, lng: 114.1240 }, "跑馬地": { lat: 22.2700, lng: 114.1820 },
  "小西灣": { lat: 22.2650, lng: 114.2490 }, "華貴邨": { lat: 22.2520, lng: 114.1420 },
  "銅鑼灣": { lat: 22.2804, lng: 114.1840 }, "利東邨": { lat: 22.2420, lng: 114.1563 },
  "香港仔": { lat: 22.2480, lng: 114.1550 }, "天水圍市中心": { lat: 22.4490, lng: 114.0040 },
  "沙田市中心": { lat: 22.3830, lng: 114.1880 }, "上環": { lat: 22.2866, lng: 114.1500 },
  "青衣碼頭": { lat: 22.3540, lng: 114.1080 }, "葵芳站": { lat: 22.3568, lng: 114.1278 },
  "將軍澳站": { lat: 22.3074, lng: 114.2598 }, "寶琳": { lat: 22.3225, lng: 114.2578 },
  "西貢市中心": { lat: 22.3820, lng: 114.2720 }, "彩虹站": { lat: 22.3348, lng: 114.2090 },
  "山頂": { lat: 22.2759, lng: 114.1455 }, "中環": { lat: 22.2819, lng: 114.1582 },
  "數碼港": { lat: 22.2620, lng: 114.1300 }, "元朗市中心": { lat: 22.4460, lng: 114.0350 },
  "坑口": { lat: 22.3156, lng: 114.2645 },
};
// Light Rail stops (approximate) so LRT vehicles run on rail geometry and
// passengers only count as riding once aboard between stops.
export const LRT_STOPS = {
  "507": [
    { name: "屯門碼頭", lat: 22.3720, lng: 113.9660 }, { name: "美樂", lat: 22.3780, lng: 113.9700 },
    { name: "蝴蝶", lat: 22.3860, lng: 113.9660 }, { name: "屯門", lat: 22.3950, lng: 113.9731 },
    { name: "市中心", lat: 22.3910, lng: 113.9770 }, { name: "安定", lat: 22.3950, lng: 113.9730 },
    { name: "田景", lat: 22.4100, lng: 113.9650 },
  ],
  "610": [
    { name: "屯門碼頭", lat: 22.3720, lng: 113.9660 }, { name: "屯門", lat: 22.3950, lng: 113.9731 },
    { name: "兆康", lat: 22.4110, lng: 113.9780 }, { name: "洪水橋", lat: 22.4340, lng: 113.9980 },
    { name: "天水圍", lat: 22.4482, lng: 114.0046 }, { name: "元朗", lat: 22.4462, lng: 114.0349 },
  ],
  "614": [
    { name: "屯門碼頭", lat: 22.3720, lng: 113.9660 }, { name: "屯門", lat: 22.3950, lng: 113.9731 },
    { name: "兆康", lat: 22.4110, lng: 113.9780 }, { name: "天水圍", lat: 22.4482, lng: 114.0046 },
    { name: "元朗", lat: 22.4462, lng: 114.0349 },
  ],
};
// Taxi stands / hotspots: vacant taxis cruise between these with a purpose
// instead of ownerless decoration traffic.
export const TAXI_STANDS = [
  { name: "中環站的士站", lat: 22.2819, lng: 114.1582 }, { name: "尖沙咀碼頭的士站", lat: 22.2937, lng: 114.1683 },
  { name: "旺角站的士站", lat: 22.3193, lng: 114.1694 }, { name: "銅鑼灣的士站", lat: 22.2804, lng: 114.1840 },
  { name: "沙田站的士站", lat: 22.3826, lng: 114.1878 }, { name: "荃灣站的士站", lat: 22.3736, lng: 114.1178 },
  { name: "屯門站的士站", lat: 22.3950, lng: 113.9731 }, { name: "元朗站的士站", lat: 22.4462, lng: 114.0349 },
  { name: "觀塘站的士站", lat: 22.3122, lng: 114.2265 }, { name: "機場的士站", lat: 22.3158, lng: 113.9365 },
  { name: "將軍澳站的士站", lat: 22.3074, lng: 114.2598 }, { name: "大埔墟站的士站", lat: 22.4445, lng: 114.1706 },
];

export const STATION_LIST = Object.entries(STATIONS).map(([id, s]) => ({ id, ...s }));

// Occupation -> workplace place types (registry types). Workplace is a
// real place of the right type/district; open data does not provide
// employer-employee matches and none is claimed. Calibrated against
// Census 2021 / GHS industry mix and employment-by-district data; see
// data/open-data-manifest.json (jobs) and README.
export const WORKPLACE_TYPES = {
  primary: ["primary_school", "special_school"],
  secondary: ["secondary_school", "special_school"],
  university: ["university", "college"],
  school: ["primary_school", "secondary_school", "kindergarten", "special_school", "university", "college"],
  hospital: ["hospital", "clinic", "elderly_care"],
  retail: ["mall", "market", "supermarket", "shop"],
  catering: ["restaurant", "cafe", "bar", "hotel", "mall"],
  hotel: ["hotel"],
  office: ["office", "commercial_building"],
  finance: ["office", "commercial_building"],
  civil: ["government", "office", "commercial_building"],
  it: ["office", "commercial_building", "industrial_building"],
  construction: ["industrial_building", "warehouse", "commercial_building", "other_building"],
  transport: ["warehouse", "transport_hub", "industrial_building", "pier"],
  gig: ["restaurant", "shop", "warehouse", "mall"],
  cleaning: ["commercial_building", "mall", "office", "hospital", "school", "transport_hub"],
  security: ["commercial_building", "mall", "office", "hospital", "government", "transport_hub"],
  night: ["hospital", "hotel", "transport_hub", "warehouse", "commercial_building"],
  industrial: ["industrial_building", "warehouse", "commercial_building"],
  // Job-title workplace keys (finer than role keys): a nurse works at
  // a hospital/clinic, a kindergarten teacher at a kindergarten, a
  // market vendor at a market, police/fire at their stations.
  kindergarten: ["kindergarten", "childcare"],
  special_school: ["special_school", "primary_school", "secondary_school"],
  clinic: ["clinic", "hospital"],
  pharmacy: ["pharmacy", "shop"],
  market: ["market", "supermarket"],
  supermarket: ["supermarket", "market", "mall"],
  mall: ["mall", "shop"],
  cafe: ["cafe", "restaurant"],
  bar: ["bar", "restaurant", "hotel"],
  police: ["police", "government"],
  fire: ["fire_station"],
  library: ["library", "community"],
  sports: ["sports", "park", "community"],
  government: ["government", "office"],
  social: ["community", "elderly_care", "government", "clinic"],
  salon: ["service", "shop", "mall"],
  gym: ["sports", "mall", "commercial_building"],
  depot: ["transport_hub", "warehouse", "parking"],
  warehouse: ["warehouse", "industrial_building"],
  pier: ["pier", "transport_hub"],
  airport: ["transport_hub"],
  elderly: ["elderly_care", "hospital", "clinic"],
  parking: ["parking", "transport_hub", "commercial_building"],
  disney: ["attraction"],
  oceanpark: ["attraction"],
};

// Tourist markets: HKTB/C&SD 2025 arrivals 49.89M (overnight 46.5%,
// same-day 53.5%, overnight LOS 3.1 nights) -> ~270k visitors present
// on a typical day. Shares below are 2025 market shares; overnightShare
// and los are calibrated estimates by market distance (manifest:
// data/tourist-manifest.json). Name pools are common names per market.
export const TOURIST_MARKETS = [
  { id: "mainland", label: "中國內地", share: 75.83, overnight: 0.42, los: 2.9, arrival: "border",
    family: ["王","李","張","劉","陳","楊","黃","周","吳","徐","孫","胡","朱","高","林","何","郭","馬","羅","梁"],
    givenM: ["偉","強","磊","軍","洋","勇","傑","濤","明","超","雪峰","建國","子豪","浩宇","宇軒"],
    givenF: ["娜","靜","敏","麗","艷","娟","濤","明","雪","婷婷","子涵","雨桐","欣怡","梓涵","一諾"] },
  { id: "taiwan", label: "台灣", share: 3.16, overnight: 0.72, los: 3.2, arrival: "airport",
    family: ["陳","林","黃","張","李","王","吳","劉","蔡","楊"],
    givenM: ["志明","俊傑","建宏","家豪","宗翰","冠廷","柏翰","彥廷"],
    givenF: ["淑芬","美玲","雅婷","怡君","佳穎","欣怡","詩涵","怡萱"] },
  { id: "philippines", label: "菲律賓", share: 2.70, overnight: 0.85, los: 4.5, arrival: "airport",
    family: ["Santos","Reyes","Cruz","Bautista","Ocampo","Garcia","Mendoza","Torres"],
    givenM: ["Jose","Juan","Mark","John","Michael","Carlo"],
    givenF: ["Maria","Ana","Rosa","Grace","Angel","Kristine"] },
  { id: "macao", label: "澳門", share: 2.37, overnight: 0.35, los: 1.8, arrival: "sea",
    family: ["陳","李","黃","梁","何","吳","鄭","林"],
    givenM: ["志強","家豪","俊傑","偉倫"], givenF: ["嘉欣","詠詩","曉彤","芷晴"] },
  { id: "usa", label: "美國", share: 2.06, overnight: 0.92, los: 4.8, arrival: "airport",
    family: ["Smith","Johnson","Brown","Taylor","Miller","Davis","Garcia","Wilson"],
    givenM: ["James","Michael","David","John","Robert","Daniel"],
    givenF: ["Mary","Jennifer","Sarah","Emily","Jessica","Ashley"] },
  { id: "korea", label: "南韓", share: 1.93, overnight: 0.88, los: 3.4, arrival: "airport",
    family: ["김","이","박","최","정","강","조","윤"],
    givenM: ["민준","서준","도윤","예준","시우","하준"],
    givenF: ["서연","서윤","지우","하윤","민서","지아"] },
  { id: "japan", label: "日本", share: 1.49, overnight: 0.90, los: 3.0, arrival: "airport",
    family: ["佐藤","鈴木","高橋","田中","伊藤","渡辺","山本","中村"],
    givenM: ["翔太","蓮","湊","大翔","陽翔","悠真"],
    givenF: ["陽菜","凛","澪","結菜","葵","さくら"] },
  { id: "thailand", label: "泰國", share: 1.12, overnight: 0.88, los: 4.2, arrival: "airport",
    family: ["Srisai","Saetang","Chaiyarat","Wongsa","Phromma"],
    givenM: ["Somchai","Anan","Kittisak","Nattapong"],
    givenF: ["Somsri","Malee","Niran","Ploy"] },
  { id: "singapore", label: "新加坡", share: 0.94, overnight: 0.90, los: 3.8, arrival: "airport",
    family: ["Tan","Lim","Lee","Ng","Ong","Wong","Goh","Chan"],
    givenM: ["Wei Jie","Jun Kai","Marcus","Daniel"],
    givenF: ["Hui Min","Jia Ying","Rachel","Sarah"] },
  { id: "australia", label: "澳洲", share: 0.94, overnight: 0.93, los: 5.2, arrival: "airport",
    family: ["Smith","Jones","Williams","Brown","Wilson","Taylor"],
    givenM: ["Jack","Oliver","Noah","William"], givenF: ["Charlotte","Olivia","Amelia","Isla"] },
  { id: "malaysia", label: "馬來西亞", share: 0.86, overnight: 0.88, los: 4.0, arrival: "airport",
    family: ["Ahmad","Mohamed","Abdullah","Tan","Lim","Wong"],
    givenM: ["Ahmad","Muhammad","Wei Lun","Jun Hao"],
    givenF: ["Siti","Nurul","Mei Ling","Jia Yi"] },
  { id: "india", label: "印度", share: 0.84, overnight: 0.92, los: 5.0, arrival: "airport",
    family: ["Sharma","Verma","Patel","Kumar","Singh","Gupta"],
    givenM: ["Arjun","Rohan","Aditya","Vikram"], givenF: ["Priya","Ananya","Kavya","Meera"] },
  { id: "indonesia", label: "印尼", share: 0.76, overnight: 0.88, los: 4.4, arrival: "airport",
    family: ["Santoso","Wijaya","Kusuma","Pratama","Saputra"],
    givenM: ["Budi","Agus","Rizky","Dimas"], givenF: ["Sari","Dewi","Putri","Ayu"] },
  { id: "canada", label: "加拿大", share: 0.73, overnight: 0.93, los: 5.4, arrival: "airport",
    family: ["Smith","Brown","Tremblay","Martin","Roy","Wilson"],
    givenM: ["Liam","Noah","Oliver","Lucas"], givenF: ["Olivia","Emma","Charlotte","Amelia"] },
  { id: "uk", label: "英國", share: 0.68, overnight: 0.93, los: 5.6, arrival: "airport",
    family: ["Smith","Jones","Taylor","Brown","Williams","Wilson"],
    givenM: ["Oliver","George","Harry","Jack"], givenF: ["Olivia","Amelia","Isla","Ava"] },
  { id: "europe", label: "歐洲其他", share: 2.74, overnight: 0.92, los: 5.0, arrival: "airport",
    family: ["Müller","Schmidt","Dubois","Moreau","Rossi","Russo","Garcia","Fernandez"],
    givenM: ["Lukas","Felix","Lucas","Hugo","Matteo","Alejandro"],
    givenF: ["Emma","Mia","Jade","Chloé","Sofia","Lucia"] },
  { id: "other", label: "其他地區", share: 1.89, overnight: 0.85, los: 4.5, arrival: "airport",
    family: ["Ali","Khan","Nguyen","Tran","Silva","Santos"],
    givenM: ["Omar","Yusuf","Minh","Lucas"], givenF: ["Fatima","Layla","Linh","Maria"] },
];

// Sightseeing circuits with opening hours and popularity weights
// (HKTB attraction attendance patterns; see tourist manifest).
export const ATTRACTIONS = [
  { name: "山頂", lat: 22.2759, lng: 114.1455, open: 7, close: 24, weight: 10, kind: "sight" },
  { name: "尖沙咀海旁星光大道", lat: 22.2948, lng: 114.1718, open: 0, close: 24, weight: 10, kind: "sight" },
  { name: "旺角女人街", lat: 22.3170, lng: 114.1705, open: 12, close: 23, weight: 8, kind: "shop" },
  { name: "廟街夜市", lat: 22.3095, lng: 114.1700, open: 14, close: 24, weight: 7, kind: "shop" },
  { name: "香港迪士尼樂園", lat: 22.3130, lng: 114.0410, open: 10, close: 21, weight: 8, kind: "theme", dwell: 6 },
  { name: "海洋公園", lat: 22.2467, lng: 114.1756, open: 10, close: 19, weight: 7, kind: "theme", dwell: 6 },
  { name: "昂坪天壇大佛", lat: 22.2539, lng: 113.9050, open: 10, close: 18, weight: 6, kind: "sight" },
  { name: "大澳", lat: 22.2520, lng: 113.8620, open: 9, close: 18, weight: 4, kind: "sight" },
  { name: "中環上環文物徑", lat: 22.2840, lng: 114.1500, open: 9, close: 21, weight: 6, kind: "sight" },
  { name: "西九文化區", lat: 22.3030, lng: 114.1600, open: 10, close: 22, weight: 6, kind: "museum" },
  { name: "銅鑼灣購物區", lat: 22.2804, lng: 114.1840, open: 10, close: 23, weight: 8, kind: "shop" },
  { name: "長洲", lat: 22.2080, lng: 114.0280, open: 8, close: 22, weight: 4, kind: "island", dwell: 5 },
  { name: "南丫島榕樹灣", lat: 22.2250, lng: 114.1100, open: 8, close: 22, weight: 3, kind: "island", dwell: 5 },
  { name: "大館", lat: 22.2815, lng: 114.1540, open: 11, close: 23, weight: 5, kind: "museum" },
  { name: "香港故宮文化博物館", lat: 22.3010, lng: 114.1585, open: 10, close: 18, weight: 5, kind: "museum" },
  { name: "蘭桂坊", lat: 22.2808, lng: 114.1556, open: 17, close: 24, weight: 5, kind: "night" },
];

// Event venues (capacity from venue operators; see
// data/events-manifest.json). Representative templates only — no
// fabricated named concerts/artists.
export const EVENT_VENUES = [
  { id: "kaiTakStadium", name: "啟德體育園主場館", lat: 22.3225, lng: 114.2035, capacity: 50000, station: "啟德站" },
  { id: "kaiTakArena", name: "啟德體藝館", lat: 22.3250, lng: 114.2000, capacity: 10000, station: "啟德站" },
  { id: "coliseum", name: "香港體育館（紅館）", lat: 22.3015, lng: 114.1820, capacity: 12500, station: "紅磡站" },
  { id: "awe", name: "亞洲國際博覽館", lat: 22.3215, lng: 113.9410, capacity: 14000, station: "博覽館站" },
  { id: "hkcec", name: "香港會議展覽中心", lat: 22.2830, lng: 114.1730, capacity: 8000, station: "會展站" },
  { id: "hkStadium", name: "香港大球場", lat: 22.2725, lng: 114.1885, capacity: 40000, station: "銅鑼灣站" },
  { id: "qeStadium", name: "伊利沙伯體育館", lat: 22.2745, lng: 114.1805, capacity: 3500, station: "灣仔站" },
  { id: "westK", name: "西九文化區", lat: 22.3030, lng: 114.1600, capacity: 10000, station: "九龍站" },
  { id: "centralHarbourfront", name: "中環海濱活動空間", lat: 22.2865, lng: 114.1625, capacity: 30000, station: "中環站" },
  { id: "happyValley", name: "跑馬地馬場", lat: 22.2695, lng: 114.1815, capacity: 55000, station: "銅鑼灣站" },
  { id: "shaTinRace", name: "沙田馬場", lat: 22.4006, lng: 114.2035, capacity: 80000, station: "馬場站" },
  { id: "harbour", name: "維多利亞港海旁", lat: 22.2948, lng: 114.1718, capacity: 300000, station: "尖沙咀站" },
  { id: "victoriaPark", name: "維多利亞公園", lat: 22.2820, lng: 114.1885, capacity: 30000, station: "天后站" },
];

// Everyday micro-action labels (engine subActivityFor pools).
// Canonical key is the written-Cantonese label; zh-CN/en shown on
// the citizen card and live list. Unmapped labels fall back to zh-HK.
export const SUB_ACTION_LABELS = {
  "上補習班": ["上补习班", "at tutoring class"], "做補習功課": ["做补习功课", "doing tutoring homework"],
  "等家長接放學": ["等家长接放学", "waiting to be picked up"], "校門等小朋友放學": ["校门等小朋友放学", "waiting at the school gate"],
  "行夜市": ["逛夜市", "browsing the night market"], "排隊買串燒": ["排队买串烧", "queuing for skewers"],
  "食宵夜小食": ["吃宵夜小食", "having supper snacks"], "睇檔口熱鬧": ["看档口热闹", "watching the stalls"],
  "等除夕倒數": ["等除夕倒数", "waiting for the countdown"], "影維港夜景": ["拍维港夜景", "photographing the harbour night view"],
  "同朋友等煙花": ["和朋友等烟花", "waiting for fireworks with friends"], "凌晨落貨": ["凌晨卸货", "dawn deliveries"],
  "開檔準備": ["开档准备", "setting up the stall"], "搬食材入街市": ["搬食材入街市", "carrying produce into the market"],
  "街市排隊買餸": ["街市排队买菜", "queuing at the wet market"], "茶餐廳排隊等位": ["茶餐厅排队等位", "queuing for a cha chaan teng seat"],
  "落雨轉去室內避雨": ["下雨转去室内避雨", "heading indoors from the rain"],
  "等車": ["等车", "waiting for transport"], "排隊等車": ["排队等车", "queueing for transport"],
  "睇班次顯示屏": ["看班次显示屏", "checking the departure board"], "碌手機等車": ["刷手机等车", "on their phone waiting"],
  "企喺站牌隔籬等車": ["站在站牌旁等车", "waiting by the stop sign"], "乘車中": ["乘车中", "on board"],
  "碌手機": ["刷手机", "scrolling on their phone"], "聽歌": ["听歌", "listening to music"],
  "望住窗外": ["望着窗外", "looking out the window"], "瞓一陣": ["睡一会儿", "having a nap"],
  "讓座俾長者": ["让座给长者", "giving up their seat"], "捉實扶手": ["扶稳扶手", "holding the handrail"],
  "揸緊車": ["开着车", "driving"], "等燈位": ["等红绿灯", "waiting at the lights"],
  "跟住車流慢慢行": ["跟着车流慢慢走", "creeping along in traffic"], "擔住遮行": ["撑着伞走", "walking with an umbrella"],
  "避開水氹行": ["避开水洼走", "dodging puddles"], "行簷篷底": ["走屋檐下", "walking under cover"],
  "步行中": ["步行中", "walking"], "急步行": ["快步走", "walking briskly"],
  "邊行邊碌手機": ["边走边刷手机", "walking while on their phone"], "聽住歌行": ["听着歌走", "walking with music on"],
  "拎住外賣行": ["拿着外卖走", "carrying takeaway"], "推住買餸車行": ["推着买菜车走", "pushing a shopping trolley"],
  "晾衫": ["晾衣服", "hanging laundry"], "煲水沖茶": ["烧水泡茶", "making tea"],
  "做伸展運動": ["做伸展运动", "stretching"], "同屋企人傾偈": ["和家人聊天", "chatting with family"],
  "網購碌手機": ["网购刷手机", "online shopping"], "聽收音機": ["听收音机", "listening to the radio"],
  "陪小朋友做功課": ["陪小朋友做功课", "helping the kids with homework"], "摺衫": ["叠衣服", "folding clothes"],
  "抹窗": ["擦窗", "cleaning windows"], "吸塵拖地": ["吸尘拖地", "vacuuming and mopping"],
  "買餸返嚟執雪櫃": ["买菜回来整理冰箱", "unpacking groceries"],
  "食菠蘿包飲奶茶": ["吃菠萝包喝奶茶", "pineapple bun and milk tea"], "食粥配油炸鬼": ["吃粥配油条", "congee and fried dough"],
  "買外賣早餐": ["买外卖早餐", "grabbing takeaway breakfast"], "同同事食晏": ["和同事吃午饭", "lunch with colleagues"],
  "食兩餸飯": ["吃两餸饭", "two-dish rice lunch"], "買外賣返公司食": ["买外卖回公司吃", "takeaway back to the office"],
  "食大排檔": ["吃大排档", "dai pai dong dinner"], "食糖水": ["吃糖水", "having dessert soup"],
  "宵夜食串燒": ["宵夜吃串烧", "late-night skewers"], "備課": ["备课", "preparing lessons"],
  "睇住學生小息": ["看着学生课间休息", "supervising recess"], "同家長傾電話": ["和家长通电话", "calling a parent"],
  "派藥": ["派药", "dispensing medicine"], "寫病歷": ["写病历", "writing case notes"],
  "安撫病人家屬": ["安抚病人家属", "comforting a patient's family"], "趕報告": ["赶报告", "rushing a report"],
  "同客開視像會議": ["和客户开视频会议", "video call with a client"], "茶水間沖咖啡": ["茶水间冲咖啡", "coffee in the pantry"],
  "覆訊息": ["回消息", "replying to messages"], "整理文件": ["整理文件", "sorting documents"],
  "食小食部": ["吃小卖部", "snacks from the tuck shop"], "圖書館借書": ["图书馆借书", "borrowing library books"],
  "課外活動": ["课外活动", "extracurricular activity"], "同同學傾專題研習": ["和同学讨论project", "discussing coursework"],
  "趕功課": ["赶功课", "rushing coursework"], "同同學討論": ["和同学讨论", "discussing with classmates"],
  "食飯堂": ["吃食堂", "eating at the canteen"], "格價": ["比价", "comparing prices"],
  "排隊俾錢": ["排队付款", "queueing to pay"], "試衫": ["试衣服", "trying on clothes"],
  "買餸煮晚飯": ["买菜煮晚饭", "groceries for dinner"], "藥房買嘢": ["药房买东西", "at the pharmacy"],
  "海旁散步": ["海旁散步", "harbourfront stroll"], "影相打卡": ["拍照打卡", "taking photos"],
  "行市集": ["逛市集", "browsing a market"], "同朋友飲咖啡": ["和朋友喝咖啡", "coffee with friends"],
  "夾公仔": ["夹娃娃", "claw machine"], "跑步": ["跑步", "running"], "踩單車": ["骑单车", "cycling"],
  "打羽毛球": ["打羽毛球", "badminton"], "拉筋熱身": ["拉筋热身", "warming up"],
  "等叫籌": ["等叫号", "waiting to be called"], "量血壓": ["量血压", "checking blood pressure"],
  "陪屋企人覆診": ["陪家人复诊", "accompanying family to a check-up"], "睇波": ["看球赛", "watching the match"],
  "同朋友傾偈": ["和朋友聊天", "chatting with friends"], "食串燒飲啤酒": ["吃串烧喝啤酒", "skewers and beer"],
  "影相": ["拍照", "taking photos"], "排隊入場": ["排队入场", "queueing to get in"], "買手信": ["买手信", "buying souvenirs"],
  "招呼客人": ["招呼客人", "serving customers"], "上架補貨": ["上架补货", "restocking shelves"],
  "收銀": ["收银", "at the till"], "整理貨架": ["整理货架", "tidying shelves"],
  "落單": ["下单", "taking orders"], "傳菜": ["传菜", "serving dishes"], "沖奶茶": ["冲奶茶", "making milk tea"],
  "收枱抹枱": ["收桌擦桌", "clearing tables"], "廚房備料": ["厨房备料", "prepping in the kitchen"],
  "量度開線": ["量度开线", "measuring and marking"], "搬物料": ["搬物料", "moving materials"],
  "掃街": ["扫街", "sweeping the street"], "倒垃圾": ["倒垃圾", "emptying bins"],
  "抹欄杆": ["擦栏杆", "wiping railings"], "清洗街道": ["清洗街道", "washing the street"],
};
export function subActionLabel(text, lang = "zh-HK") {
  if (!text || lang === "zh-HK") return text || "";
  const pair = SUB_ACTION_LABELS[text];
  if (!pair) return text;
  return lang === "zh-CN" ? pair[0] : pair[1];
}
