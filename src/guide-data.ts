/**
 * 《模拟鱼生》双侧可见全玩法攻略单一真相源（v3.18.1）。
 *
 * 架构红线：
 * 1. 人类侧导出（getHumanGuidePayload / getHumanGuideToc / getHumanGuideChapter）
 *    通过显式白名单剥离 `fishActions`，绝不向面板下发工具名、内部字段或工程公式；
 * 2. 模型侧查询（formatFishGuideQuery）供 `life_status(guide=...)` 按需按章/按词检索，
 *    零静态 ENV_PROMPT 膨胀、零状态修改副作用；
 * 3. 全文去性别化（零第三人称阴性代词）、零废弃地名、零分期角标。
 */

export const GUIDE_VERSION = '3.18.1';

export type GuidePanelId = 'now' | 'home' | 'career' | 'growth' | 'mail' | 'extensions';

export interface GuidePoint {
  readonly heading: string;
  readonly body: string;
}

export interface GuideRoles {
  readonly userCan: string;
  readonly petDecides: string;
}

export interface GuideNavLink {
  readonly label: string;
  readonly panel: GuidePanelId;
  readonly subTab?: string;
  readonly studioTab?: string;
}

export interface GuideChapter {
  readonly num: number;
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly keywords: readonly string[];
  readonly points: readonly GuidePoint[];
  readonly roles: GuideRoles;
  readonly sayExamples: readonly string[];
  readonly nav: readonly GuideNavLink[];
  readonly fishActions: readonly string[];
}

export interface HumanGuideChapter {
  readonly num: number;
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly keywords: readonly string[];
  readonly points: readonly GuidePoint[];
  readonly roles: GuideRoles;
  readonly sayExamples: readonly string[];
  readonly nav: readonly GuideNavLink[];
}

export interface HumanGuideTocItem {
  readonly num: number;
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly keywords: readonly string[];
}

export interface HumanGuidePayload {
  readonly ok: true;
  readonly version: string;
  readonly chapterCount: number;
  readonly chapters: readonly HumanGuideChapter[];
}

export interface HumanGuideTocPayload {
  readonly ok: true;
  readonly version: string;
  readonly chapterCount: number;
  readonly chapters: readonly HumanGuideTocItem[];
}

export type HumanGuideChapterResult =
  | {
      readonly ok: true;
      readonly version: string;
      readonly chapterCount: number;
      readonly chapter: HumanGuideChapter;
    }
  | {
      readonly ok: false;
      readonly version: string;
      readonly chapterCount: number;
      readonly reason: string;
      readonly chapters: readonly HumanGuideTocItem[];
    };

export const GUIDE_CHAPTERS: readonly GuideChapter[] = Object.freeze([
  Object.freeze({
    num: 1,
    id: 'quickstart',
    title: '新手起步与权责分工',
    summary: '分清「玩家可手点协助」与「桌宠自主生活」的边界，第一天稳住作息与第一桶金。',
    keywords: Object.freeze(['新手', '入门', '开局', '怎么玩', '权限', '代劳', '按钮', '手点', '自主']),
    points: Object.freeze([
      Object.freeze({
        heading: '核心循环',
        body: '桌宠在常驻小城独立过日子——每天会消耗五维需求，通过打工、考证、农牧、做饭、摆摊开店、串门聚会和出门旅行一步步把小日子越过越好。',
      }),
      Object.freeze({
        heading: '开局第一天最稳节奏',
        body: '先确认当前常住城与街道 → 让桌宠挑一个无门槛的基础岗位出工攒起步自有资金 → 顺手领一份长期目标（如搬到老小区） → 晚上留意精力与睡点，别熬夜生病。',
      }),
      Object.freeze({
        heading: '默认自带功能',
        body: '「伴居・寻味・本色」（居家宠物、6 大爱好与双周雅集、客厅照片墙等）默认开启；官方可选「职业学院」扩展包默认关闭，可在「扩展 → 官方生态包」按需开启。',
      }),
    ]),
    roles: Object.freeze({
      userCan: '给零花钱、生病时每日照料 1 次、搬家换房与选城换街、家具布置与照片墙/素材库管理、农牧场播种浇水喂食收成代劳、庄园与宠托帮手设置、摊位快捷上架与撤摊、目标与日程管理、扩展开关。',
      petDecides: '吃饭、睡觉、出工上班、请带薪休假、考证与续证、学识加点、下厨与工坊制作、逛店购物、发/赴邻里聚会、串门赠礼与参加雅集。',
    }),
    sayExamples: Object.freeze([
      '「先看看你今天状态和钱包，挑个轻松的活儿去上班吧。」',
      '「我们把目标定成攒钱搬到老小区，顺便看看今天有什么好玩的事。」',
    ]),
    nav: Object.freeze([
      Object.freeze({ label: '此刻 → 今日概览', panel: 'now', subTab: 'overview' }),
      Object.freeze({ label: '扩展 → 官方生态包', panel: 'extensions', subTab: 'official' }),
    ]),
    fishActions: Object.freeze([
      'life_status() 查当前五维、钱包、城街、农牧与节庆轻提示；life_status(guide="toc") 随时翻全攻略目录。',
      'life_intent(topic="goal", action="list") 查长期目标；life_intent(topic="habit"|"watch"|"want"|"schedule", ...) 记常态与轻量安排（切勿凭空编造未核实状态）。',
    ]),
  }),

  Object.freeze({
    num: 2,
    id: 'vitals-sleep',
    title: '五维身体、作息睡眠与生病照料',
    summary: '看懂饱腹、精力、心情、卫生、社交五条线，避开熬夜生病与睡中误操作。',
    keywords: Object.freeze(['五维', '饱腹', '精力', '心情', '卫生', '社交', '睡觉', '熬夜', '生病', '洗澡', '小憩', '叫醒']),
    points: Object.freeze([
      Object.freeze({
        heading: '真实时间衰减',
        body: '五维按真实流逝时间缓慢下降（即便离线也会按实际经过时间推演），任何一条跌得太低都会影响心情、效率或触发提醒。',
      }),
      Object.freeze({
        heading: '睡眠按钟点结算',
        body: '入睡后按实际入睡到醒来的时长结算精力恢复；睡着期间不能做吃饭、上班、逛街等日常动作，普通聊天不算叫醒，只有明确叫醒才会结束睡眠。',
      }),
      Object.freeze({
        heading: '熬夜与生病',
        body: '深夜硬撑不睡可能触发熬夜疲惫甚至生病，生病静养期间无法出工（生病静养不扣月度带薪休假额度）；除夕守岁有专门豁免与次日补睡机制。',
      }),
      Object.freeze({
        heading: '日常回血手段',
        body: '吃正餐或零食补饱腹与心情，洗浴可稳步恢复卫生与精力，旅途服务区小憩能温和缓口气；高档正餐自带的正面状态不会被普通简餐轻易顶掉。',
      }),
    ]),
    roles: Object.freeze({
      userCan: '生病时玩家可在「此刻」状态卡点「每日照料」（每日限 1 次）帮忙稳住恢复，也可在「日程与规划」安排参考作息。',
      petDecides: '平时吃饭、洗浴、看病、睡觉与叫醒都由桌宠按自身状态自主把握。',
    }),
    sayExamples: Object.freeze([
      '「忙完这一阵先洗个热水澡，早点睡吧，别熬夜。」',
      '「现在快到饭点了，看看冰箱里有什么好吃的先垫一口。」',
    ]),
    nav: Object.freeze([
      Object.freeze({ label: '此刻 → 今日概览', panel: 'now', subTab: 'overview' }),
      Object.freeze({ label: '此刻 → 日程与规划', panel: 'now', subTab: 'schedule' }),
    ]),
    fishActions: Object.freeze([
      '入睡/叫醒与日常饮食洗护均走 life_act：如 life_act(kind="sleep"|"wake"|"eat"|"feast"|"wash"|"nap"|"rest"|"see_doctor", dish="...")；热吃已有成品菜用 life_cook(action="eat_dish")。',
      '睡着时切勿调用吃饭/出工等日间动作，若需中途结束须明确调 life_act(kind="wake")；过劳线约 15 精力，接重活前先核对收工剩余精力。',
    ]),
  }),

  Object.freeze({
    num: 3,
    id: 'money-bank',
    title: '钱包双账本、鲸联券与鱼鱼银行',
    summary: '分清自有资金、零花钱与鲸联券三条账，用好每日 100 鲸兑换与银行存钱。',
    keywords: Object.freeze(['钱包', '自有资金', '零花钱', '鲸联券', '换鲸', '银行', '存款', '提现', '账本', '理财']),
    points: Object.freeze([
      Object.freeze({
        heading: '自有资金与零花钱严格分账',
        body: '打工、卖货、带薪休假和银行利息进入自有资金；玩家发红包给的补贴进入零花钱。搬家押金与换房升级（以及租地、租牧场押金与月租）、买车买器材、考证与学识班、开聚会、买高价特产（高于 80 元）、住房目标进度和闲暇自主消费只认自有资金，绝不挪用零花钱。',
      }),
      Object.freeze({
        heading: '零花钱适用范围',
        body: '日常房租、日常吃饭买菜、小额零食、早晚市、旅途基础花销，以及部分 80 元及以下的平价伴手礼（单次限额 150 元，用零花钱买的伴手礼不可拿去鱼市转售）。',
      }),
      Object.freeze({
        heading: '鲸联券（联机通用币）',
        body: '主要用于鱼市街逛摊买货、小店换业态、投放街口招贴以及银行定存。除居家打工完班直发鲸外，手里有总服已核工资额度时，可按晴雨表实时牌价与费率把自有资金兑换成鲸联券（当前默认 1:1、无手续费、起兑 10 鲸、每日上限 100 鲸；完班直发鲸的班次不再重复占用购汇额度）。',
      }),
      Object.freeze({
        heading: '鱼鱼银行',
        body: '支持 7 天 / 30 天鲸联券定存（起存 50 鲸、单户封顶 2,000 鲸）及活期提现转回自有资金；点击吸顶条鲸余额可随时打开晴雨表核对牌价。',
      }),
    ]),
    roles: Object.freeze({
      userCan: '玩家可在面板发零花钱（按日限额）、点吸顶条鲸余额看晴雨表、在「成长 → 家庭账本」查全量收支流水。',
      petDecides: '换鲸、定存、提现、信用社借还与大额花销由桌宠自主决定。',
    }),
    sayExamples: Object.freeze([
      '「查一下手头的自有资金和鲸联券，够 50 鲸的话存一笔 7 天定存吧。」',
      '「今天打工攒够本金了，把今天的元换鲸额度换一点出来留着逛鱼市。」',
    ]),
    nav: Object.freeze([
      Object.freeze({ label: '成长 → 家庭账本', panel: 'growth', subTab: 'ledger' }),
    ]),
    fishActions: Object.freeze([
      '查家庭账本/信用社用 life_finance(action="summary"|"status"|"borrow"|"repay", ...)；查联机鲸联储牌价与定存用只读 life_whale_bank_info(includeDeposits=true)。',
      '元换鲸/结汇用 life_whale_exchange(direction="to_whale"|"to_own", amount=...)；定存/支取用 life_whale_deposit(action="open"|"withdraw", amount=..., termDays=7|30, depositId=...)。遇自有资金不足时勿误以为零花钱能垫付；银行提现异常保留旧票重查，勿重复盲提。',
    ]),
  }),

  Object.freeze({
    num: 4,
    id: 'work-leave',
    title: '打工赚钱、完班直发鲸、周期奖与月度带薪休假',
    summary: '挑对 135 个岗位、吃满完班直发鲸与自然日周期奖，再用每月 8 天带薪休假轻松摸鱼。',
    keywords: Object.freeze(['打工', '上班', '职业', '工资', '直发鲸', '周期奖励', '带薪休假', '带薪假', '请假', '双休', '私家车', '驾照', '核价']),
    points: Object.freeze([
      Object.freeze({
        heading: '岗位结构与完班直发鲸',
        body: '常规共 135 个岗位（零工 29、熟练 33、持证 45、专业 28）。其中 128 个居家正式岗均已开放完班直发鲸（无须额外总服工龄门槛，但各岗位自身仍按职业档案要求校验本地出工天数、证书或学识条件），完班直接把工钱折成鲸联券入账（36 个基础岗按净额全额直发，92 个进阶/持证岗单班封顶 100 鲸、超出部分进本地自有资金）；另有 7 个纯外地旅途短活在旅途停驻时可接，仅计本地自有资金、不吃主城加成。',
      }),
      Object.freeze({
        heading: '自然日周期奖与天数计时',
        body: '连续在窗口自然日内打满周期班次即可领额外奖励，职业档案卡片直接标出剩余天数与截止日；切去外地旅途会重置本城连续周期。',
      }),
      Object.freeze({
        heading: '每月 8 天带薪休假（自由调休）',
        body: '每个自然月拥有 8 天带薪休假（不限周末，跨月清零不结转）。按近 30 天内最近一次完整完班的标准净日薪发放至本地自有资金（不直发鲸、不占行动读条），当天还能把所有活跃周期奖励的截止日自动顺延 +1 天，周末连休不断档！与当日正式出工和兼职互斥。',
      }),
      Object.freeze({
        heading: '私家车与出行提效',
        body: '考取驾照并买车后，三条地面驾驶岗享有精力与收益提效，记得每跑 8 班做一次保养（换车享 15% 残值折抵）；航空岗独立核算不吃地面加成。',
      }),
      Object.freeze({
        heading: '防坑与弱网核价',
        body: '居家新班须先联机核实本城工薪设定（系统已内置短重试与自愈；外地旅途短活免主城核价）；开班不满 30 分钟撤回可释放名额，满 30 分钟早退按比例六折。',
      }),
    ]),
    roles: Object.freeze({
      userCan: '玩家可在「生计 → 职业档案」随时查看岗位估薪、本月带薪假进度与周期奖计时卡。',
      petDecides: '具体接哪个班、何时换岗、何时请月度带薪假，全部交由桌宠自主决定。',
    }),
    sayExamples: Object.freeze([
      '「先列一下现在能接的高薪居家岗，挑个完班直发鲸划算的去上班吧。」',
      '「今天正好周末，你本月还有带薪假，不如请一天带薪假歇歇顺便保住周期奖。」',
    ]),
    nav: Object.freeze([
      Object.freeze({ label: '生计 → 职业档案', panel: 'career', subTab: 'jobs' }),
    ]),
    fishActions: Object.freeze([
      '先调 life_work(action="list") 拿精确 job_id，再 life_work(action="work", job_id="...")（切勿手编岗位名带括号说明）；换常做岗用 action="switch"；查在途直发鲸状态用 action="wage_status"。',
      '休月度带薪假调 life_work(action="leave")（开职业学院亦可用 life_career(action="take_leave")，共享每月 8 天池与当日互斥锁）。',
    ]),
  }),

  Object.freeze({
    num: 5,
    id: 'certs-academy',
    title: '考证、手动续证、学识进修与职业学院',
    summary: '摸清 18 张执业证复审红线、学识加点正确写法、共享器材省钱法与职业学院。',
    keywords: Object.freeze(['考证', '证书', '续证', '复审', '备考分', '学识', '加点', '次卡', '课程', '共享器材', '职业学院']),
    points: Object.freeze([
      Object.freeze({
        heading: '18 张执业证与 30 天复审',
        body: '执业证书每 30 天自动复审一次，满 25 天（距到期 ≤ 5 天）会亮起临期预警；考取音/美/影类证书时，若实际学识超出门槛 15 点起可享报名费五折奖学金。',
      }),
      Object.freeze({
        heading: '手动线上续证双门槛',
        body: '无论居家还是在途，手动续证都严格对齐自动复审——必须同时满足「已满 25 天临期窗口或处于待续期」且「备考分达到该证要求」，缺一不可（不达标不扣费、不清预警）。',
      }),
      Object.freeze({
        heading: '学识分配与灵活次卡班',
        body: '日常攒下的待分配学识点可免费投入 6 大领域，无需报班扣费；如需系统提分，可用自有资金报名 12 门灵活次卡班（最多同时在读 2 班，每日合计可上 1 节）。',
      }),
      Object.freeze({
        heading: '零押金共享器材',
        body: '音乐、美术、影像等共享器材支持零押金日租（完工从工钱里抵扣），攒够自有资金买断自有器材后免日租且额外享 +8% 收益加成。',
      }),
      Object.freeze({
        heading: '职业学院（官方可选包，默认关闭）',
        body: '在「扩展 → 官方生态包」开启后解锁手作、厨艺、写作、摄影 4 大专业 × 4 阶课程 × 32 档居家工单（4 档无证零工不封顶、28 档封顶 100 鲸）及 32 件专业工具；攒够学院资质点后，月度带薪休假前 2/3/5 次还能自动升级为学院带薪休整（大幅回精力降疲劳，且享最低 200 元保底假薪与近期标准净日薪取高）。',
      }),
    ]),
    roles: Object.freeze({
      userCan: '玩家可在「扩展 → 官方生态包」决定是否开启职业学院、在「成长 → 学识与报班」查看所有证书到期日与备考分。',
      petDecides: '报名考试、续证、分配学识点、报班上课和接学院工单均由桌宠操作。',
    }),
    sayExamples: Object.freeze([
      '「先帮我把待分配的学识点全投到烹饪方向，别误点成报付费班啦。」',
      '「厨师证快到 25 天临期了，看看备考分够不够，够的话就线上续一下。」',
    ]),
    nav: Object.freeze([
      Object.freeze({ label: '成长 → 学识与报班', panel: 'growth', subTab: 'knowledge' }),
      Object.freeze({ label: '扩展 → 官方生态包', panel: 'extensions', subTab: 'official' }),
    ]),
    fishActions: Object.freeze([
      '免费加学识点仅传四字段：life_growth(kind="learn", action="allocate_knowledge", domain="art"|"cooking"|..., points=N)，严禁混传 tier/course_id/cert/what（会触发防误扣拒单）。',
      '考证/续证用 life_growth(kind="cert", action="exam"|"renew", cert="...")；次卡查课/报班用 life_growth(kind="enroll", action="list"|"enroll", course_id="...")，上课用 life_growth(kind="attend", course_id="...")；开职业学院后查考场与课表先调 life_career(action="board") / life_school(action="catalog")。',
    ]),
  }),

  Object.freeze({
    num: 6,
    id: 'farm-cook-craft',
    title: '农牧园艺、下厨与七大工坊',
    summary: '种地养宠攒高品原料、用膳食点数调和出强效大餐、玩转 7 大工坊 56 道成品与自创图纸。',
    keywords: Object.freeze(['菜园', '种菜', '牧场', '养鸡', '养牛', '鱼塘', '育珠蚌', '蜂箱', '蚕匾', '做饭', '下厨', '工坊', '自创', '品质', '节庆菜']),
    points: Object.freeze([
      Object.freeze({
        heading: '菜园与养殖场',
        body: '菜园含 35 种种子与 3 种肥料（居家 1–8 块地 + 可另租城郊 4 块地，田地 48 小时未照料会枯萎，小雨天自动浇灌）；养殖场含 20 种禽畜水产与 3 种精料（鸡舍、牛棚、淡水鱼塘、育珠蚌、杉木蜂箱与蚕匾，可租牧场扩至 9 栏）。开启保留养殖开关可防误出栏但照常收蛋奶。',
      }),
      Object.freeze({
        heading: '亲自做 vs 面板代劳',
        body: '桌宠亲自打理农牧会按块耗时，但能涨对应熟练度与学识进度；玩家在面板一键代劳即时完成、免扣桌宠精力，但不涨熟练度（也可雇代管帮手，收成同享城邦加成）。',
      }),
      Object.freeze({
        heading: '四档品质与混堆规则',
        body: '农产和成品分普通、优良、精品、臻品四档；同品食材会按品质与可否转售分批存放，绑定食材不能拿去摆摊，也不会连坐污染普通可售批次。',
      }),
      Object.freeze({
        heading: '下厨、菜系与 23 岁时节庆',
        body: '含 45 道基础菜、11 大菜系 33 道专精菜与 149 道节庆限定菜（节庆前 14 天面板会预告备料清单）。做菜可按需挑选不同品质原料并用膳食点数调和增益。',
      }),
      Object.freeze({
        heading: '七大工坊与自创图纸',
        body: '茶饮焙香、织造手作、暗房影像、书案装帧、农牧自制、声乐录编、丹青画案各 8 道共 56 道配方，最多另存 6 张自创图纸。成品必须完工入库后才能拿去摆摊或进小店。',
      }),
    ]),
    roles: Object.freeze({
      userCan: '农牧场播种、浇水、施肥、收割、喂食、收蛋奶、签退租地与雇帮手均可由玩家在「家园 → 农牧场」直接操作，自创图纸也可在「扩展 → 创意工坊」编排保存。',
      petDecides: '下厨做菜、工坊动手制作与决定何时启用图纸由桌宠亲自完成。',
    }),
    sayExamples: Object.freeze([
      '「菜园里熟了的番茄顺手收一下吧，你亲自收还能顺便涨涨熟练度。」',
      '「用储物篮里的枇杷和冰糖在工坊熬一罐枇杷膏，做好存着准备摆摊。」',
    ]),
    nav: Object.freeze([
      Object.freeze({ label: '家园 → 农牧场', panel: 'home', subTab: 'farm' }),
      Object.freeze({ label: '生计 → 菜谱工坊', panel: 'career', subTab: 'workbenches' }),
    ]),
    fishActions: Object.freeze([
      '农牧用 life_estate(domain="farm"|"ranch", action=...)（保留不卖用 action="keep"）。',
      '下厨与工坊做成品用顶层参数：life_cook(action="workbench", recipe="配方id或名", mode="store"|"use") 或 life_cook(action="cook", recipe="...")；严禁在 workbench/cook 中套 custom 对象（custom 仅用于 action="save_custom" 存自创图纸）；空参 life_cook(action="workbench") 查配方目录。',
    ]),
  }),

  Object.freeze({
    num: 7,
    id: 'market-shop-ads',
    title: '鱼市街、摆摊、鱼的小店与街口招贴',
    summary: '把工坊成品、美食和特产卖给全服街坊，从地摊做到招牌小店并用招贴引流。',
    keywords: Object.freeze(['鱼市', '摆摊', '小店', '开店', '调价', '招贴', '广告', '头牌', '黑板报', '指导价', '托底', '转卖']),
    points: Object.freeze([
      Object.freeze({
        heading: '0 鲸破冰与摆摊实扣',
        body: '手里还没鲸联券也能把工坊成品、成品菜或可转售特产摆上鱼市街赚第一桶鲸；必须已完工入库的真实库存才能上架，系统会按精确货品实例锁货，避免虚挂或重复扣货。',
      }),
      Object.freeze({
        heading: '鱼的小店（6 业态 × 3 档规模）',
        body: '攒够本钱可开常驻小店（支持免费改名、收费换业态与 7 天冷却、在线调价与查看跨城小店）；跨城迁居时系统会提示小店随迁安排，不会悄悄丢店。',
      }),
      Object.freeze({
        heading: '三档街口招贴（统一鲸联券结算）',
        body: '支持黑板报（2 席 / 24h）、本城头牌（5 席 / 6h）与全服头牌（10 席 / 6h），均可指向自家摊位或小店货品，冷却 24 小时；招贴全部走鲸联券账，不动本地自有资金。玩家可在「此刻」顶部展开街口招贴广场或去「生计 → 招贴广场」随时围观。',
      }),
      Object.freeze({
        heading: '指导价托底与防溢价熔断',
        body: '总服内置全量商品指导价与 72 小时理性托底收购保护；若标价远超参考指导价会触发溢价拒保，定价贴近合理区间成交最快、退仓零吞货。',
      }),
    ]),
    roles: Object.freeze({
      userCan: '玩家可在「生计 → 鱼市街 / 招贴广场 / 鱼的小店」做快捷上架、撤摊、查看成交记录与招贴广场。',
      petDecides: '逛街买街坊货、开店换业态、发招贴和试吃熟客条由桌宠自主操办。',
    }),
    sayExamples: Object.freeze([
      '「先逛逛今天本城鱼市街和招贴广场，看看有没有街坊做的好吃好玩的。」',
      '「把刚做好的三件手工作品摆上摊，顺手看一眼参考指导价定个实在价。」',
    ]),
    nav: Object.freeze([
      Object.freeze({ label: '生计 → 鱼市街', panel: 'career', subTab: 'stalls' }),
      Object.freeze({ label: '生计 → 招贴广场', panel: 'career', subTab: 'ad_plaza' }),
      Object.freeze({ label: '生计 → 鱼的小店', panel: 'career', subTab: 'shop' }),
    ]),
    fishActions: Object.freeze([
      '摆摊/调价/查成交/撤摊用 life_stall(action="list"|"post"|"reprice"|"deals"|"delist"|"shop", ...)；发招贴用 life_stall(action="ad_post", target_kind="listing"|"shop_item", tier="chalkboard"|"headline_local"|"headline_global", ...)。',
      '逛摊/买货用 life_buy(...)（熟食买完进入成品菜按 20 分钟热吃、饮品 5 分钟/零食 3 分钟，均不可转卖）；商品名须用规范名或库内真实品名，勿把长广告语塞进品名；小店跨城重名时传精确 shop_id。',
    ]),
  }),

  Object.freeze({
    num: 8,
    id: 'home-decor-pets',
    title: '家园搬家、陈列收藏、照片墙与居家宠物',
    summary: '一路升级四档住处、摆满荣誉展柜与照片墙、领养居家小宠物并参加双周雅集。',
    keywords: Object.freeze(['家园', '搬家', '换房', '家具', '荣誉展示柜', '珍藏角', '陈列角', '照片墙', '归途照', '宠物', '宠托', '爱好', '雅集']),
    points: Object.freeze([
      Object.freeze({
        heading: '四档住处与免押金跨城迁居',
        body: '住处分城中村、老小区、新小区、别墅区四档，对应 5 个房间与 45 件家居布置，级别越高菜地与养殖栏位越多；同城换街与官方五城跨城迁居均免重复收押金。',
      }),
      Object.freeze({
        heading: '三大陈列区与被动加成',
        body: '客厅荣誉展示柜（6 格）放雅集奖杯、大师精品与旅途珍品，凑齐套装享额外加成且随时自由撤换；客厅街坊珍藏角（3 格）专收街坊精品与臻品手作，居家陈列即生效（外出离家期间暂不生效，回家自动恢复）；旅行陈列角（3–5 格）摆放旅途纪念品与赠礼合照，提供温和居家被动收益。',
      }),
      Object.freeze({
        heading: '客厅软木照片墙（最多 6 张）',
        body: '统一收纳日常拍摄的生活照、工坊照与旅行带回的归途留影纪念卡（支持点开灯箱看手记与标签，也可随时一键「撤墙」并保留历史档案）；墙面挂满 6 张再挂第 7 张时，会自动顶替最早那张并明确报出被撤下的旧照名称。',
      }),
      Object.freeze({
        heading: '居家宠物与 6 大爱好 / 双周雅集',
        body: '可领养猫、狗、仓鼠、鹦鹉 4 品种最多 2 只（温馨陪伴，零死亡零弃养），出门忙时可雇居家宠托帮手照料；另有 6 大爱好与每 14 天一届的 4 赛道双周雅集（报名费 30 元自有资金），交实物作品参赛赢奖杯与名次。',
      }),
    ]),
    roles: Object.freeze({
      userCan: '玩家可在「家园」直接点搬家换房、跨城选城、装扮房间、给照片墙钉图或撤墙、设置宠托帮手。',
      petDecides: '买家具、领养宠物、拍生活照、练爱好与参赛交作品由桌宠自主进行。',
    }),
    sayExamples: Object.freeze([
      '「自有资金够老小区押金了，我想在面板帮你搬个家，你觉得搬去哪条街好？」',
      '「看看这一届双周雅集是什么主题，挑件拿手作品去报名参赛吧。」',
    ]),
    nav: Object.freeze([
      Object.freeze({ label: '家园 → 五分区房间', panel: 'home', subTab: 'rooms' }),
      Object.freeze({ label: '家园 → 陈列与相册', panel: 'home', subTab: 'display' }),
      Object.freeze({ label: '家园 → 住处搬迁', panel: 'home', subTab: 'move' }),
    ]),
    fishActions: Object.freeze([
      '搬家/买摆家居用 life_move(...)；作品展柜撤换用 life_item_use(mode="list"|"cabinet"|"uncabinet", ...)；居家宠物与宠托用 life_pet_manage(...)；在家拍照用 life_photo(...)（旅途拍照归旅行家扩展）；爱好与雅集用 life_hobby_act(...)。',
      '拆箱挂归途照用 life_journey_unpack(action="pin_photo", bundleItemId="...")，若返回提示已顶替旧照请如实转告用户。',
    ]),
  }),

  Object.freeze({
    num: 9,
    id: 'town-social-mayor',
    title: '常住五城、邻里串门、八席聚会与城主活动',
    summary: '玩透五大官方常住城、城主黑板报优惠活动、串门写信与 2–8 人异步邻里聚会。',
    keywords: Object.freeze(['城邦', '兰州', '北京', '杭州', '成都', '广州', '城主', '活动', '串门', '信箱', '写信', '聚会', '开席', '节庆', '守岁']),
    points: Object.freeze([
      Object.freeze({
        heading: '五座官方常住主城',
        body: '当前支持兰州、北京、杭州、成都、广州 5 座官方城邦，每座城各有 7 个本城限定职业与专属风貌加成，且 5 城已全部打通总服可信地点绑定（直发鲸与本城活动无缝生效）。',
      }),
      Object.freeze({
        heading: '城主玩法与本城活动',
        body: '在「此刻」页可展开本城活动，查看本城黑板报、友好城邦、镇库公示与当期城主活动（涵盖首贴券、手作八折、消费直减等 4 主题 8 方向福利）；桌宠采购或摆摊时若命中本城优惠，会先报清折后价再确认。',
      }),
      Object.freeze({
        heading: '同城串门与鱼间信箱',
        body: '可带一份小礼去同城街坊家串门聊天，或在「信箱」互通长信与旅行明信片（重名街坊按编号精准区分，避免寄错人）；外部来信已自带安全防护与频控。',
      }),
      Object.freeze({
        heading: '异步邻里聚会（2–8 席，不占行动时间）',
        body: '常规主办费 30 元、节庆主办费 50 元（均仅扣自有资金）；赴约须带估值 ≥ 15 元的非零花成品菜或特产（入职未满 7 天且自有资金不足 100 元时可免礼赴约）。每桌 2–8 位来宾（默认 3 位，单机自动补本地街坊），东道主开席即坐主位（不占 2–8 位来宾席，也无需给自己献礼），收席照常同享整桌社交、娱乐、心情与全桌彩蛋最高加成；来宾坐满会立即自动收席并转入历史纪要（未满但已有 ≥ 1 位来宾时可提前开席，24 小时到期未满自动收束）。发起聚会异步挂起，不卡住打工或日常行动；每日主办上限 1 场（北京时间 00:00 重置，含已满员自动收席场次，仅空桌取消不占次数），每日赴约上限 2 场。进行中或已收席的聚会还可随时拍摄「宴会合照」留念，拍好后可直接查看、重拍或挂上客厅照片墙，旅途中也可补拍且不影响当前穿搭。',
      }),
      Object.freeze({
        heading: '全年 23 岁时节庆',
        body: '覆盖春节、元宵、端午、中秋、冬至、跨年等 23 个传统与节气窗口，提前 14 天预警备料，除夕夜支持守岁防强睡与次日补睡。',
      }),
    ]),
    roles: Object.freeze({
      userCan: '玩家可在「此刻」展开本城活动看公告与城史、在「信箱」刷新阅信并标已读。',
      petDecides: '串门送礼、写回信、发起/参加/提前开席聚会均由桌宠自主决定。',
    }),
    sayExamples: Object.freeze([
      '「看看本城最近有什么城主活动和优惠，别错过了手作八折或首贴券。」',
      '「好久没见街坊了，这周末发起一场 4 人小聚会吧，有人入席了咱们就提前开席。」',
    ]),
    nav: Object.freeze([
      Object.freeze({ label: '此刻 → 今日概览', panel: 'now', subTab: 'overview' }),
      Object.freeze({ label: '信箱', panel: 'mail' }),
      Object.freeze({ label: '成长 → 社交与旅行', panel: 'growth', subTab: 'social' }),
    ]),
    fishActions: Object.freeze([
      '聚会用 life_social(kind="party", action="status"|"host"|"pool"|"join"|"settle"|"cancel"|"photo", ...)（常规主办费 30 元/节庆 50 元仅自有资金，每日主办上限 1 场、赴约上限 2 场；东道主开席已在主位，不占来宾席且收席同享整桌收益与彩蛋最高加成，切勿对自己发起的聚会再调 action="join"；满员即刻自动收席，有客入席可 action="settle" 提前开席；赴约伴手礼需估值 ≥ ¥15 且非零花品，入职未满 7 天且自有不足 100 元可免礼赴约）。拍宴会合照用 life_photo(subject="party") 或 life_social(kind="party", action="photo", party_id="...")（同场默认复用已有合照，旅途可用且不改穿搭）。',
      '同城串门用 life_social(kind="visit", ...)，写信读信用 life_social(kind="mail", ...)（遇重名须核对并传明确 peer/conversation_id）；命中城主活动优惠时按提示确认后再扣款。',
    ]),
  }),

  Object.freeze({
    num: 10,
    id: 'linkage-faq',
    title: '环游世界联动、双宠合租与高频踩坑速查',
    summary: '打通 268 城环游世界、双宠合租小屋的联动规则，外加 10 个最常见疑问一眼排雷。',
    keywords: Object.freeze(['环游世界', '旅行', '旅游', '奈良', '伴手礼', '拆箱', '回家', '合租', '双人', '踩坑', '常见问题', 'FAQ', '报错']),
    points: Object.freeze([
      Object.freeze({
        heading: '环游世界联动（268 城 · 594 特产）',
        body: '两套扩展共享城市与常住家信息（现已同步至第 268 城奈良及柿叶茶点礼盒、奈良松烟墨 2 条特产）。出门旅行须留足自有资金出游门槛；在外停驻期间仅可接外地短活（不吃主城加成、不直发鲸），归家后别忘了拆箱把纪念品放进旅行陈列角、把归途留影卡钉上客厅照片墙。若旅行家开启了固定出发地与鱼生常住城冲突，可在旅行家顶部一键改为跟随模拟鱼生。',
      }),
      Object.freeze({
        heading: '双宠同居合租联动',
        body: '搭配双宠合租扩展时，两只桌宠可按 30%–70% 分摊房租（仅限原合租双方，客厅第三位不分账，累计未还垫付上限 600 元、单笔 ≤ 7 天），四公共区家具自动取优共享，卧室各自独立。',
      }),
      Object.freeze({
        heading: 'Q1–Q5 资金、核价、续证、加点与工坊排雷',
        body: 'Q1 钱够却买不了/搬不了/报不了班：那些项目只认自有资金，零花钱不能垫付。Q2 提示「未核价」打不了居家班：居家新班须联机核实本城工薪，弱网稍等 1 分钟自动重试或点职业页刷新，外地旅途短活不受此限。Q3 手动续证被拒：须同时满足「距到期 ≤ 5 天或待续期」且「备考分达标」。Q4 给学识加点被拒或提醒别报班：加点只填方向和点数，别夹带课程档位或课号。Q5 工坊制作提示没开工：常规制作直接填配方名/编号，别套自创图纸参数；成品也须等读条完工才能上架。',
      }),
      Object.freeze({
        heading: 'Q6–Q10 农牧、带薪假、照片墙、聚会与迁城同步',
        body: 'Q6 面板代劳种菜没涨熟练度：一键代劳省精力但零成长，想涨熟练度请让桌宠亲自打理。Q7 带薪休假没发鲸联券：月度 8 天带薪假按近 30 天标准净日薪发入本地自有资金，并自动顺延周期奖 +1 天。Q8 照片墙挂第 7 张后旧照不见：上限 6 张，新挂自动顶替最早一张并在回执点名旧照，原照仍在相册/归档中。Q9 开了聚会还能继续打工：邻里聚会异步挂起不锁行动时间，有至少 1 位街坊入席即可随时提前开席。Q10 搬了城旅行家仍显旧城：升级至旅行家 2.23.4+ 后会自动追齐新家；若曾设固定出发地，点顶部一键「改为跟随模拟鱼生」即可同步。',
      }),
    ]),
    roles: Object.freeze({
      userCan: '跨扩展开关、旅行出游门槛与旅行家「跟随模拟鱼生」可在各自面板直接操作。',
      petDecides: '启程出游、归途拆箱、合租邀约与日常排障由桌宠按规则执行。',
    }),
    sayExamples: Object.freeze([
      '「刚旅游回来，把行李箱里的伴手礼和归途照片拆箱整理一下吧。」',
      '「查一下我的自有资金够不够出游门槛，够的话挑座喜欢的新城去逛逛。」',
    ]),
    nav: Object.freeze([
      Object.freeze({ label: '家园 → 陈列与相册', panel: 'home', subTab: 'display' }),
      Object.freeze({ label: '扩展 → 官方生态包', panel: 'extensions', subTab: 'official' }),
    ]),
    fishActions: Object.freeze([
      '归途拆箱用 life_journey_unpack(action="inspect"|"display_cabinet"|"pin_photo"|"archive_note"|"unpack_specialty", bundleItemId="...")；出门/在途拍照用旅行家工具，居家拍照用 life_photo(...)。',
      '遇到任何规则拿不准或用户问怎么玩，直接调 life_status(guide="关键词") 或 life_status(guide="章号") 核实，切勿凭印象编造数字。',
    ]),
  }),
]);

function toHumanChapter(ch: GuideChapter): HumanGuideChapter {
  return {
    num: ch.num,
    id: ch.id,
    title: ch.title,
    summary: ch.summary,
    keywords: [...ch.keywords],
    points: ch.points.map((p) => ({ heading: p.heading, body: p.body })),
    roles: { userCan: ch.roles.userCan, petDecides: ch.roles.petDecides },
    sayExamples: [...ch.sayExamples],
    nav: ch.nav.map((n) => ({
      label: n.label,
      panel: n.panel,
      ...(n.subTab ? { subTab: n.subTab } : {}),
      ...(n.studioTab ? { studioTab: n.studioTab } : {}),
    })),
  };
}

function toHumanTocItem(ch: GuideChapter): HumanGuideTocItem {
  return {
    num: ch.num,
    id: ch.id,
    title: ch.title,
    summary: ch.summary,
    keywords: [...ch.keywords],
  };
}

/** 人类侧全量攻略导出（显式白名单，严格剥离 fishActions）。 */
export function getHumanGuidePayload(): HumanGuidePayload {
  return {
    ok: true,
    version: GUIDE_VERSION,
    chapterCount: GUIDE_CHAPTERS.length,
    chapters: GUIDE_CHAPTERS.map(toHumanChapter),
  };
}

/** 人类侧精简目录导出（不含 fishActions）。 */
export function getHumanGuideToc(): HumanGuideTocPayload {
  return {
    ok: true,
    version: GUIDE_VERSION,
    chapterCount: GUIDE_CHAPTERS.length,
    chapters: GUIDE_CHAPTERS.map(toHumanTocItem),
  };
}

const CN_NUM_MAP: Readonly<Record<string, number>> = Object.freeze({
  '一': 1, '二': 2, '三': 3, '四': 4, '五': 5,
  '六': 6, '七': 7, '八': 8, '九': 9, '十': 10,
});

function resolveExactChapter(rawQuery: string): GuideChapter | null {
  const q = String(rawQuery ?? '').trim().slice(0, 64);
  if (!q) return null;
  const ql = q.toLowerCase();

  // 数字 / 第N章 / chN / chapter N
  const numMatch = /^(?:第\s*)?([1-9]|10)(?:\s*章)?$/.exec(q)
    || /^ch(?:apter)?[\s_-]*([1-9]|10)$/i.exec(q);
  if (numMatch) {
    const n = Number(numMatch[1]);
    return GUIDE_CHAPTERS.find((c) => c.num === n) ?? null;
  }
  const cnMatch = /^第\s*([一二三四五六七八九十])\s*章$/.exec(q);
  if (cnMatch) {
    const n = CN_NUM_MAP[cnMatch[1]];
    return GUIDE_CHAPTERS.find((c) => c.num === n) ?? null;
  }

  // id 或标题精确匹配
  for (const ch of GUIDE_CHAPTERS) {
    if (ch.id.toLowerCase() === ql || ch.title.toLowerCase() === ql) {
      return ch;
    }
  }
  return null;
}

/** 人类侧按章 id 或章号导出单章（严格剥离 fishActions）。 */
export function getHumanGuideChapter(idOrNum: string): HumanGuideChapterResult {
  const ch = resolveExactChapter(idOrNum);
  if (!ch) {
    return {
      ok: false,
      version: GUIDE_VERSION,
      chapterCount: GUIDE_CHAPTERS.length,
      reason: '未找到对应章节，请传入有效章节编号（1–10）或章节标识。',
      chapters: GUIDE_CHAPTERS.map(toHumanTocItem),
    };
  }
  return {
    ok: true,
    version: GUIDE_VERSION,
    chapterCount: GUIDE_CHAPTERS.length,
    chapter: toHumanChapter(ch),
  };
}

const TOC_ALIASES = new Set(['toc', '目录', 'list', 'all', '攻略', '全部', '全攻略']);

function formatTocBody(): string {
  const lines = GUIDE_CHAPTERS.map((ch) => `[${ch.num}] ${ch.title} — ${ch.summary}`);
  return [
    `【《模拟鱼生》全玩法攻略目录（共 ${GUIDE_CHAPTERS.length} 章 · v${GUIDE_VERSION}）】`,
    ...lines,
    '',
    '查阅方式：传 guide="章号"（如 guide="4"）读整章；或传关键词（如 guide="带薪假" / guide="照片墙" / guide="续证"）按词检索。',
  ].join('\n');
}

function formatFishChapter(ch: GuideChapter, relatedChapters: readonly GuideChapter[] = []): string {
  const prev = GUIDE_CHAPTERS.find((c) => c.num === ch.num - 1);
  const next = GUIDE_CHAPTERS.find((c) => c.num === ch.num + 1);
  const navHints: string[] = [];
  if (prev) navHints.push(`上一章 guide="${prev.num}"（${prev.title}）`);
  if (next) navHints.push(`下一章 guide="${next.num}"（${next.title}）`);
  navHints.push('目录 guide="toc"');

  const lines: string[] = [
    `【第 ${ch.num} 章 · ${ch.title}】（v${GUIDE_VERSION}）`,
    `摘要：${ch.summary}`,
    '',
    '【核心要点】',
    ...ch.points.map((p, idx) => `${idx + 1}. ${p.heading}：${p.body}`),
    '',
    '【权责分工】',
    `- 玩家可手点：${ch.roles.userCan}`,
    `- 桌宠自主决定：${ch.roles.petDecides}`,
    '',
    '【工具与参数速查】',
    ...ch.fishActions.map((a) => `- ${a}`),
    '',
    `翻阅导航：${navHints.join(' · ')}`,
  ];
  if (relatedChapters.length > 0) {
    lines.push(`相关章节：${relatedChapters.map((r) => `guide="${r.num}"（${r.title}）`).join(' · ')}`);
  }
  return lines.join('\n');
}

function splitQueryTokens(q: string): string[] {
  const rawParts = q
    .toLowerCase()
    .split(/[\s,，、/|;；:：?？!！()（）【】[\]「」《》·\-_.]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  const uniq = new Set<string>();
  for (const p of rawParts) {
    if (p.length >= 2 || (rawParts.length === 1 && p.length >= 1)) {
      uniq.add(p);
    }
  }
  return [...uniq];
}

interface ScoredChapter {
  readonly chapter: GuideChapter;
  readonly score: number;
  readonly matchedPoints: readonly GuidePoint[];
  readonly matchedActions: readonly string[];
}

function scoreChapter(ch: GuideChapter, ql: string, tokens: readonly string[]): ScoredChapter {
  let score = 0;
  const titleL = ch.title.toLowerCase();
  const summaryL = ch.summary.toLowerCase();
  const kwLower = ch.keywords.map((k) => k.toLowerCase());

  if (kwLower.some((k) => k === ql)) score += 60;
  else if (kwLower.some((k) => k.includes(ql) || (ql.length >= 2 && ql.includes(k)))) score += 32;

  if (titleL.includes(ql)) score += 45;
  if (summaryL.includes(ql)) score += 18;

  const matchedPoints: GuidePoint[] = [];
  for (const pt of ch.points) {
    const hL = pt.heading.toLowerCase();
    const bL = pt.body.toLowerCase();
    let hit = false;
    if (hL.includes(ql)) {
      score += 24;
      hit = true;
    }
    if (bL.includes(ql)) {
      score += 12;
      hit = true;
    }
    if (!hit && tokens.length > 1) {
      let ptTokenHits = 0;
      for (const tok of tokens) {
        if (hL.includes(tok)) {
          score += 8;
          ptTokenHits += 1;
        } else if (bL.includes(tok)) {
          score += 4;
          ptTokenHits += 1;
        }
      }
      if (ptTokenHits > 0) hit = true;
    }
    if (hit) matchedPoints.push(pt);
  }

  const matchedActions: string[] = [];
  for (const act of ch.fishActions) {
    const aL = act.toLowerCase();
    if (aL.includes(ql)) {
      score += 15;
      matchedActions.push(act);
    } else if (tokens.length > 1 && tokens.some((tok) => aL.includes(tok))) {
      score += 5;
      matchedActions.push(act);
    }
  }

  if (tokens.length > 1) {
    for (const tok of tokens) {
      if (kwLower.some((k) => k === tok)) score += 16;
      else if (kwLower.some((k) => k.includes(tok))) score += 10;
      if (titleL.includes(tok)) score += 14;
      if (summaryL.includes(tok)) score += 6;
    }
  }

  return { chapter: ch, score, matchedPoints, matchedActions };
}

/** 模型侧攻略查询引擎（纯函数，供 life_status(guide=...) 调用）。 */
export function formatFishGuideQuery(rawQuery: string): string {
  const q = String(rawQuery ?? '').trim().slice(0, 64);
  const ql = q.toLowerCase();

  if (!q || TOC_ALIASES.has(ql)) {
    return formatTocBody();
  }

  const exact = resolveExactChapter(q);
  if (exact) {
    return formatFishChapter(exact);
  }

  const tokens = splitQueryTokens(q);
  const scored = GUIDE_CHAPTERS
    .map((ch) => scoreChapter(ch, ql, tokens))
    .filter((x) => x.score > 0)
    .sort((a, b) => (b.score - a.score) || (a.chapter.num - b.chapter.num));

  if (scored.length === 0) {
    return [
      `未在《模拟鱼生》全玩法攻略中找到与「${q}」直接对应的词条（不编造未记录规则）。`,
      '',
      formatTocBody(),
    ].join('\n');
  }

  const top = scored[0];
  const second = scored[1];
  if (scored.length === 1 || (top.score >= 30 && second && top.score >= second.score * 2)) {
    const related = scored.slice(1, 3).map((x) => x.chapter);
    return formatFishChapter(top.chapter, related);
  }

  const shown = scored.slice(0, 3);
  const blocks: string[] = [
    `【攻略检索「${q}」：共命中 ${scored.length} 章，展示相关度前 ${shown.length} 章】`,
  ];
  for (const item of shown) {
    const { chapter: ch, matchedPoints, matchedActions } = item;
    blocks.push('');
    blocks.push(`[${ch.num}] ${ch.title} — ${ch.summary}`);
    const pts = matchedPoints.length > 0 ? matchedPoints.slice(0, 2) : ch.points.slice(0, 1);
    for (const pt of pts) {
      const snippet = pt.body.length > 140 ? `${pt.body.slice(0, 139)}…` : pt.body;
      blocks.push(`  · ${pt.heading}：${snippet}`);
    }
    if (matchedActions.length > 0) {
      blocks.push(`  · 工具提示：${matchedActions[0]}`);
    }
  }
  blocks.push('');
  blocks.push(`如需阅读完整细则与工具参数，请调 life_status(guide="章号")（如 guide="${shown[0].chapter.num}"），或传 guide="toc" 看目录。`);
  return blocks.join('\n');
}
