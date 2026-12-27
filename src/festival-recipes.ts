/**
 * 29 道全年节庆与双城年菜（P1 岁末 12 道 + P3 全年中外与双城 17 道，已对 RECIPES 45 + DLC_CUISINE_RECIPES 33 共 78 道系统菜查重，0 冲突）、
 * 守岁福气水饺硬币/糖心彩蛋、年年有余整鱼两段留余与 P3 节庆彩蛋菜机制。
 * 全部复用现存 35 种子 / 20 养殖 / 通用料包 ID，新增种子 = 0、新增养殖 = 0。
 */

import { evaluateRecipe, prepIngredientHint, type RecipeDef } from './recipes.ts';
import { FESTIVAL_BY_ID, resolveActiveFestivals, resolveFestivalWindowForIds, type FestivalId } from './festivals.ts';

export const DUMPLING_RECIPE_ID = 'fest_fortune_dumplings';
export const WHOLE_FISH_RECIPE_ID = 'fest_whole_fish_surplus';
export const FISH_SURPLUS_TTL_MS = 36 * 3_600_000;
export const FISH_SURPLUS_DISH_NAME = '年年有余红烧整鱼（留余半尾）';

export const FESTIVAL_RECIPES: readonly RecipeDef[] = [
  {
    id: 'fest_laba_porridge',
    name: '八宝暖心腊八粥',
    aliases: ['腊八粥', '八宝腊八粥'],
    tier: 'simple',
    festivalIds: ['laba'],
    minutes: 35,
    fuelCost: 2,
    foodGain: 44,
    funGain: 14,
    energyGain: 4,
    suggestedPrice: 22,
    ingredients: [
      { label: '稻谷/大米', anyOf: ['rice'], qty: 1 },
      { label: '黄豆', anyOf: ['soybean'], qty: 1 },
      { label: '红薯/紫薯/板栗', anyOf: ['sweet_potato', 'purple_yam', 'chestnut'], qty: 1 },
    ],
    moodText: '捧着热腾腾的八宝暖心腊八粥，手脚一下就暖起来了',
    note: '腊八限定简食，无需厨师证，慢火熬出浓稠暖香。',
  },
  {
    id: 'fest_spring_pancake',
    name: '咬春薄饼卷时蔬',
    aliases: ['咬春春饼', '立春春饼', '春饼卷菜'],
    tier: 'simple',
    festivalIds: ['lichun'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 40,
    funGain: 13,
    suggestedPrice: 20,
    ingredients: [
      { label: '冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '萝卜/胡萝卜/菠菜', anyOf: ['radish', 'carrot', 'spinach'], qty: 1 },
      { label: '鲜鸡蛋', anyOf: ['egg'], qty: 1 },
    ],
    moodText: '咬下一口脆生生的立春薄饼卷时蔬，满嘴都是清鲜春意',
    note: '立春限定简食，无需厨师证，卷着蛋丝与时蔬正应景。',
  },
  {
    id: 'fest_fortune_dumplings',
    name: '守岁福气水饺',
    aliases: ['福气水饺', '守岁水饺', '硬币饺子', '年饺子'],
    tier: 'chef',
    festivalIds: ['xiaonian_north', 'xiaonian_south', 'chuxi', 'spring_festival', 'powu'],
    minutes: 50,
    fuelCost: 3,
    foodGain: 58,
    funGain: 18,
    energyGain: 4,
    suggestedPrice: 44,
    ingredients: [
      { label: '冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '猪肉/牛肉/羊肉/河虾', anyOf: ['pork', 'beef', 'mutton', 'river_shrimp'], qty: 1 },
      { label: '大白菜/香葱', anyOf: ['cabbage', 'scallion'], qty: 1 },
    ],
    moodText: '热气腾腾的一盘守岁福气水饺端上桌，年味一下满屋子都是',
    note: '岁末限定水饺，吃的时候有机会咬到福气硬币（仅纪念不折现）或桂花红糖心彩蛋。',
  },
  {
    id: 'fest_whole_fish_surplus',
    name: '年年有余红烧整鱼',
    aliases: ['红烧整鱼', '年年有余整鱼', '留余整鱼', '除夕红烧鱼'],
    tier: 'feast',
    festivalIds: ['chuxi', 'spring_festival'],
    minutes: 75,
    fuelCost: 5,
    foodGain: 68,
    funGain: 24,
    energyGain: 6,
    suggestedPrice: 74,
    ingredients: [
      { label: '肥鳜鱼/青鱼/塘养鲜鱼', anyOf: ['mandarin_fish', 'black_carp', 'fresh_fish'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
      { label: '黄豆/白萝卜', anyOf: ['soybean', 'radish'], qty: 1 },
    ],
    moodText: '酱香浓亮的红烧整鱼上了年桌，留半尾到明天就是年年有余',
    note: '除夕/春节限定宴席硬菜，当天食用后会留半尾在砂锅里，次日可免耗材热吃。',
  },
  {
    id: 'fest_golden_niangao',
    name: '桂花红糖煎年糕',
    aliases: ['煎年糕', '红糖年糕', '桂花年糕'],
    tier: 'simple',
    festivalIds: ['xiaonian_north', 'xiaonian_south', 'chuxi', 'spring_festival'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 40,
    funGain: 15,
    suggestedPrice: 22,
    ingredients: [
      { label: '稻谷/大米', anyOf: ['rice'], qty: 1 },
      { label: '土蜂蜜/洋甘菊', anyOf: ['honey', 'chamomile'], qty: 1 },
    ],
    moodText: '外脆里糯的煎年糕挂满暖甜糖汁，讨个年年高升的好口彩',
    note: '岁末限定简食，无需厨师证，甜糯暖胃。',
  },
  {
    id: 'fest_eight_treasure_rice',
    name: '团圆八宝甜饭',
    aliases: ['八宝饭', '八宝甜饭', '团圆八宝饭'],
    tier: 'chef',
    festivalIds: ['chuxi', 'spring_festival'],
    minutes: 50,
    fuelCost: 3,
    foodGain: 54,
    funGain: 19,
    suggestedPrice: 42,
    ingredients: [
      { label: '稻谷/大米', anyOf: ['rice'], qty: 1 },
      { label: '土蜂蜜', anyOf: ['honey'], qty: 1 },
      { label: '柿子/无花果/板栗/红薯', anyOf: ['persimmon', 'fig', 'chestnut', 'sweet_potato'], qty: 1 },
    ],
    moodText: '扣盘出笼的八宝甜饭晶亮香糯，团圆桌上最受欢迎的压轴甜口',
    note: '除夕/春节限定招牌甜饭，蒸透拌蜜满屋甜香。',
  },
  {
    id: 'fest_braised_pork_hocks',
    name: '红焖团圆肘子锅',
    aliases: ['红焖肘子', '团圆肘子锅', '年节焖肘子'],
    tier: 'feast',
    festivalIds: ['chuxi', 'spring_festival'],
    minutes: 85,
    fuelCost: 5,
    foodGain: 74,
    funGain: 26,
    energyGain: 5,
    suggestedPrice: 76,
    ingredients: [
      { label: '黑猪猪肉', anyOf: ['pork'], qty: 2 },
      { label: '香菇/莲藕', anyOf: ['mushroom', 'lotus'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '红亮软糯的团圆肘子锅冒着热气，过年就得吃得扎实热闹',
    note: '除夕/春节限定宴席硬菜，大锅慢焖饱腹极高。',
  },
  {
    id: 'fest_seven_veg_soup',
    name: '人日七宝清润羹',
    aliases: ['七宝羹', '人日羹', '七宝清润汤'],
    tier: 'simple',
    festivalIds: ['renri'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 38,
    funGain: 12,
    cleanGain: 4,
    suggestedPrice: 20,
    ingredients: [
      { label: '青菜/菠菜', anyOf: ['bokchoy', 'spinach'], qty: 1 },
      { label: '大白菜/白萝卜', anyOf: ['cabbage', 'radish'], qty: 1 },
      { label: '香菇/胡萝卜', anyOf: ['mushroom', 'carrot'], qty: 1 },
    ],
    moodText: '一碗清亮翠绿的七宝羹喝下去，整个人都清爽轻盈了不少',
    note: '人日限定简食，无需厨师证，解腻又润身。',
  },
  {
    id: 'fest_osmanthus_tangyuan',
    name: '桂花酒酿黑芝麻汤圆',
    aliases: ['酒酿汤圆', '桂花汤圆', '黑芝麻汤圆', '元宵汤圆'],
    tier: 'simple',
    festivalIds: ['lantern'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 42,
    funGain: 17,
    suggestedPrice: 24,
    ingredients: [
      { label: '稻谷/大米', anyOf: ['rice'], qty: 1 },
      { label: '洋甘菊/土蜂蜜', anyOf: ['chamomile', 'honey'], qty: 1 },
      { label: '黄豆', anyOf: ['soybean'], qty: 1 },
    ],
    moodText: '软糯汤圆浮在桂花甜香里，元宵夜吃上一碗暖到心窝',
    note: '元宵限定简食，无需厨师证，甜香圆满。',
  },
  {
    id: 'fest_lz_zaorou_platter',
    name: '金城糟肉夹馍年盘',
    aliases: ['糟肉夹馍', '金城糟肉年盘'],
    tier: 'chef',
    festivalIds: ['xiaonian_north', 'chuxi', 'spring_festival'],
    cityTag: '兰州',
    minutes: 55,
    fuelCost: 3,
    foodGain: 60,
    funGain: 18,
    suggestedPrice: 46,
    ingredients: [
      { label: '黑猪猪肉', anyOf: ['pork'], qty: 1 },
      { label: '冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '花椒料包/香葱', anyOf: ['spice_pack', 'scallion'], qty: 1 },
    ],
    moodText: '糟香浓郁的五花肉夹进热馍里，地道金城年味一下就出来了',
    note: '兰州特色岁末年菜，肥而不腻、配馍极香。',
  },
  {
    id: 'fest_bj_mustard_cabbage_pot',
    name: '京味芥末墩配酱肘拼盘',
    aliases: ['芥末墩拼盘', '京味芥末墩', '酱肘拼盘'],
    tier: 'chef',
    festivalIds: ['xiaonian_north', 'chuxi', 'spring_festival'],
    cityTag: '北京',
    minutes: 50,
    fuelCost: 3,
    foodGain: 58,
    funGain: 18,
    suggestedPrice: 46,
    ingredients: [
      { label: '大白菜', anyOf: ['cabbage'], qty: 1 },
      { label: '黑猪猪肉', anyOf: ['pork'], qty: 1 },
      { label: '甜面酱/香葱', anyOf: ['sweet_sauce', 'scallion'], qty: 1 },
    ],
    moodText: '脆爽微冲的芥末墩搭上酱香肘片，地道老北京年席味儿',
    note: '北京特色岁末年菜，酸甜脆爽配浓香酱肉。',
  },
  {
    id: 'fest_hz_winter_bamboo_duck',
    name: '杭帮冬笋酱鸭暖煲',
    aliases: ['冬笋酱鸭煲', '杭帮酱鸭暖煲'],
    tier: 'feast',
    festivalIds: ['xiaonian_south', 'chuxi', 'spring_festival'],
    cityTag: '杭州',
    minutes: 75,
    fuelCost: 4,
    foodGain: 68,
    funGain: 24,
    energyGain: 5,
    suggestedPrice: 72,
    ingredients: [
      { label: '冷鲜鸭肉', anyOf: ['duck_meat'], qty: 1 },
      { label: '茭白/香菇', anyOf: ['wild_rice_stem', 'mushroom'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '琥珀色酱鸭在砂锅里和鲜嫩菌笋慢炖，满屋都是江南年香',
    note: '杭州特色岁末年菜，温润咸鲜最宜冬夜围炉。',
  },
  // -------- P3 全年中外节庆与双城年菜 17 道（严格对齐 SPEC-P3 §4.2 与 llfe item-guides.ts） --------
  {
    id: 'fest_cd_cured_pork_pot',
    name: '巴蜀腊肉冬笋锅',
    aliases: ['腊肉冬笋锅', '巴蜀腊肉锅', '成都年菜腊肉锅'],
    tier: 'feast',
    festivalIds: ['xiaonian_south', 'chuxi', 'spring_festival'],
    cityTag: '成都',
    minutes: 75,
    fuelCost: 4,
    foodGain: 70,
    funGain: 25,
    suggestedPrice: 74,
    ingredients: [
      { label: '黑猪猪肉', anyOf: ['pork'], qty: 2 },
      { label: '茭白/白萝卜', anyOf: ['wild_rice_stem', 'radish'], qty: 1 },
      { label: '花椒料包/茄子辣椒', anyOf: ['spice_pack', 'eggplant'], qty: 1 },
    ],
    moodText: '烟熏腊肉配脆嫩冬笋炖出一锅红润鲜香，巴蜀年味扑鼻而来',
    note: '成都限定年菜，腊香厚重、配时蔬爽脆解腻。',
  },
  {
    id: 'fest_gz_poon_choi',
    name: '广府团圆盆菜',
    aliases: ['广府盆菜', '团圆盆菜', '广州盆菜'],
    tier: 'feast',
    festivalIds: ['xiaonian_south', 'chuxi', 'spring_festival'],
    cityTag: '广州',
    minutes: 90,
    fuelCost: 5,
    foodGain: 78,
    funGain: 28,
    energyGain: 6,
    suggestedPrice: 86,
    ingredients: [
      { label: '土鸡肉/冷鲜鸭肉', anyOf: ['chicken_meat', 'duck_meat'], qty: 1 },
      { label: '黑猪猪肉', anyOf: ['pork'], qty: 1 },
      { label: '鲜青虾', anyOf: ['river_shrimp'], qty: 1 },
      { label: '白萝卜/香菇', anyOf: ['radish', 'mushroom'], qty: 1 },
    ],
    moodText: '层层码满山海珍味的大盆菜滚热端上桌，满堂盆满钵满',
    note: '广州限定年菜，料足汤醇、一家围坐最应景。',
  },
  {
    id: 'fest_epiphany_king_cake',
    name: '主显节国王杏仁酥饼',
    aliases: ['国王饼', '杏仁酥饼', '主显节国王饼'],
    tier: 'chef',
    festivalIds: ['epiphany'],
    needEquip: 'oven',
    minutes: 55,
    fuelCost: 3,
    foodGain: 50,
    funGain: 22,
    suggestedPrice: 46,
    ingredients: [
      { label: '冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '鲜鸡蛋', anyOf: ['egg'], qty: 1 },
      { label: '鲜牛奶', anyOf: ['milk'], qty: 1 },
      { label: '百花蜜', anyOf: ['honey'], qty: 1 },
    ],
    moodText: '酥脆金黄的国王饼切开来满是坚果蜜香，冬日午后一下就亮堂了',
    note: '主显节烤箱甜点，食用时可触发单次瓷偶/蚕豆彩蛋（成就感 +4，不折现）。',
  },
  {
    id: 'fest_valentine_berry_mousse',
    name: '玫瑰蓝莓双莓甜杯',
    aliases: ['双莓甜杯', '玫瑰蓝莓杯', '情人节甜杯'],
    tier: 'simple',
    festivalIds: ['valentine'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 34,
    funGain: 18,
    suggestedPrice: 24,
    ingredients: [
      { label: '草莓/蓝莓', anyOf: ['strawberry', 'blueberry'], qty: 1 },
      { label: '鲜牛奶', anyOf: ['milk'], qty: 1 },
      { label: '百花蜜', anyOf: ['honey'], qty: 1 },
    ],
    moodText: '舀一勺酸甜沁凉的双莓甜杯，心口都跟着轻盈起来',
    note: '情人节限定简食甜品，无需厨师证，愉悦感很高。',
  },
  {
    id: 'fest_qingming_qingtuan',
    name: '青草豆沙糯米青团',
    aliases: ['青团', '豆沙青团', '清明青团'],
    tier: 'simple',
    festivalIds: ['qingming'],
    minutes: 30,
    fuelCost: 2,
    foodGain: 40,
    funGain: 15,
    suggestedPrice: 22,
    ingredients: [
      { label: '稻谷/大米', anyOf: ['rice'], qty: 1 },
      { label: '菠菜/薄荷', anyOf: ['spinach', 'mint'], qty: 1 },
      { label: '黄豆', anyOf: ['soybean'], qty: 1 },
    ],
    moodText: '油亮清香的青团软糯不粘牙，尝一口就是春天踏青的味道',
    note: '清明限定简食，复用时令绿叶草香，无需厨师证。',
  },
  {
    id: 'fest_easter_hot_cross_bun',
    name: '复活节十字香料甜包',
    aliases: ['十字甜包', '复活节甜包', '香料甜包'],
    tier: 'chef',
    festivalIds: ['easter'],
    needEquip: 'oven',
    minutes: 50,
    fuelCost: 3,
    foodGain: 48,
    funGain: 19,
    suggestedPrice: 40,
    ingredients: [
      { label: '冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '鲜牛奶', anyOf: ['milk'], qty: 1 },
      { label: '鲜鸡蛋', anyOf: ['egg'], qty: 1 },
      { label: '巨峰葡萄/无花果', anyOf: ['grape', 'fig'], qty: 1 },
    ],
    moodText: '刚出炉的十字甜包裹着果干与暖香，掰开时热气直冒',
    note: '复活节烤箱烘焙，果干绵甜配暖香麦面。',
  },
  {
    id: 'fest_dragon_boat_zongzi',
    name: '箬香鲜肉蛋黄粽',
    aliases: ['鲜肉蛋黄粽', '端午肉粽', '蛋黄粽'],
    tier: 'chef',
    festivalIds: ['dragon_boat'],
    minutes: 55,
    fuelCost: 3,
    foodGain: 60,
    funGain: 17,
    suggestedPrice: 42,
    ingredients: [
      { label: '稻谷/大米', anyOf: ['rice'], qty: 1 },
      { label: '黑猪猪肉', anyOf: ['pork'], qty: 1 },
      { label: '青壳鸭蛋/鲜鸡蛋', anyOf: ['duck_egg', 'egg'], qty: 1 },
    ],
    moodText: '解开粽叶满屋箬香，油润糯米裹着咸香肉丁与蛋黄',
    note: '端午全国经典，扎实管饱。',
  },
  {
    id: 'fest_gz_dragon_boat_rice',
    name: '珠江端阳龙船饭',
    aliases: ['龙船饭', '端阳龙船饭', '广州龙船饭'],
    tier: 'feast',
    festivalIds: ['dragon_boat'],
    cityTag: '广州',
    minutes: 70,
    fuelCost: 4,
    foodGain: 72,
    funGain: 24,
    energyGain: 5,
    suggestedPrice: 70,
    ingredients: [
      { label: '稻谷/大米', anyOf: ['rice'], qty: 1 },
      { label: '黑猪猪肉', anyOf: ['pork'], qty: 1 },
      { label: '鲜青虾', anyOf: ['river_shrimp'], qty: 1 },
      { label: '香菇/甜玉米', anyOf: ['mushroom', 'corn'], qty: 1 },
    ],
    moodText: '粒粒油亮喷香的端阳龙船饭盛满大碗，划完龙舟吃一顿浑身是劲',
    note: '广州端午限定硬菜，鲜香饱满且提振精力。',
  },
  {
    id: 'fest_qixi_qiaoguo',
    name: '七夕蜜糖酥巧果',
    aliases: ['巧果', '蜜糖巧果', '七夕巧果'],
    tier: 'simple',
    festivalIds: ['qixi'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 36,
    funGain: 16,
    suggestedPrice: 22,
    ingredients: [
      { label: '冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '百花蜜', anyOf: ['honey'], qty: 1 },
      { label: '鲜鸡蛋', anyOf: ['egg'], qty: 1 },
    ],
    moodText: '酥脆喷香的巧果沾着蜜香，抬头看看夏夜星河心情舒畅',
    note: '七夕限定简食，无需厨师证，酥脆香甜。',
  },
  {
    id: 'fest_mid_autumn_mooncake',
    name: '桂花莲蓉蛋黄月饼',
    aliases: ['蛋黄月饼', '莲蓉月饼', '中秋月饼'],
    tier: 'chef',
    festivalIds: ['mid_autumn'],
    needEquip: 'oven',
    minutes: 55,
    fuelCost: 3,
    foodGain: 48,
    funGain: 22,
    suggestedPrice: 48,
    ingredients: [
      { label: '冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '浅滩嫩莲藕', anyOf: ['lotus'], qty: 1 },
      { label: '青壳鸭蛋/鲜鸡蛋', anyOf: ['duck_egg', 'egg'], qty: 1 },
      { label: '洋甘菊桂花/百花蜜', anyOf: ['chamomile', 'honey'], qty: 1 },
    ],
    moodText: '切开一块油润起沙的莲蓉蛋黄月饼，秋夜桂花香透满窗台',
    note: '中秋烤箱甜点，赏月配热茶最妥帖。',
  },
  {
    id: 'fest_chongyang_cake',
    name: '重阳栗子桂花糕',
    aliases: ['重阳糕', '栗子桂花糕', '重阳栗子糕'],
    tier: 'simple',
    festivalIds: ['chongyang'],
    minutes: 30,
    fuelCost: 2,
    foodGain: 40,
    funGain: 16,
    suggestedPrice: 24,
    ingredients: [
      { label: '稻谷/大米', anyOf: ['rice'], qty: 1 },
      { label: '板栗/蜜薯红薯', anyOf: ['chestnut', 'sweet_potato'], qty: 1 },
      { label: '洋甘菊桂花/百花蜜', anyOf: ['chamomile', 'honey'], qty: 1 },
    ],
    moodText: '绵密清甜的重阳栗子桂花糕带着秋高气爽的桂香，登高归来正合口',
    note: '重阳限定简食，无需厨师证，软糯温润。',
  },
  {
    id: 'fest_halloween_barmbrack',
    name: '万圣节占卜果干甜包',
    aliases: ['占卜甜包', '万圣节面包', '果干占卜包'],
    tier: 'chef',
    festivalIds: ['halloween'],
    needEquip: 'oven',
    minutes: 50,
    fuelCost: 3,
    foodGain: 50,
    funGain: 21,
    suggestedPrice: 44,
    ingredients: [
      { label: '冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '板栗南瓜', anyOf: ['pumpkin'], qty: 1 },
      { label: '巨峰葡萄/无花果', anyOf: ['grape', 'fig'], qty: 1 },
      { label: '鲜鸡蛋', anyOf: ['egg'], qty: 1 },
    ],
    moodText: '南瓜与果干的暖甜面包刚切开，满屋都是有趣的秋夜占卜气氛',
    note: '万圣节烤箱甜点，食用时可触发占卜彩蛋（金环/福签/豆子/布条，不折现）。',
  },
  {
    id: 'fest_thanksgiving_roast_poultry',
    name: '感恩节香草烤全禽',
    aliases: ['香草烤全禽', '感恩节烤禽', '烤全禽'],
    tier: 'feast',
    festivalIds: ['thanksgiving'],
    needEquip: 'oven',
    minutes: 85,
    fuelCost: 5,
    foodGain: 76,
    funGain: 26,
    suggestedPrice: 78,
    ingredients: [
      { label: '土鸡肉/冷鲜鸭肉', anyOf: ['chicken_meat', 'duck_meat'], qty: 2 },
      { label: '板栗南瓜/黄心土豆', anyOf: ['pumpkin', 'potato'], qty: 1 },
      { label: '香葱与罗勒/甜脆胡萝卜', anyOf: ['scallion', 'carrot'], qty: 1 },
    ],
    moodText: '烤得焦香流汁的香草全禽配时蔬出炉，满桌都是丰收与感恩的暖意',
    note: '感恩节烤箱硬菜，食用时可触发拔许愿骨彩蛋（大头成就感 +4 / 小头惬意 +4）。',
  },
  {
    id: 'fest_winter_solstice_mutton_soup',
    name: '冬至当归萝卜暖羊汤',
    aliases: ['冬至羊汤', '萝卜暖羊汤', '当归羊汤'],
    tier: 'chef',
    festivalIds: ['winter_solstice'],
    minutes: 55,
    fuelCost: 3,
    foodGain: 62,
    funGain: 19,
    energyGain: 6,
    suggestedPrice: 48,
    ingredients: [
      { label: '冷鲜精选羊肉', anyOf: ['mutton'], qty: 1 },
      { label: '水润白萝卜', anyOf: ['radish'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '奶白滚烫的萝卜羊汤喝下肚，数九寒天从指尖暖到心头',
    note: '冬至经典暖身汤，高饱腹并恢复精力。',
  },
  {
    id: 'fest_christmas_mulled_wine_cake',
    name: '圣诞热红果肉桂甜点',
    aliases: ['热红果甜点', '圣诞肉桂甜点', '肉桂果干点'],
    tier: 'chef',
    festivalIds: ['christmas'],
    needEquip: 'oven',
    minutes: 50,
    fuelCost: 3,
    foodGain: 48,
    funGain: 23,
    suggestedPrice: 46,
    ingredients: [
      { label: '巨峰葡萄/冰糖翠冠梨', anyOf: ['grape', 'pear'], qty: 1 },
      { label: '冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '百花蜜/蜜香小金桔', anyOf: ['honey', 'kumquat'], qty: 1 },
    ],
    moodText: '暖呼呼的果香肉桂甜点配着窗外冬色，节日氛围一下拉满',
    note: '圣诞限定烤箱甜点，果香浓郁、愉悦度很高。',
  },
  {
    id: 'fest_nye_toshikoshi_soba',
    name: '跨年清汤荞麦长寿面',
    aliases: ['跨年荞麦面', '清汤长寿面', '跨年面'],
    tier: 'simple',
    festivalIds: ['new_years_eve', 'new_year'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 42,
    funGain: 16,
    suggestedPrice: 22,
    ingredients: [
      { label: '冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
      { label: '鲜鸡蛋/椴木鲜香菇', anyOf: ['egg', 'mushroom'], qty: 1 },
    ],
    moodText: '跨年夜嗦完一碗清鲜暖烫的长寿面，把旧岁烦闷轻轻翻篇',
    note: '跨年迎新限定简食，无需厨师证，食用时触发跨年迎新彩蛋。',
  },
  {
    id: 'fest_nye_twelve_grapes',
    name: '跨年十二颗紫葡萄许愿饮',
    aliases: ['十二颗紫葡萄', '跨年葡萄饮', '许愿葡萄饮'],
    tier: 'simple',
    festivalIds: ['new_years_eve', 'new_year'],
    minutes: 15,
    fuelCost: 1,
    foodGain: 28,
    funGain: 19,
    suggestedPrice: 20,
    ingredients: [
      { label: '巨峰紫葡萄', anyOf: ['grape'], qty: 1 },
      { label: '清凉薄荷/百花蜜', anyOf: ['mint', 'honey'], qty: 1 },
    ],
    moodText: '跟着倒数一口气抿下十二颗清甜紫葡萄，把新年十二个月的心愿都许满',
    note: '跨年迎新限定饮品，无需厨师证，食用时触发 12 声钟响许愿彩蛋。',
  },
];

const FESTIVAL_RECIPE_ID_SET = new Set(FESTIVAL_RECIPES.map((r) => r.id));

export function isFestivalRecipeId(id: string): boolean {
  return FESTIVAL_RECIPE_ID_SET.has(String(id || '').trim());
}

/** 按给定本地日期返回当前窗口期内激活的岁末年菜。 */
export function getActiveFestivalRecipes(
  dateKey: string,
  opts: { maxPhase?: 'p1' | 'p3' } = {},
): RecipeDef[] {
  const hits = resolveActiveFestivals(dateKey, opts);
  if (!hits.length) return [];
  const activeIds = new Set<string>(hits.map((h) => h.def.id));
  return FESTIVAL_RECIPES.filter((r) => (r.festivalIds ?? []).some((fid) => activeIds.has(fid)));
}

export function countFestivalRecipesById(festivalId: string): number {
  return FESTIVAL_RECIPES.filter((r) => (r.festivalIds ?? []).includes(festivalId)).length;
}

export interface FestivalRecipePreviewItem {
  id: string;
  name: string;
  tier: 'simple' | 'chef' | 'feast';
  festivalIds: readonly string[];
  festivalNames: string[];
  cityTag?: '兰州' | '北京' | '杭州' | '成都' | '广州';
  windowText: string;
  daysLeft: number;
  openDateKey: string;
  isActive: boolean;
  openForCooking: boolean;
  unlocked: boolean;
  lockReason: string;
  fuelCost: number;
  minutes: number;
  suggestedPrice: number;
  ingredients: Array<{
    label: string;
    anyOf: readonly string[];
    need: number;
    have: number;
    ok: boolean;
    hint: string;
  }>;
  missingLabels: string[];
  note: string;
}

export interface FestivalRecipeGroup {
  festivalId: string;
  festivalName: string;
  region: string;
  windowText: string;
  daysLeft: number;
  isActive: boolean;
  openForCooking: boolean;
  recipes: FestivalRecipePreviewItem[];
}

type FestivalPreviewHostState = Parameters<typeof evaluateRecipe>[0];

function toFestivalPreviewItem(
  state: FestivalPreviewHostState,
  recipe: RecipeDef,
  dateKey: string,
): FestivalRecipePreviewItem {
  const win = resolveFestivalWindowForIds(recipe.festivalIds ?? [], dateKey);
  const ev = evaluateRecipe(state, recipe);
  const ingredients = ev.ingredients.map((ing) => ({
    label: ing.label,
    anyOf: ing.anyOf,
    need: ing.need,
    have: ing.have,
    ok: ing.ok,
    hint: ing.ok ? '' : prepIngredientHint(ing.anyOf),
  }));
  return {
    id: recipe.id,
    name: recipe.name,
    tier: recipe.tier,
    festivalIds: recipe.festivalIds ?? [],
    festivalNames: win.festivalNames,
    ...(recipe.cityTag ? { cityTag: recipe.cityTag } : {}),
    windowText: win.windowText,
    daysLeft: win.daysLeft,
    openDateKey: win.openDateKey,
    isActive: win.isActive,
    openForCooking: win.isActive,
    unlocked: ev.unlocked,
    lockReason: ev.lockReason,
    fuelCost: recipe.fuelCost,
    minutes: recipe.minutes,
    suggestedPrice: recipe.suggestedPrice,
    ingredients,
    missingLabels: ev.missingLabels,
    note: recipe.note,
  };
}

/** 未来 withinDays 天内即将开放、但当前窗口尚未激活的节庆限定菜（供提前备料，不混入可做列表）。 */
export function buildUpcomingFestivalRecipePreviews(
  state: FestivalPreviewHostState,
  dateKey: string,
  withinDays = 14,
): FestivalRecipePreviewItem[] {
  const out: FestivalRecipePreviewItem[] = [];
  for (const r of FESTIVAL_RECIPES) {
    const item = toFestivalPreviewItem(state, r, dateKey);
    if (item.isActive) continue;
    if (item.daysLeft > 0 && item.daysLeft <= withinDays) out.push(item);
  }
  out.sort((a, b) => a.daysLeft - b.daysLeft || a.name.localeCompare(b.name, 'zh'));
  return out;
}

/** 按主节庆分组的全部 29 道节庆限定菜只读图鉴（每道菜仅归入主组，总数严格 === 29）。
 * 组标题表示图鉴归属的主节日；组窗口/开放状态按组内菜谱实际涉及的全部节庆窗口汇总，避免主节日单一窗口与组内菜开放状态矛盾。 */
export function buildAllFestivalRecipeGroups(
  state: FestivalPreviewHostState,
  dateKey: string,
): FestivalRecipeGroup[] {
  const map = new Map<string, FestivalRecipeGroup>();
  const groupIds = new Map<string, Set<string>>();
  for (const r of FESTIVAL_RECIPES) {
    const primaryId = r.festivalIds?.[0] ?? 'festival';
    const def = FESTIVAL_BY_ID[primaryId as FestivalId];
    const item = toFestivalPreviewItem(state, r, dateKey);
    let grp = map.get(primaryId);
    if (!grp) {
      grp = {
        festivalId: primaryId,
        festivalName: def?.name ?? primaryId,
        region: def?.region ?? 'cn',
        windowText: '',
        daysLeft: 999,
        isActive: false,
        openForCooking: false,
        recipes: [],
      };
      map.set(primaryId, grp);
      groupIds.set(primaryId, new Set());
    }
    for (const fid of r.festivalIds ?? []) groupIds.get(primaryId)!.add(fid);
    grp.recipes.push(item);
  }
  for (const [primaryId, grp] of map) {
    const ids = [...(groupIds.get(primaryId) ?? new Set([primaryId]))];
    const grpWin = resolveFestivalWindowForIds(ids, dateKey);
    grp.windowText = grpWin.windowText;
    grp.daysLeft = grpWin.daysLeft;
    grp.isActive = grpWin.isActive;
    grp.openForCooking = grpWin.isActive;
  }
  const list = Array.from(map.values());
  list.sort((a, b) => (a.isActive === b.isActive ? a.daysLeft - b.daysLeft : (a.isActive ? -1 : 1)));
  return list;
}

/** 生成 life_cook(action="browse", category="festivals") 纯中文分组图鉴文本（区分主节日归属/开放窗口/材料齐备）。 */
export function buildFestivalBrowseText(state: FestivalPreviewHostState, dateKey: string): string {
  const groups = buildAllFestivalRecipeGroups(state, dateKey);
  const total = groups.reduce((s, g) => s + g.recipes.length, 0);
  const blocks = groups.map((g) => {
    const status = g.openForCooking
      ? '组内菜谱窗口开放中'
      : (g.daysLeft >= 999 ? '下一年度历法待更新' : `节庆窗口未开（距节日本日 ${g.daysLeft} 天）`);
    const rows = g.recipes.map((r) => {
      const material = r.unlocked ? (r.missingLabels.length === 0 ? '材料齐·可做' : '缺料待备') : `未解锁(${r.lockReason})`;
      const rStat = r.openForCooking
        ? material
        : (r.unlocked
            ? (r.daysLeft >= 999 ? '窗口待更新' : `窗口未开（距节日本日 ${r.daysLeft} 天）`)
            : `未解锁(${r.lockReason})`);
      const ingTxt = r.ingredients.map((i) => `${i.label} ${i.have}/${i.need}${!i.ok && i.hint ? `(${i.hint})` : ''}`).join('、');
      return `  - ${r.name}${r.cityTag ? `·${r.cityTag}` : ''} [${rStat}]（窗口 ${r.windowText}）：${ingTxt}`;
    });
    return `◆ 主节日：${g.festivalName}（组内开放窗口 ${g.windowText || '节庆期间'} · ${status}）\n${rows.join('\n')}`;
  });
  return `【全年节庆限定菜谱图鉴 · 共 ${total} 道】（节庆菜严格仅在对应节庆窗口开放烹饪，非节庆期可提前备齐材料）：\n${blocks.join('\n')}`;
}

export interface DumplingFortuneResult {
  kind: 'coin' | 'sweet' | 'plain';
  moodlet: { source: string; text: string; kind: 'good'; hours: number } | null;
  facetDelta: { pride?: number; cozy?: number } | null;
  extraFun: number;
  note: string;
}

/**
 * 守岁福气水饺彩蛋掷骰（仅在真正食用 mode='eat' / eat_dish 时调用）：
 * - r < 0.18：福气硬币（绝不发钱，只加 moodlet + 情绪）
 * - 0.18 <= r < 0.40：桂花红糖心
 * - r >= 0.40：普通福饺
 */
export function rollDumplingFortune(rnd: () => number = Math.random): DumplingFortuneResult {
  const raw = Number(rnd());
  const r = Number.isFinite(raw) ? Math.max(0, Math.min(0.999999, raw)) : 0.5;
  if (r < 0.18) {
    return {
      kind: 'coin',
      moodlet: {
        source: 'fest_lucky_coin',
        text: '咬到了饺子里的福气硬币，新年手气准旺',
        kind: 'good',
        hours: 24,
      },
      facetDelta: { pride: 4, cozy: 2 },
      extraFun: 0,
      note: '咬到一枚洗净的福气硬币，新年手气准旺！（纪念彩头，不折现）',
    };
  }
  if (r < 0.40) {
    return {
      kind: 'sweet',
      moodlet: {
        source: 'fest_sweet_dumpling',
        text: '咬到了桂花红糖心的甜饺子，甜到心里去了',
        kind: 'good',
        hours: 12,
      },
      facetDelta: { cozy: 5 },
      extraFun: 6,
      note: '咬到一颗桂花红糖心甜饺子，满口暖甜喜庆！',
    };
  }
  return {
    kind: 'plain',
    moodlet: null,
    facetDelta: null,
    extraFun: 0,
    note: '',
  };
}

/** 单次食用节庆彩蛋的正面情绪增量封顶保护（合计 <= 10）。 */
export function capPositiveFacetDelta(
  delta: { pride?: number; cozy?: number; focus?: number } | null | undefined,
  maxSum = 10,
): { pride?: number; cozy?: number; focus?: number } | null {
  if (!delta) return null;
  const keys: Array<'pride' | 'cozy' | 'focus'> = ['pride', 'cozy', 'focus'];
  let remaining = Math.max(0, Math.floor(maxSum));
  const out: { pride?: number; cozy?: number; focus?: number } = {};
  let any = false;
  for (const k of keys) {
    const raw = Number(delta[k]);
    if (!Number.isFinite(raw) || raw <= 0) continue;
    const take = Math.min(Math.round(raw), remaining);
    if (take > 0) {
      out[k] = take;
      remaining -= take;
      any = true;
    }
  }
  return any ? out : null;
}

/**
 * 将「正餐基础 + 节庆彩蛋」整次食用的正面 moodFacets 总增量联合封顶至 maxSum（默认 10）。
 * 不影响其它未超限彩蛋或非节庆正餐。
 */
export function clampCombinedPositiveFacets(
  before: { cozy: number; focus: number; pride: number; fatigue: number; gloom: number },
  after: { cozy: number; focus: number; pride: number; fatigue: number; gloom: number },
  maxSum = 10,
): { cozy: number; focus: number; pride: number; fatigue: number; gloom: number } {
  const keys: Array<'cozy' | 'focus' | 'pride'> = ['cozy', 'focus', 'pride'];
  let remaining = Math.max(0, Math.floor(maxSum));
  const out = { ...after };
  for (const k of keys) {
    const diff = after[k] - before[k];
    if (diff > 0) {
      const keep = Math.min(diff, remaining);
      out[k] = before[k] + keep;
      remaining -= keep;
    }
  }
  return out;
}

export interface FestivalDishEggResult {
  eggId: string;
  label: string;
  moodlet: { source: string; text: string; kind: 'good'; hours: number };
  facetDelta: { pride?: number; cozy?: number; focus?: number } | null;
  note: string;
}

export const FESTIVAL_DISH_EGG_IDS: ReadonlySet<string> = new Set([
  'fest_epiphany_king_cake',
  'fest_halloween_barmbrack',
  'fest_thanksgiving_roast_poultry',
  'fest_nye_toshikoshi_soba',
  'fest_nye_twelve_grapes',
]);

/**
 * P3 节庆彩蛋菜掷骰（严格仅在真正食用 mode='eat' / eat_dish 时调用，绝不在 mode='store' 提前触发）。
 * 纯纪念与情绪反馈，零印钱、零可转卖实物，单次正面 moodFacets 合计 <= 10。
 */
export function rollFestivalDishEgg(
  recipeId: string,
  rnd: () => number = Math.random,
): FestivalDishEggResult | null {
  const raw = Number(rnd());
  const r = Number.isFinite(raw) ? Math.max(0, Math.min(0.999999, raw)) : 0.5;
  switch (recipeId) {
    case 'fest_epiphany_king_cake': {
      const hitFigurine = r < 0.35;
      const label = hitFigurine ? '国王饼瓷偶彩蛋' : '国王饼蚕豆彩蛋';
      const note = hitFigurine
        ? '在国王杏仁酥饼里切到了一枚小瓷偶，戴上纸皇冠喜提今日份好彩头！（纪念彩头，不折现）'
        : '在国王杏仁酥饼里切到了一粒小蚕豆，约定下回再请大家吃甜点！（纪念彩头，不折现）';
      return {
        eggId: hitFigurine ? 'king_figurine' : 'king_fava',
        label,
        moodlet: { source: 'fest_epiphany_egg', text: label, kind: 'good', hours: 18 },
        facetDelta: capPositiveFacetDelta({ pride: 4 }, 10),
        note,
      };
    }
    case 'fest_halloween_barmbrack': {
      const signs = [
        { id: 'ring', label: '占卜金环签', text: '切到金环签，预示近期好事成双、缘分渐近。' },
        { id: 'token', label: '占卜福签', text: '切到福气铜钱签，寓意手头宽裕、诸事顺遂。（纪念彩头，不折现）' },
        { id: 'pea', label: '占卜豆子签', text: '切到小豆子签，提醒放慢脚步先攒好精力。' },
        { id: 'rag', label: '占卜布条签', text: '切到布条签，记着把好东西留到最值当的一刻。' },
      ];
      const pick = signs[Math.min(signs.length - 1, Math.floor(r * signs.length))]!;
      return {
        eggId: `barmbrack_${pick.id}`,
        label: pick.label,
        moodlet: { source: 'fest_barmbrack_egg', text: pick.text, kind: 'good', hours: 18 },
        facetDelta: capPositiveFacetDelta({ cozy: 3 }, 10),
        note: pick.text,
      };
    }
    case 'fest_thanksgiving_roast_poultry': {
      const big = r < 0.5;
      const label = big ? '许愿骨大头' : '许愿骨暖心签';
      const note = big
        ? '拔到大头许愿骨，把来年心愿稳稳写进手账里。'
        : '拔到小头也收获满桌温暖祝福，心底暖乎乎的。';
      return {
        eggId: big ? 'wishbone_big' : 'wishbone_small',
        label,
        moodlet: { source: 'fest_wishbone_egg', text: note, kind: 'good', hours: 18 },
        facetDelta: capPositiveFacetDelta(big ? { pride: 4 } : { cozy: 4 }, 10),
        note,
      };
    }
    case 'fest_nye_toshikoshi_soba': {
      const note = '跨年清汤荞麦长寿面咽下最后一口，把旧岁的疲惫轻轻翻篇，迎来清爽新一年。';
      return {
        eggId: 'nye_soba',
        label: '跨年迎新长寿面',
        moodlet: { source: 'fest_nye_soba', text: note, kind: 'good', hours: 18 },
        facetDelta: capPositiveFacetDelta({ cozy: 3, pride: 2 }, 10),
        note,
      };
    }
    case 'fest_nye_twelve_grapes': {
      const note = '随着跨年十二声钟响一颗颗吃下紫葡萄，把新年的十二个月祝福都稳稳收好。';
      return {
        eggId: 'nye_twelve_grapes',
        label: '十二声钟响许愿饮',
        moodlet: { source: 'fest_nye_grapes', text: note, kind: 'good', hours: 18 },
        facetDelta: capPositiveFacetDelta({ cozy: 4 }, 10),
        note,
      };
    }
    default:
      return null;
  }
}

/** 除夕或春节窗口内，食用年年有余红烧整鱼可写入第一段留余。 */
export function isFishSurplusEligibleDate(dateKey: string): boolean {
  return resolveActiveFestivals(dateKey).some(
    (h) => h.def.id === 'chuxi' || h.def.id === 'spring_festival',
  );
}

/** 查询词是否指向砂锅留余整鱼二段。 */
export function matchesFishSurplusQuery(query: string): boolean {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return false;
  return q.includes('留余')
    || q.includes('半尾')
    || q.includes('年年有余红烧整鱼')
    || q.includes('整鱼')
    || q === WHOLE_FISH_RECIPE_ID;
}
