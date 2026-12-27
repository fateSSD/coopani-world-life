/**
 * 全年 23 节庆与双城年菜（保留原 29 道独立菜 + 扩容至每节 ≥ 7 道、每节 ≥ 2 道新档可达家常菜）、
 * 守岁福气水饺硬币/糖心彩蛋、年年有余整鱼两段留余与 P3 节庆彩蛋菜机制。
 * 全部复用现存 35 种子 / 19 食用养殖产出 / 4 食用干货调料 ID，新增种子 = 0、新增养殖 = 0。
 */

import { evaluateRecipe, prepIngredientHint, type RecipeDef } from './recipes.ts';
import { FESTIVALS, FESTIVAL_BY_ID, resolveActiveFestivals, resolveFestivalWindowForIds, type FestivalDef, type FestivalId } from './festivals.ts';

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
  // -------- 23 节庆全量扩容（每节 ≥ 7 道，每节 ≥ 2 道新档单地/通用可买可达家常菜，冬至/元宵各 8 道） --------
  // 1. 腊八节（+6，总 7）
  {
    id: 'fest_laba_garlic_cabbage',
    name: '腊八翠蒜拌白菜',
    aliases: ['腊八拌白菜', '翠蒜拌白菜'],
    tier: 'simple',
    festivalIds: ['laba'],
    minutes: 20,
    fuelCost: 1,
    foodGain: 34,
    funGain: 13,
    suggestedPrice: 18,
    ingredients: [
      { label: '黄心大白菜', anyOf: ['cabbage'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
      { label: '甜脆胡萝卜', anyOf: ['carrot'], qty: 1 },
    ],
    moodText: '爽脆微酸的腊八白菜搭上清香翠蒜，开胃解腻正好配粥',
    note: '腊八限定家常菜，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_laba_yam_bean_porridge',
    name: '腊八紫薯黄豆暖粥',
    aliases: ['腊八紫薯粥', '紫薯黄豆暖粥'],
    tier: 'simple',
    festivalIds: ['laba'],
    minutes: 30,
    fuelCost: 2,
    foodGain: 42,
    funGain: 14,
    suggestedPrice: 20,
    ingredients: [
      { label: '紫薯/蜜薯红薯', anyOf: ['purple_yam', 'sweet_potato'], qty: 1 },
      { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 },
      { label: '水果甜玉米', anyOf: ['corn'], qty: 1 },
    ],
    moodText: '紫红绵密的杂粮暖粥端在手里，冬寒一下散了大半',
    note: '腊八限定家常暖粥，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_laba_tofu_mushroom',
    name: '腊八香菇烩冻豆腐',
    aliases: ['腊八烩冻豆腐', '香菇冻豆腐煲'],
    tier: 'simple',
    festivalIds: ['laba'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 40,
    funGain: 14,
    suggestedPrice: 22,
    ingredients: [
      { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 },
      { label: '椴木鲜香菇', anyOf: ['mushroom'], qty: 1 },
      { label: '鲜嫩小青菜', anyOf: ['bokchoy'], qty: 1 },
    ],
    moodText: '吸饱菌菇鲜汤的冻豆腐滚热弹牙，配着青菜吃得浑身暖融融',
    note: '腊八限定家常热菜，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_laba_noodles',
    name: '腊八臊子暖汤面',
    aliases: ['腊八面', '腊八臊子面'],
    tier: 'chef',
    festivalIds: ['laba'],
    minutes: 50,
    fuelCost: 3,
    foodGain: 58,
    funGain: 18,
    suggestedPrice: 42,
    ingredients: [
      { label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '猪肉/羊肉', anyOf: ['pork', 'mutton'], qty: 1 },
      { label: '白萝卜/胡萝卜', anyOf: ['radish', 'carrot'], qty: 1 },
    ],
    moodText: '酸香浓厚的腊八臊子浇满筋道热面，嗦一口暖到后背',
    note: '腊八传统面食，配菜丰盛、汤汁鲜醇。',
  },
  {
    id: 'fest_laba_mutton_radish_pot',
    name: '腊八萝卜焖暖羊煲',
    aliases: ['腊八暖羊煲', '腊八萝卜羊煲'],
    tier: 'chef',
    festivalIds: ['laba'],
    minutes: 55,
    fuelCost: 3,
    foodGain: 62,
    funGain: 19,
    suggestedPrice: 48,
    ingredients: [
      { label: '冷鲜精选羊肉', anyOf: ['mutton'], qty: 1 },
      { label: '水润白萝卜', anyOf: ['radish'], qty: 1 },
      { label: '花椒料包/香葱', anyOf: ['spice_pack', 'scallion'], qty: 1 },
    ],
    moodText: '焖得酥烂入味的羊肉配透亮白萝卜，腊月寒风全挡在门外',
    note: '腊八招牌砂锅硬菜，温补暖身。',
  },
  {
    id: 'fest_laba_braised_pork_chestnut',
    name: '腊八板栗红烧肉煲',
    aliases: ['腊八板栗肉煲', '腊八红烧肉'],
    tier: 'feast',
    festivalIds: ['laba'],
    minutes: 80,
    fuelCost: 5,
    foodGain: 74,
    funGain: 25,
    suggestedPrice: 74,
    ingredients: [
      { label: '黑猪猪肉', anyOf: ['pork'], qty: 2 },
      { label: '怀柔板栗仁', anyOf: ['chestnut'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '红亮浓香的五花肉裹着粉甜板栗仁，端上桌就是压场大菜',
    note: '腊八宴席硬菜，肥而不腻、甜咸交融。',
  },

  // 2. 北方小年（+3，总 7）
  {
    id: 'fest_xnn_malt_sweet_potato',
    name: '小年灶糖拔丝蜜薯',
    aliases: ['灶糖拔丝蜜薯', '小年拔丝红薯'],
    tier: 'simple',
    festivalIds: ['xiaonian_north'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 38,
    funGain: 16,
    suggestedPrice: 20,
    ingredients: [
      { label: '蜜薯红薯', anyOf: ['sweet_potato'], qty: 1 },
      { label: '洋甘菊桂花/百花蜜', anyOf: ['chamomile', 'honey'], qty: 1 },
    ],
    moodText: '拉出细长糖丝的金黄蜜薯外脆里绵，小年祭灶讨个甜嘴彩头',
    note: '北方小年限定家常甜菜，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_xnn_corn_pumpkin_cake',
    name: '小年玉米南瓜贴饼',
    aliases: ['小年贴饼子', '玉米南瓜贴饼'],
    tier: 'simple',
    festivalIds: ['xiaonian_north'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 42,
    funGain: 14,
    suggestedPrice: 22,
    ingredients: [
      { label: '水果甜玉米', anyOf: ['corn'], qty: 1 },
      { label: '板栗南瓜', anyOf: ['pumpkin'], qty: 1 },
      { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 },
    ],
    moodText: '锅边贴得焦黄喷香的玉米南瓜饼，咬开全是朴实清甜',
    note: '北方小年限定家常主食，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_xnn_mutton_scallion_bao',
    name: '小年葱香羊肉馅饼',
    aliases: ['小年羊肉馅饼', '葱香羊肉饼'],
    tier: 'chef',
    festivalIds: ['xiaonian_north'],
    minutes: 50,
    fuelCost: 3,
    foodGain: 60,
    funGain: 18,
    suggestedPrice: 44,
    ingredients: [
      { label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '冷鲜精选羊肉', anyOf: ['mutton'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '两面烙得金黄酥脆的羊肉馅饼咬开直冒鲜汁，北方小年正热闹',
    note: '北方小年招牌面点，皮薄馅足、葱香四溢。',
  },

  // 3. 南方小年（+2，总 7）
  {
    id: 'fest_xns_sweet_tangerine_tea',
    name: '小年桂花金桔甜露',
    aliases: ['小年金桔甜露', '桂花金桔露'],
    tier: 'simple',
    festivalIds: ['xiaonian_south'],
    minutes: 20,
    fuelCost: 1,
    foodGain: 32,
    funGain: 16,
    suggestedPrice: 20,
    ingredients: [
      { label: '蜜香小金桔', anyOf: ['kumquat'], qty: 1 },
      { label: '洋甘菊与桂花', anyOf: ['chamomile'], qty: 1 },
      { label: '蜜汁无花果', anyOf: ['fig'], qty: 1 },
    ],
    moodText: '酸甜温热的金桔桂花甜露润过喉咙，讨个大吉大利的好意头',
    note: '南方小年限定家常甜饮，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_xns_bamboo_mushroom_greens',
    name: '小年春笋香菇烧青菜',
    aliases: ['小年春笋青菜', '春笋香菇青菜'],
    tier: 'simple',
    festivalIds: ['xiaonian_south'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 38,
    funGain: 14,
    suggestedPrice: 22,
    ingredients: [
      { label: '水乡脆茭白/春笋干', anyOf: ['wild_rice_stem'], qty: 1 },
      { label: '椴木鲜香菇', anyOf: ['mushroom'], qty: 1 },
      { label: '鲜嫩小青菜', anyOf: ['bokchoy'], qty: 1 },
    ],
    moodText: '嫩绿油亮的青菜裹着菌菇与春笋鲜味，江南小年餐桌清爽提鲜',
    note: '南方小年限定家常时蔬，无需厨师证，新档单地种菜并购春笋干即可备齐。',
  },

  // 4. 立春（+6，总 7）
  {
    id: 'fest_lc_radish_bite',
    name: '立春脆萝卜咬春盘',
    aliases: ['立春咬春盘', '脆萝卜咬春'],
    tier: 'simple',
    festivalIds: ['lichun'],
    minutes: 15,
    fuelCost: 1,
    foodGain: 32,
    funGain: 13,
    suggestedPrice: 18,
    ingredients: [
      { label: '水润白萝卜', anyOf: ['radish'], qty: 1 },
      { label: '甜脆胡萝卜', anyOf: ['carrot'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '清甜多汁的萝卜片咬得咔嚓作响，把春天的第一口爽脆吃进肚里',
    note: '立春限定家常咬春菜，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_lc_spinach_corn_soup',
    name: '立春嫩菠菜玉米羹',
    aliases: ['立春菠菜羹', '嫩菠菜玉米羹'],
    tier: 'simple',
    festivalIds: ['lichun'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 38,
    funGain: 14,
    suggestedPrice: 20,
    ingredients: [
      { label: '鲜嫩菠菜', anyOf: ['spinach'], qty: 1 },
      { label: '水果甜玉米', anyOf: ['corn'], qty: 1 },
      { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 },
    ],
    moodText: '翠绿鹅黄相间的热羹柔滑清甜，喝下去满身都是轻快春气',
    note: '立春限定家常热羹，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_lc_mint_kumquat_cup',
    name: '立春薄荷金桔迎春茶',
    aliases: ['迎春金桔茶', '立春迎春茶'],
    tier: 'simple',
    festivalIds: ['lichun'],
    minutes: 15,
    fuelCost: 1,
    foodGain: 28,
    funGain: 16,
    suggestedPrice: 19,
    ingredients: [
      { label: '清凉薄荷', anyOf: ['mint'], qty: 1 },
      { label: '蜜香小金桔', anyOf: ['kumquat'], qty: 1 },
      { label: '洋甘菊与桂花', anyOf: ['chamomile'], qty: 1 },
    ],
    moodText: '柑橘清香混着新摘薄荷叶在热杯里散开，春困一下全跑光',
    note: '立春限定家常花果茶，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_lc_bamboo_shrimp_rolls',
    name: '立春笋丝青虾春卷',
    aliases: ['立春春卷', '笋丝青虾春卷'],
    tier: 'chef',
    festivalIds: ['lichun'],
    minutes: 45,
    fuelCost: 3,
    foodGain: 54,
    funGain: 19,
    suggestedPrice: 44,
    ingredients: [
      { label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '鲜青虾', anyOf: ['river_shrimp'], qty: 1 },
      { label: '水乡脆茭白/春笋干', anyOf: ['wild_rice_stem'], qty: 1 },
    ],
    moodText: '金黄酥脆的春卷咬开是弹嫩虾仁与清甜笋丝，满嘴都是立春鲜味',
    note: '立春招牌点心，酥香不油。',
  },
  {
    id: 'fest_lc_chicken_spring_greens',
    name: '立春时蔬滑炒鸡柳',
    aliases: ['立春滑炒鸡柳', '时蔬春炒鸡柳'],
    tier: 'chef',
    festivalIds: ['lichun'],
    minutes: 45,
    fuelCost: 3,
    foodGain: 56,
    funGain: 18,
    suggestedPrice: 42,
    ingredients: [
      { label: '冷鲜小禽肉', anyOf: ['chicken_meat'], qty: 1 },
      { label: '菠菜/小青菜', anyOf: ['spinach', 'bokchoy'], qty: 1 },
      { label: '椴木鲜香菇', anyOf: ['mushroom'], qty: 1 },
    ],
    moodText: '鲜嫩鸡柳配碧绿春蔬快火出锅，清爽鲜香特别下饭',
    note: '立春招牌热炒，荤素得宜。',
  },
  {
    id: 'fest_lc_carp_spring_stew',
    name: '立春春笋鲜焖肥青鱼',
    aliases: ['立春焖青鱼', '春笋焖青鱼'],
    tier: 'feast',
    festivalIds: ['lichun'],
    minutes: 75,
    fuelCost: 4,
    foodGain: 70,
    funGain: 24,
    suggestedPrice: 72,
    ingredients: [
      { label: '肥青鱼/鲜鱼', anyOf: ['black_carp', 'fresh_fish'], qty: 1 },
      { label: '水乡脆茭白/春笋干', anyOf: ['wild_rice_stem'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '春笋的清鲜全融进浓润鱼汤里，立春宴席头盘就靠这锅鲜',
    note: '立春宴席硬菜，汤鲜肉厚。',
  },

  // 5. 除夕 & 春节共享家常菜（+2，使除夕与春节均达 12 道且 ≥ 2 道新档可达 simple）
  {
    id: 'fest_ny_lucky_veg_pot',
    name: '守岁十全如意素什锦',
    aliases: ['如意素什锦', '守岁素什锦'],
    tier: 'simple',
    festivalIds: ['chuxi', 'spring_festival'],
    minutes: 30,
    fuelCost: 2,
    foodGain: 42,
    funGain: 16,
    suggestedPrice: 24,
    ingredients: [
      { label: '黄心大白菜', anyOf: ['cabbage'], qty: 1 },
      { label: '椴木鲜香菇', anyOf: ['mushroom'], qty: 1 },
      { label: '胡萝卜/金粒黄豆', anyOf: ['carrot', 'soybean'], qty: 1 },
    ],
    moodText: '满锅五彩时蔬鲜亮清爽，年席大鱼大肉间夹一筷子正顺口',
    note: '除夕/春节限定家常年菜，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_ny_kumquat_yam_sweet',
    name: '新春金桔紫薯团圆羹',
    aliases: ['金桔紫薯羹', '新春团圆甜羹'],
    tier: 'simple',
    festivalIds: ['chuxi', 'spring_festival'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 40,
    funGain: 17,
    suggestedPrice: 22,
    ingredients: [
      { label: '蜜香小金桔', anyOf: ['kumquat'], qty: 1 },
      { label: '紫薯/蜜薯红薯', anyOf: ['purple_yam', 'sweet_potato'], qty: 1 },
      { label: '洋甘菊与桂花', anyOf: ['chamomile'], qty: 1 },
    ],
    moodText: '紫润暖羹缀着金黄桔片和桂花香，讨个紫气东来大吉大利',
    note: '除夕/春节限定家常甜羹，无需厨师证，新档单地即可备齐。',
  },

  // 6. 破五（+6，总 7）
  {
    id: 'fest_pw_cabbage_tofu_rolls',
    name: '破五白菜豆干翡翠卷',
    aliases: ['破五翡翠卷', '白菜豆干卷'],
    tier: 'simple',
    festivalIds: ['powu'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 38,
    funGain: 14,
    suggestedPrice: 20,
    ingredients: [
      { label: '黄心大白菜', anyOf: ['cabbage'], qty: 1 },
      { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 },
      { label: '甜脆胡萝卜', anyOf: ['carrot'], qty: 1 },
    ],
    moodText: '碧玉般的白菜卷裹满豆香菜丝，寓意破五百财进门',
    note: '破五限定家常菜，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_pw_corn_potato_pie',
    name: '破五金元宝玉米薯饼',
    aliases: ['金元宝薯饼', '破五玉米薯饼'],
    tier: 'simple',
    festivalIds: ['powu'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 42,
    funGain: 15,
    suggestedPrice: 22,
    ingredients: [
      { label: '水果甜玉米', anyOf: ['corn'], qty: 1 },
      { label: '黄心土豆', anyOf: ['potato'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '煎得两面金黄的元宝薯饼香气扑鼻，迎财神讨个好彩头',
    note: '破五限定家常煎饼，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_pw_radish_mushroom_soup',
    name: '破五白萝卜香菇清汤',
    aliases: ['破五萝卜菌汤', '白萝卜香菇汤'],
    tier: 'simple',
    festivalIds: ['powu'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 38,
    funGain: 13,
    suggestedPrice: 20,
    ingredients: [
      { label: '水润白萝卜', anyOf: ['radish'], qty: 1 },
      { label: '椴木鲜香菇', anyOf: ['mushroom'], qty: 1 },
      { label: '鲜嫩小青菜', anyOf: ['bokchoy'], qty: 1 },
    ],
    moodText: '连日欢宴后喝碗清甜鲜亮的萝卜菌汤，肠胃一下舒坦许多',
    note: '破五限定家常清汤，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_pw_beef_eggplant_pot',
    name: '破五红火茄子焖牛腩',
    aliases: ['破五茄子牛腩', '红火焖牛腩'],
    tier: 'chef',
    festivalIds: ['powu'],
    minutes: 55,
    fuelCost: 3,
    foodGain: 62,
    funGain: 19,
    suggestedPrice: 48,
    ingredients: [
      { label: '精选牛肉', anyOf: ['beef'], qty: 1 },
      { label: '紫皮长茄与辣椒', anyOf: ['eggplant'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '软糯吸汁的紫茄衬着酥香牛腩，红火开市底气十足',
    note: '破五招牌硬菜，酱香浓郁、扎实饱腹。',
  },
  {
    id: 'fest_pw_pork_bamboo_noodle',
    name: '破五招财笋丝肉臊面',
    aliases: ['破五肉臊面', '招财笋丝面'],
    tier: 'chef',
    festivalIds: ['powu'],
    minutes: 50,
    fuelCost: 3,
    foodGain: 58,
    funGain: 18,
    suggestedPrice: 44,
    ingredients: [
      { label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '黑猪猪肉', anyOf: ['pork'], qty: 1 },
      { label: '水乡脆茭白/春笋干', anyOf: ['wild_rice_stem'], qty: 1 },
    ],
    moodText: '肉臊咸香搭着脆爽笋丝浇满热面，吃饱好迎新一年财运',
    note: '破五招牌面食，鲜香顺滑。',
  },
  {
    id: 'fest_pw_shrimp_golden_banquet',
    name: '破五金玉满堂青虾宴',
    aliases: ['破五青虾宴', '金玉满堂青虾'],
    tier: 'feast',
    festivalIds: ['powu'],
    minutes: 75,
    fuelCost: 5,
    foodGain: 72,
    funGain: 26,
    suggestedPrice: 76,
    ingredients: [
      { label: '鲜青虾', anyOf: ['river_shrimp'], qty: 2 },
      { label: '水果甜玉米', anyOf: ['corn'], qty: 1 },
      { label: '鲜嫩小青菜', anyOf: ['bokchoy'], qty: 1 },
    ],
    moodText: '红润弹牙的青虾配金黄玉米粒满盘生辉，寓意金玉满堂',
    note: '破五宴席大菜，鲜甜爽脆、喜庆满桌。',
  },

  // 7. 人日（+6，总 7；旧菜人日七宝清润羹已可单地达成）
  {
    id: 'fest_rr_greens_tofu_salad',
    name: '人日清拌七蔬豆腐',
    aliases: ['人日拌豆腐', '七蔬嫩豆腐'],
    tier: 'simple',
    festivalIds: ['renri'],
    minutes: 20,
    fuelCost: 1,
    foodGain: 36,
    funGain: 13,
    suggestedPrice: 19,
    ingredients: [
      { label: '鲜嫩菠菜', anyOf: ['spinach'], qty: 1 },
      { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '冰润嫩豆腐搭着碧绿菠菜碎，清雅爽口给正月初七添一份静气',
    note: '人日限定家常菜，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_rr_pumpkin_lily_porridge',
    name: '人日南瓜百合养胃粥',
    aliases: ['人日养胃粥', '南瓜百合粥'],
    tier: 'simple',
    festivalIds: ['renri'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 40,
    funGain: 15,
    suggestedPrice: 21,
    ingredients: [
      { label: '板栗南瓜', anyOf: ['pumpkin'], qty: 1 },
      { label: '蜜薯红薯/百合干', anyOf: ['sweet_potato', 'lily_dry'], qty: 1 },
      { label: '水果甜玉米', anyOf: ['corn'], qty: 1 },
    ],
    moodText: '金黄香甜的南瓜养胃粥润口温胃，人日正好歇歇肠胃',
    note: '人日限定家常暖粥，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_rr_bamboo_noodle',
    name: '人日鲜笋菌菇清汤面',
    aliases: ['人日清汤面', '人日长寿捞面'],
    tier: 'chef',
    festivalIds: ['renri'],
    minutes: 45,
    fuelCost: 3,
    foodGain: 54,
    funGain: 17,
    suggestedPrice: 40,
    ingredients: [
      { label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '水乡脆茭白/春笋干', anyOf: ['wild_rice_stem'], qty: 1 },
      { label: '椴木鲜香菇', anyOf: ['mushroom'], qty: 1 },
    ],
    moodText: '清亮菌汤托着细滑长面，人日吃面寓意安康顺遂',
    note: '人日招牌汤面，清爽鲜甜。',
  },
  {
    id: 'fest_rr_egg_spinach_roll',
    name: '人日翡翠蛋皮时蔬卷',
    aliases: ['人日蛋皮卷', '翡翠蛋皮时蔬卷'],
    tier: 'chef',
    festivalIds: ['renri'],
    minutes: 45,
    fuelCost: 3,
    foodGain: 52,
    funGain: 18,
    suggestedPrice: 38,
    ingredients: [
      { label: '鲜鸡蛋', anyOf: ['egg'], qty: 1 },
      { label: '鲜嫩菠菜', anyOf: ['spinach'], qty: 1 },
      { label: '甜脆胡萝卜', anyOf: ['carrot'], qty: 1 },
    ],
    moodText: '嫩黄蛋皮卷着脆爽双色时蔬切段码齐，看着就赏心悦目',
    note: '人日招牌冷热皆宜小菜，清鲜少油。',
  },
  {
    id: 'fest_rr_fish_radish_pot',
    name: '人日清炖鲜鲫萝卜锅',
    aliases: ['人日鲜鲫锅', '清炖鲫鱼萝卜锅'],
    tier: 'chef',
    festivalIds: ['renri'],
    minutes: 55,
    fuelCost: 3,
    foodGain: 60,
    funGain: 19,
    suggestedPrice: 46,
    ingredients: [
      { label: '鲜鲫鱼/鲜鱼', anyOf: ['crucian_fish', 'fresh_fish'], qty: 1 },
      { label: '水润白萝卜', anyOf: ['radish'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '乳白鲜鱼汤里浸着绵软白萝卜丝，鲜得清透又不厚腻',
    note: '人日招牌汤锅，温润滋养。',
  },
  {
    id: 'fest_rr_pigeon_mushroom_soup',
    name: '人日老鸽松茸清补盅',
    aliases: ['人日老鸽盅', '老鸽菌菇清补盅'],
    tier: 'feast',
    festivalIds: ['renri'],
    minutes: 80,
    fuelCost: 5,
    foodGain: 72,
    funGain: 25,
    suggestedPrice: 74,
    ingredients: [
      { label: '老鸽食材/土鸡肉', anyOf: ['pigeon_meat', 'chicken_meat'], qty: 1 },
      { label: '椴木鲜香菇', anyOf: ['mushroom'], qty: 1 },
      { label: '水润白萝卜', anyOf: ['radish'], qty: 1 },
    ],
    moodText: '隔水慢炖出清亮醇厚的滋补汤盅，初七人日把自己好好照顾一番',
    note: '人日宴席清补汤品，清鲜醇润。',
  },

  // 8. 元宵节（+7，总 8，逐名硬对齐规格书）
  {
    id: 'fest_ln_five_nut_yuanxiao',
    name: '滚雪球五仁甜元宵',
    aliases: ['五仁甜元宵', '滚雪球元宵'],
    tier: 'chef',
    festivalIds: ['lantern'],
    minutes: 45,
    fuelCost: 3,
    foodGain: 52,
    funGain: 19,
    suggestedPrice: 40,
    ingredients: [
      { label: '稻谷/冬小麦', anyOf: ['rice', 'wheat'], qty: 1 },
      { label: '金粒黄豆/板栗仁', anyOf: ['soybean', 'chestnut'], qty: 1 },
      { label: '百花蜜/洋甘菊桂花', anyOf: ['honey', 'chamomile'], qty: 1 },
    ],
    moodText: '手工摇滚出毛绒绒圆滚滚的五仁元宵，煮开汤白馅香满嘴甜脆',
    note: '元宵节北方传统摇制甜元宵，咬口丰盈。',
  },
  {
    id: 'fest_ln_red_sugar_bean_yuanxiao',
    name: '红糖豆沙软糯元宵',
    aliases: ['红糖豆沙元宵', '豆沙软糯元宵'],
    tier: 'simple',
    festivalIds: ['lantern'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 42,
    funGain: 17,
    suggestedPrice: 22,
    ingredients: [
      { label: '紫薯/红薯/稻谷', anyOf: ['purple_yam', 'sweet_potato', 'rice'], qty: 1 },
      { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 },
      { label: '洋甘菊桂花/百花蜜', anyOf: ['chamomile', 'honey'], qty: 1 },
    ],
    moodText: '热腾腾的红糖甜汤托着豆沙元宵，咬开绵沙流甜暖手又暖心',
    note: '元宵节限定家常甜食，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_ln_jiangnan_meat_tangyuan',
    name: '江南鲜肉汤圆',
    aliases: ['鲜肉汤圆', '咸口鲜肉汤圆'],
    tier: 'chef',
    festivalIds: ['lantern'],
    minutes: 50,
    fuelCost: 3,
    foodGain: 58,
    funGain: 19,
    suggestedPrice: 44,
    ingredients: [
      { label: '水乡稻谷', anyOf: ['rice'], qty: 1 },
      { label: '黑猪猪肉', anyOf: ['pork'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '软糯圆皮裹着鲜嫩多汁的葱香肉馅，江南咸口汤圆一口就惊艳',
    note: '元宵节江南经典咸口汤圆，鲜香爆汁。',
  },
  {
    id: 'fest_ln_crispy_fried_yuanxiao',
    name: '金酥脆皮炸元宵',
    aliases: ['脆皮炸元宵', '金酥炸元宵'],
    tier: 'chef',
    festivalIds: ['lantern'],
    minutes: 45,
    fuelCost: 3,
    foodGain: 54,
    funGain: 20,
    suggestedPrice: 42,
    ingredients: [
      { label: '稻谷/蜜薯红薯', anyOf: ['rice', 'sweet_potato'], qty: 1 },
      { label: '鲜鸡蛋', anyOf: ['egg'], qty: 1 },
      { label: '百花蜜/洋甘菊桂花', anyOf: ['honey', 'chamomile'], qty: 1 },
    ],
    moodText: '炸得鼓蓬金黄的元宵外壳嘎吱酥脆，里头依然软糯拉丝',
    note: '元宵节特色小吃，外酥里糯、香气四溢。',
  },
  {
    id: 'fest_ln_kumquat_osmanthus_balls',
    name: '金桔桂花酒酿小圆子',
    aliases: ['金桔酒酿小圆子', '桂花小圆子'],
    tier: 'simple',
    festivalIds: ['lantern'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 40,
    funGain: 18,
    suggestedPrice: 24,
    ingredients: [
      { label: '蜜香小金桔', anyOf: ['kumquat'], qty: 1 },
      { label: '洋甘菊与桂花', anyOf: ['chamomile'], qty: 1 },
      { label: '紫薯/红薯/稻谷', anyOf: ['purple_yam', 'sweet_potato', 'rice'], qty: 1 },
    ],
    moodText: '一颗颗糯滑小圆子浮在金桔桂花甜酿里，赏完花灯喝一碗真惬意',
    note: '元宵节限定家常甜碗，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_ln_lantern_chicken_veg_soup',
    name: '花灯鸡丝彩蔬什锦羹',
    aliases: ['花灯彩蔬羹', '鸡丝彩蔬什锦羹'],
    tier: 'feast',
    festivalIds: ['lantern'],
    minutes: 70,
    fuelCost: 4,
    foodGain: 68,
    funGain: 24,
    suggestedPrice: 68,
    ingredients: [
      { label: '冷鲜小禽肉', anyOf: ['chicken_meat'], qty: 1 },
      { label: '甜脆胡萝卜', anyOf: ['carrot'], qty: 1 },
      { label: '椴木鲜香菇/菠菜', anyOf: ['mushroom', 'spinach'], qty: 1 },
    ],
    moodText: '五彩菜丝配滑嫩鸡丝浮在浓亮高汤里，像把元宵彩灯盛进了瓷碗',
    note: '元宵节宴席暖羹，色泽绚丽、鲜滑暖胃。',
  },
  {
    id: 'fest_ln_honey_date_eight_treasure',
    name: '元宵蜜枣八宝甜汤',
    aliases: ['元宵八宝甜汤', '蜜枣八宝甜汤'],
    tier: 'simple',
    festivalIds: ['lantern'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 42,
    funGain: 18,
    suggestedPrice: 24,
    ingredients: [
      { label: '无花果/金桔/柿子', anyOf: ['fig', 'kumquat', 'persimmon'], qty: 1 },
      { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 },
      { label: '蜜薯红薯/紫薯/稻谷', anyOf: ['sweet_potato', 'purple_yam', 'rice'], qty: 1 },
    ],
    moodText: '满碗蜜果杂粮熬出晶润甜香，喝完这碗元宵夜才算圆满',
    note: '元宵节限定家常甜汤，无需厨师证，新档单地即可备齐。',
  },

  // 9. 元旦（+5 专属，含跨年共享 2 道共 7 道）
  {
    id: 'fest_nyd_golden_corn_porridge',
    name: '元旦金穗甜玉米暖粥',
    aliases: ['元旦玉米暖粥', '金穗玉米粥'],
    tier: 'simple',
    festivalIds: ['new_year'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 40,
    funGain: 15,
    suggestedPrice: 20,
    ingredients: [
      { label: '水果甜玉米', anyOf: ['corn'], qty: 1 },
      { label: '蜜薯红薯', anyOf: ['sweet_potato'], qty: 1 },
      { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 },
    ],
    moodText: '新年第一天捧着金灿灿的甜玉米暖粥，整年都像有了好开头',
    note: '元旦限定家常暖粥，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_nyd_kumquat_mint_brew',
    name: '元旦金桔薄荷启岁饮',
    aliases: ['元旦启岁饮', '金桔薄荷启岁饮'],
    tier: 'simple',
    festivalIds: ['new_year'],
    minutes: 15,
    fuelCost: 1,
    foodGain: 28,
    funGain: 16,
    suggestedPrice: 19,
    ingredients: [
      { label: '蜜香小金桔', anyOf: ['kumquat'], qty: 1 },
      { label: '清凉薄荷', anyOf: ['mint'], qty: 1 },
      { label: '洋甘菊与桂花', anyOf: ['chamomile'], qty: 1 },
    ],
    moodText: '清甜柑橘搭着淡淡薄荷凉意，新年晨光里喝一口神清气爽',
    note: '元旦限定家常果茶，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_nyd_tomato_tofu_pot',
    name: '元旦鸿运番茄豆腐煲',
    aliases: ['鸿运番茄豆腐煲', '元旦番茄豆腐煲'],
    tier: 'simple',
    festivalIds: ['new_year'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 42,
    funGain: 15,
    suggestedPrice: 22,
    ingredients: [
      { label: '沙瓤西红柿', anyOf: ['tomato'], qty: 1 },
      { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '红亮浓汤咕嘟冒泡，酸甜开胃给新年讨个鸿运当头',
    note: '元旦限定家常暖煲，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_nyd_egg_cake_toast',
    name: '元旦朝阳奶香烘蛋饼',
    aliases: ['元旦烘蛋饼', '朝阳奶香蛋饼'],
    tier: 'chef',
    festivalIds: ['new_year'],
    minutes: 45,
    fuelCost: 3,
    foodGain: 54,
    funGain: 19,
    suggestedPrice: 42,
    ingredients: [
      { label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '鲜鸡蛋', anyOf: ['egg'], qty: 1 },
      { label: '鲜牛奶', anyOf: ['milk'], qty: 1 },
    ],
    moodText: '像新年第一轮朝阳般松软金黄的奶香烘蛋饼，晨间仪式感拉满',
    note: '元旦招牌早午餐点，奶香蛋嫩。',
  },
  {
    id: 'fest_nyd_beef_mushroom_roast',
    name: '元旦黑椒菌菇烤牛排',
    aliases: ['元旦烤牛排', '黑椒菌菇牛排'],
    tier: 'feast',
    festivalIds: ['new_year'],
    needEquip: 'oven',
    minutes: 80,
    fuelCost: 5,
    foodGain: 76,
    funGain: 26,
    suggestedPrice: 78,
    ingredients: [
      { label: '精选牛肉', anyOf: ['beef'], qty: 2 },
      { label: '椴木鲜香菇', anyOf: ['mushroom'], qty: 1 },
      { label: '黄心土豆', anyOf: ['potato'], qty: 1 },
    ],
    moodText: '焦香多汁的烤牛排配菌菇烤薯出炉，元旦大餐排面十足',
    note: '元旦烤箱宴席主菜，饱满浓郁。',
  },

  // 10. 主显节（+6，总 7）
  {
    id: 'fest_ep_kumquat_fig_compote',
    name: '主显节金桔无花果暖盅',
    aliases: ['主显节暖果盅', '金桔无花果暖盅'],
    tier: 'simple',
    festivalIds: ['epiphany'],
    minutes: 20,
    fuelCost: 2,
    foodGain: 36,
    funGain: 16,
    suggestedPrice: 22,
    ingredients: [
      { label: '蜜香小金桔', anyOf: ['kumquat'], qty: 1 },
      { label: '蜜汁无花果', anyOf: ['fig'], qty: 1 },
      { label: '洋甘菊与桂花', anyOf: ['chamomile'], qty: 1 },
    ],
    moodText: '琥珀色果酱汤汁透出冬日柑橘蜜香，窗外微寒屋里却暖烘烘',
    note: '主显节限定家常果盅，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_ep_pumpkin_potato_mash',
    name: '主显节金冠南瓜土豆泥',
    aliases: ['金冠南瓜土豆泥', '主显节土豆泥'],
    tier: 'simple',
    festivalIds: ['epiphany'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 40,
    funGain: 14,
    suggestedPrice: 20,
    ingredients: [
      { label: '板栗南瓜', anyOf: ['pumpkin'], qty: 1 },
      { label: '黄心土豆', anyOf: ['potato'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '打得绵密金黄的南瓜土豆泥堆成小皇冠，香甜顺口极治愈',
    note: '主显节限定家常热菜，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_ep_berry_chamomile_cup',
    name: '主显节星光莓果花茶',
    aliases: ['星光莓果花茶', '主显节花茶'],
    tier: 'simple',
    festivalIds: ['epiphany'],
    minutes: 15,
    fuelCost: 1,
    foodGain: 28,
    funGain: 17,
    suggestedPrice: 21,
    ingredients: [
      { label: '蓝莓/草莓', anyOf: ['blueberry', 'strawberry'], qty: 1 },
      { label: '洋甘菊与桂花', anyOf: ['chamomile'], qty: 1 },
      { label: '清凉薄荷', anyOf: ['mint'], qty: 1 },
    ],
    moodText: '深紫莓果浸在暖金花茶里，冬夜点盏小灯慢饮格外宁静',
    note: '主显节限定家常热茶，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_ep_spiced_milk_pudding',
    name: '主显节香料鲜奶布丁',
    aliases: ['主显节奶布丁', '香料鲜奶布丁'],
    tier: 'chef',
    festivalIds: ['epiphany'],
    minutes: 45,
    fuelCost: 3,
    foodGain: 48,
    funGain: 20,
    suggestedPrice: 40,
    ingredients: [
      { label: '鲜牛奶', anyOf: ['milk'], qty: 1 },
      { label: '鲜鸡蛋', anyOf: ['egg'], qty: 1 },
      { label: '百花蜜', anyOf: ['honey'], qty: 1 },
    ],
    moodText: '颤巍巍的焦糖奶布丁带着柔和蜜香，冬日下午茶正妥帖',
    note: '主显节招牌甜品，嫩滑奶香浓。',
  },
  {
    id: 'fest_ep_roast_duck_fig',
    name: '主显节无花果烤鸭腿',
    aliases: ['主显节烤鸭腿', '无花果烤鸭腿'],
    tier: 'chef',
    festivalIds: ['epiphany'],
    needEquip: 'oven',
    minutes: 55,
    fuelCost: 3,
    foodGain: 60,
    funGain: 21,
    suggestedPrice: 50,
    ingredients: [
      { label: '冷鲜鸭肉', anyOf: ['duck_meat'], qty: 1 },
      { label: '蜜汁无花果', anyOf: ['fig'], qty: 1 },
      { label: '甜脆胡萝卜', anyOf: ['carrot'], qty: 1 },
    ],
    moodText: '鸭皮烤得微脆，淋上焦甜无花果汁酸甜解腻，欧陆冬宴味十足',
    note: '主显节烤箱招牌主菜，果香配烤禽相得益彰。',
  },
  {
    id: 'fest_ep_crown_mutton_roast',
    name: '主显节迷迭香烤羊排',
    aliases: ['主显节烤羊排', '迷迭香烤羊排'],
    tier: 'feast',
    festivalIds: ['epiphany'],
    needEquip: 'oven',
    minutes: 85,
    fuelCost: 5,
    foodGain: 76,
    funGain: 26,
    suggestedPrice: 80,
    ingredients: [
      { label: '冷鲜精选羊肉', anyOf: ['mutton'], qty: 2 },
      { label: '黄心土豆', anyOf: ['potato'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '烤得外焦里嫩的皇冠羊排切开飘满草本肉香，冬节尾声丰盛收官',
    note: '主显节烤箱宴席硬菜，香气浓郁。',
  },

  // 11. 情人节（+6，总 7）
  {
    id: 'fest_val_strawberry_peach_cup',
    name: '情人节蜜桃草莓果昔',
    aliases: ['蜜桃草莓果昔', '情人节果昔'],
    tier: 'simple',
    festivalIds: ['valentine'],
    minutes: 15,
    fuelCost: 1,
    foodGain: 32,
    funGain: 18,
    suggestedPrice: 22,
    ingredients: [
      { label: '奶油草莓与青梅', anyOf: ['strawberry'], qty: 1 },
      { label: '粉嫩水蜜桃', anyOf: ['peach'], qty: 1 },
      { label: '清凉薄荷', anyOf: ['mint'], qty: 1 },
    ],
    moodText: '粉嫩渐层的蜜桃草莓果昔缀片薄荷叶，喝一口心里都冒甜泡泡',
    note: '情人节限定家常果饮，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_val_purple_yam_sweet',
    name: '情人节紫薯桂花甜心糕',
    aliases: ['紫薯甜心糕', '情人节甜心糕'],
    tier: 'simple',
    festivalIds: ['valentine'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 38,
    funGain: 17,
    suggestedPrice: 21,
    ingredients: [
      { label: '紫心糯紫薯', anyOf: ['purple_yam'], qty: 1 },
      { label: '洋甘菊与桂花', anyOf: ['chamomile'], qty: 1 },
      { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 },
    ],
    moodText: '压出心形纹路的紫薯糕绵密清甜，带着淡淡桂花香气',
    note: '情人节限定家常茶点，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_val_blueberry_fig_tart',
    name: '情人节蓝莓无花果果盘',
    aliases: ['蓝莓无花果盘', '情人节果盘'],
    tier: 'simple',
    festivalIds: ['valentine'],
    minutes: 15,
    fuelCost: 1,
    foodGain: 34,
    funGain: 18,
    suggestedPrice: 23,
    ingredients: [
      { label: '爆浆蓝莓', anyOf: ['blueberry'], qty: 1 },
      { label: '蜜汁无花果', anyOf: ['fig'], qty: 1 },
      { label: '蜜香小金桔', anyOf: ['kumquat'], qty: 1 },
    ],
    moodText: '紫红金橙三色鲜果切瓣码得像束花，酸甜清爽最讨欢心',
    note: '情人节限定家常鲜果盘，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_val_cream_berry_crepe',
    name: '情人节鲜奶草莓可丽饼',
    aliases: ['草莓可丽饼', '情人节可丽饼'],
    tier: 'chef',
    festivalIds: ['valentine'],
    minutes: 45,
    fuelCost: 3,
    foodGain: 50,
    funGain: 22,
    suggestedPrice: 44,
    ingredients: [
      { label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '鲜牛奶', anyOf: ['milk'], qty: 1 },
      { label: '奶油草莓与青梅', anyOf: ['strawberry'], qty: 1 },
    ],
    moodText: '薄软焦边可丽饼包着鲜奶与甜草莓，空气里都是浪漫奶香',
    note: '情人节招牌甜点，愉悦感很高。',
  },
  {
    id: 'fest_val_shrimp_tomato_pasta',
    name: '情人节茄汁青虾意面',
    aliases: ['情人节青虾意面', '茄汁青虾意面'],
    tier: 'chef',
    festivalIds: ['valentine'],
    minutes: 50,
    fuelCost: 3,
    foodGain: 58,
    funGain: 21,
    suggestedPrice: 48,
    ingredients: [
      { label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '鲜青虾', anyOf: ['river_shrimp'], qty: 1 },
      { label: '沙瓤西红柿', anyOf: ['tomato'], qty: 1 },
    ],
    moodText: '酸甜浓红番茄酱紧紧裹住弹嫩虾仁与细面，约会晚餐恰到好处',
    note: '情人节招牌正餐，红亮鲜甜。',
  },
  {
    id: 'fest_val_beef_truffle_dinner',
    name: '情人节烛光菌菇炙牛排',
    aliases: ['烛光炙牛排', '情人节牛排宴'],
    tier: 'feast',
    festivalIds: ['valentine'],
    minutes: 80,
    fuelCost: 5,
    foodGain: 76,
    funGain: 28,
    suggestedPrice: 82,
    ingredients: [
      { label: '精选牛肉', anyOf: ['beef'], qty: 2 },
      { label: '椴木鲜香菇', anyOf: ['mushroom'], qty: 1 },
      { label: '沙瓤西红柿', anyOf: ['tomato'], qty: 1 },
    ],
    moodText: '煎得微焦锁汁的厚切牛排配菌菇红汁，点起烛光就是满分之夜',
    note: '情人节宴席主菜，氛围感与满足度双高。',
  },

  // 12. 复活节（+6，总 7）
  {
    id: 'fest_ea_carrot_potato_salad',
    name: '复活节春芽胡萝卜薯泥',
    aliases: ['复活节胡萝卜薯泥', '春芽胡萝卜薯泥'],
    tier: 'simple',
    festivalIds: ['easter'],
    minutes: 20,
    fuelCost: 1,
    foodGain: 36,
    funGain: 14,
    suggestedPrice: 19,
    ingredients: [
      { label: '甜脆胡萝卜', anyOf: ['carrot'], qty: 1 },
      { label: '黄心土豆', anyOf: ['potato'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '嫩橙胡萝卜丁拌进松软土豆泥，春兔最爱的田园小盘上桌了',
    note: '复活节限定家常菜，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_ea_spinach_corn_bowl',
    name: '复活节嫩绿菠菜玉米盅',
    aliases: ['复活节菠菜玉米盅', '嫩绿菠菜玉米盅'],
    tier: 'simple',
    festivalIds: ['easter'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 38,
    funGain: 15,
    suggestedPrice: 20,
    ingredients: [
      { label: '鲜嫩菠菜', anyOf: ['spinach'], qty: 1 },
      { label: '水果甜玉米', anyOf: ['corn'], qty: 1 },
      { label: '沙瓤西红柿', anyOf: ['tomato'], qty: 1 },
    ],
    moodText: '青翠菠菜托着金玉米和红番茄，像春日草坪上亮眼的小彩巢',
    note: '复活节限定家常时蔬盅，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_ea_berry_mint_bowl',
    name: '复活节青草莓果甜碗',
    aliases: ['青草莓果甜碗', '复活节鲜果碗'],
    tier: 'simple',
    festivalIds: ['easter'],
    minutes: 15,
    fuelCost: 1,
    foodGain: 34,
    funGain: 17,
    suggestedPrice: 22,
    ingredients: [
      { label: '草莓/蓝莓', anyOf: ['strawberry', 'blueberry'], qty: 1 },
      { label: '清凉薄荷', anyOf: ['mint'], qty: 1 },
      { label: '脆甜香瓜', anyOf: ['melon'], qty: 1 },
    ],
    moodText: '满碗清甜瓜果伴着鲜薄荷香，春日野餐气氛一下就有了',
    note: '复活节限定家常果碗，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_ea_deviled_egg_platter',
    name: '复活节彩蛋香草拼盘',
    aliases: ['复活节彩蛋拼盘', '彩蛋香草拼盘'],
    tier: 'chef',
    festivalIds: ['easter'],
    minutes: 45,
    fuelCost: 3,
    foodGain: 50,
    funGain: 20,
    suggestedPrice: 38,
    ingredients: [
      { label: '鲜鸡蛋/鹌鹑蛋', anyOf: ['egg', 'quail_egg'], qty: 1 },
      { label: '甜脆胡萝卜', anyOf: ['carrot'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '酿满香草蛋黄泥的彩蛋拼盘俏皮诱人，复活节餐桌一眼吸睛',
    note: '复活节招牌开胃菜，趣味与口感兼得。',
  },
  {
    id: 'fest_ea_carrot_honey_cake',
    name: '复活节蜂蜜胡萝卜松糕',
    aliases: ['蜂蜜胡萝卜松糕', '复活节胡萝卜糕'],
    tier: 'chef',
    festivalIds: ['easter'],
    needEquip: 'oven',
    minutes: 50,
    fuelCost: 3,
    foodGain: 52,
    funGain: 21,
    suggestedPrice: 44,
    ingredients: [
      { label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '甜脆胡萝卜', anyOf: ['carrot'], qty: 1 },
      { label: '百花蜜', anyOf: ['honey'], qty: 1 },
      { label: '鲜鸡蛋', anyOf: ['egg'], qty: 1 },
    ],
    moodText: '出炉的胡萝卜松糕湿润蓬松、满屋花蜜暖香，切块配茶最舒服',
    note: '复活节烤箱招牌甜点，湿润香甜。',
  },
  {
    id: 'fest_ea_spring_roast_lamb',
    name: '复活节香草烤嫩羊肩',
    aliases: ['复活节烤羊肩', '春草烤嫩羊肩'],
    tier: 'feast',
    festivalIds: ['easter'],
    needEquip: 'oven',
    minutes: 85,
    fuelCost: 5,
    foodGain: 76,
    funGain: 26,
    suggestedPrice: 80,
    ingredients: [
      { label: '冷鲜精选羊肉', anyOf: ['mutton'], qty: 2 },
      { label: '甜脆胡萝卜', anyOf: ['carrot'], qty: 1 },
      { label: '黄心土豆', anyOf: ['potato'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '慢烤至酥嫩离骨的香草羊肩伴着焦糖时蔬，春日庆典盛宴圆满开席',
    note: '复活节烤箱宴席硬菜，风味醇厚。',
  },

  // 13. 清明节（+6，总 7）
  {
    id: 'fest_qm_bamboo_greens_soup',
    name: '清明春笋嫩青菜清汤',
    aliases: ['清明春笋汤', '春笋嫩青菜汤'],
    tier: 'simple',
    festivalIds: ['qingming'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 38,
    funGain: 14,
    suggestedPrice: 20,
    ingredients: [
      { label: '水乡脆茭白/春笋干', anyOf: ['wild_rice_stem'], qty: 1 },
      { label: '鲜嫩小青菜', anyOf: ['bokchoy'], qty: 1 },
      { label: '椴木鲜香菇', anyOf: ['mushroom'], qty: 1 },
    ],
    moodText: '细雨天捧起清透鲜香的春笋青菜汤，一口尝尽江南清明嫩鲜',
    note: '清明限定家常清汤，无需厨师证，新档单地种菜并购春笋干即可备齐。',
  },
  {
    id: 'fest_qm_spinach_yam_ball',
    name: '清明翠叶紫薯艾香团',
    aliases: ['清明紫薯团', '翠叶艾香团'],
    tier: 'simple',
    festivalIds: ['qingming'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 40,
    funGain: 15,
    suggestedPrice: 21,
    ingredients: [
      { label: '鲜嫩菠菜', anyOf: ['spinach'], qty: 1 },
      { label: '紫薯/蜜薯红薯', anyOf: ['purple_yam', 'sweet_potato'], qty: 1 },
      { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 },
    ],
    moodText: '翡翠绿皮裹着香糯紫薯豆沙，踏青出门装一盒正轻便',
    note: '清明限定家常踏青点心，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_qm_loquat_mint_tea',
    name: '清明枇杷薄荷润喉饮',
    aliases: ['清明枇杷饮', '枇杷薄荷饮'],
    tier: 'simple',
    festivalIds: ['qingming'],
    minutes: 15,
    fuelCost: 1,
    foodGain: 30,
    funGain: 16,
    suggestedPrice: 20,
    ingredients: [
      { label: '黄金枇杷', anyOf: ['loquat'], qty: 1 },
      { label: '清凉薄荷', anyOf: ['mint'], qty: 1 },
      { label: '洋甘菊与桂花', anyOf: ['chamomile'], qty: 1 },
    ],
    moodText: '清润枇杷果肉浸着凉爽薄荷茶香，细雨踏青归来喝一杯极舒坦',
    note: '清明限定家常润饮，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_qm_duck_egg_cold_rice',
    name: '清明青壳咸蛋踏青饭',
    aliases: ['清明踏青饭', '咸蛋踏青饭'],
    tier: 'chef',
    festivalIds: ['qingming'],
    minutes: 45,
    fuelCost: 3,
    foodGain: 56,
    funGain: 18,
    suggestedPrice: 40,
    ingredients: [
      { label: '水乡稻谷', anyOf: ['rice'], qty: 1 },
      { label: '青壳鸭蛋', anyOf: ['duck_egg'], qty: 1 },
      { label: '鲜嫩菠菜', anyOf: ['spinach'], qty: 1 },
    ],
    moodText: '油沙咸蛋黄拌着翠绿春蔬米饭，寒食踏青冷热都香',
    note: '清明招牌寒食主食，咸鲜管饱。',
  },
  {
    id: 'fest_qm_bamboo_pork_stew',
    name: '清明腌笃鲜笋五花煲',
    aliases: ['清明腌笃鲜', '鲜笋五花煲'],
    tier: 'chef',
    festivalIds: ['qingming'],
    minutes: 55,
    fuelCost: 3,
    foodGain: 62,
    funGain: 20,
    suggestedPrice: 48,
    ingredients: [
      { label: '黑猪猪肉', anyOf: ['pork'], qty: 1 },
      { label: '水乡脆茭白/春笋干', anyOf: ['wild_rice_stem'], qty: 1 },
      { label: '鲜嫩小青菜', anyOf: ['bokchoy'], qty: 1 },
    ],
    moodText: '奶白滚烫的腌笃鲜砂锅掀盖香气冲天，脆笋五花一口鲜掉眉毛',
    note: '清明江南招牌汤煲，醇鲜无比。',
  },
  {
    id: 'fest_qm_mandarin_spring_feast',
    name: '清明春笋清蒸肥鳜宴',
    aliases: ['清明肥鳜宴', '春笋清蒸鳜鱼'],
    tier: 'feast',
    festivalIds: ['qingming'],
    minutes: 75,
    fuelCost: 5,
    foodGain: 72,
    funGain: 25,
    suggestedPrice: 76,
    ingredients: [
      { label: '肥鳜鱼/鲜鱼', anyOf: ['mandarin_fish', 'fresh_fish'], qty: 1 },
      { label: '水乡脆茭白/春笋干', anyOf: ['wild_rice_stem'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '桃花流水鳜鱼肥，铺着嫩笋丝清蒸出锅满堂春江鲜气',
    note: '清明宴席河鲜主菜，肉质蒜瓣细嫩。',
  },

  // 14. 端午节（+5，总 7）
  {
    id: 'fest_db_yangmei_mint_cooler',
    name: '端午杨梅薄荷冰爽饮',
    aliases: ['端午杨梅饮', '杨梅薄荷冰饮'],
    tier: 'simple',
    festivalIds: ['dragon_boat'],
    minutes: 15,
    fuelCost: 1,
    foodGain: 30,
    funGain: 17,
    suggestedPrice: 20,
    ingredients: [
      { label: '紫红杨梅', anyOf: ['yangmei'], qty: 1 },
      { label: '清凉薄荷', anyOf: ['mint'], qty: 1 },
      { label: '洋甘菊与桂花', anyOf: ['chamomile'], qty: 1 },
    ],
    moodText: '酸甜冰爽的紫红杨梅饮解暑生津，配着热粽子吃最畅快',
    note: '端午限定家常冰饮，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_db_eggplant_soy_braise',
    name: '端午五红茄子烧黄豆',
    aliases: ['端午茄子黄豆', '五红烧茄子'],
    tier: 'simple',
    festivalIds: ['dragon_boat'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 40,
    funGain: 14,
    suggestedPrice: 21,
    ingredients: [
      { label: '紫皮长茄与辣椒', anyOf: ['eggplant'], qty: 1 },
      { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 },
      { label: '沙瓤西红柿', anyOf: ['tomato'], qty: 1 },
    ],
    moodText: '红亮浓稠的番茄焖茄子裹满粉嫩黄豆，夏初端午开胃又下饭',
    note: '端午限定家常时令菜，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_db_melon_peach_platter',
    name: '端午夏果香瓜蜜桃盘',
    aliases: ['端午夏果盘', '香瓜蜜桃盘'],
    tier: 'simple',
    festivalIds: ['dragon_boat'],
    minutes: 15,
    fuelCost: 1,
    foodGain: 34,
    funGain: 16,
    suggestedPrice: 22,
    ingredients: [
      { label: '脆甜香瓜', anyOf: ['melon'], qty: 1 },
      { label: '粉嫩水蜜桃', anyOf: ['peach'], qty: 1 },
      { label: '紫红杨梅', anyOf: ['yangmei'], qty: 1 },
    ],
    moodText: '清甜多汁的初夏三果切盘上桌，午后乘凉吃着格外惬意',
    note: '端午限定家常鲜果盘，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_db_salted_duck_egg_tofu',
    name: '端午咸鸭蛋拌嫩豆腐',
    aliases: ['端午咸蛋豆腐', '咸鸭蛋嫩豆腐'],
    tier: 'chef',
    festivalIds: ['dragon_boat'],
    minutes: 40,
    fuelCost: 2,
    foodGain: 50,
    funGain: 18,
    suggestedPrice: 38,
    ingredients: [
      { label: '青壳鸭蛋', anyOf: ['duck_egg'], qty: 1 },
      { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '起沙流油的咸鸭蛋拌进冰嫩白豆腐，端午习俗里最鲜爽的一碟',
    note: '端午招牌凉菜，清爽提鲜。',
  },
  {
    id: 'fest_db_five_yellow_fish',
    name: '端午五黄鲜烧嫩黄鱼',
    aliases: ['端午五黄鱼', '五黄鲜烧鱼'],
    tier: 'chef',
    festivalIds: ['dragon_boat'],
    minutes: 55,
    fuelCost: 3,
    foodGain: 62,
    funGain: 19,
    suggestedPrice: 48,
    ingredients: [
      { label: '鲜黄颡鱼/鲜鲫鱼', anyOf: ['fresh_fish', 'crucian_fish'], qty: 1 },
      { label: '紫皮长茄与辣椒', anyOf: ['eggplant'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '酱汁浓亮、肉质嫩滑的端午五黄鱼上桌，盛夏驱暑提振精神',
    note: '端午江南“吃五黄”经典热菜。',
  },

  // 15. 七夕节（+6，总 7）
  {
    id: 'fest_qx_peach_melon_bowl',
    name: '七夕乞巧蜜桃香瓜盅',
    aliases: ['乞巧蜜桃盅', '七夕蜜桃香瓜盅'],
    tier: 'simple',
    festivalIds: ['qixi'],
    minutes: 15,
    fuelCost: 1,
    foodGain: 34,
    funGain: 17,
    suggestedPrice: 21,
    ingredients: [
      { label: '粉嫩水蜜桃', anyOf: ['peach'], qty: 1 },
      { label: '脆甜香瓜', anyOf: ['melon'], qty: 1 },
      { label: '清凉薄荷', anyOf: ['mint'], qty: 1 },
    ],
    moodText: '雕出花边的蜜桃香瓜盅清甜沁凉，夏夜乘风赏星正好配一勺',
    note: '七夕限定家常果盅，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_qx_blueberry_chamomile_gel',
    name: '七夕星河蓝莓桂花露',
    aliases: ['星河蓝莓露', '七夕蓝莓桂花露'],
    tier: 'simple',
    festivalIds: ['qixi'],
    minutes: 20,
    fuelCost: 1,
    foodGain: 32,
    funGain: 18,
    suggestedPrice: 22,
    ingredients: [
      { label: '爆浆蓝莓', anyOf: ['blueberry'], qty: 1 },
      { label: '洋甘菊与桂花', anyOf: ['chamomile'], qty: 1 },
      { label: '蜜汁无花果', anyOf: ['fig'], qty: 1 },
    ],
    moodText: '深蓝果露里点点金桂浮沉，宛如把夏夜银河舀进琉璃盏',
    note: '七夕限定家常甜饮，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_qx_corn_soy_crisp',
    name: '七夕金星玉米脆豆饼',
    aliases: ['七夕脆豆饼', '金星玉米豆饼'],
    tier: 'simple',
    festivalIds: ['qixi'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 38,
    funGain: 15,
    suggestedPrice: 20,
    ingredients: [
      { label: '水果甜玉米', anyOf: ['corn'], qty: 1 },
      { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 },
      { label: '蜜薯红薯', anyOf: ['sweet_potato'], qty: 1 },
    ],
    moodText: '压成星月形状的玉米豆饼烤得香脆可口，七夕乞巧手艺见长',
    note: '七夕限定家常小点，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_qx_rose_milk_pastry',
    name: '七夕花蜜鲜奶酥果盒',
    aliases: ['七夕鲜奶果盒', '花蜜酥果盒'],
    tier: 'chef',
    festivalIds: ['qixi'],
    needEquip: 'oven',
    minutes: 50,
    fuelCost: 3,
    foodGain: 50,
    funGain: 21,
    suggestedPrice: 44,
    ingredients: [
      { label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '鲜牛奶', anyOf: ['milk'], qty: 1 },
      { label: '百花蜜', anyOf: ['honey'], qty: 1 },
      { label: '粉嫩水蜜桃', anyOf: ['peach'], qty: 1 },
    ],
    moodText: '层层起酥的花蜜果盒夹着鲜奶桃丁，夏夜小聚满口芬芳',
    note: '七夕烤箱招牌茶点，酥松甜润。',
  },
  {
    id: 'fest_qx_shrimp_lotus_stir',
    name: '七夕荷塘藕片炒青虾',
    aliases: ['七夕藕片青虾', '荷塘藕片青虾'],
    tier: 'chef',
    festivalIds: ['qixi'],
    minutes: 45,
    fuelCost: 3,
    foodGain: 58,
    funGain: 20,
    suggestedPrice: 48,
    ingredients: [
      { label: '鲜青虾', anyOf: ['river_shrimp'], qty: 1 },
      { label: '浅滩嫩莲藕', anyOf: ['lotus'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '雪白脆藕配红亮弹牙青虾，清鲜雅致正合荷风七夕夜',
    note: '七夕招牌小炒，脆嫩清甜。',
  },
  {
    id: 'fest_qx_duck_peach_banquet',
    name: '七夕蜜桃香炙嫩鸭席',
    aliases: ['七夕嫩鸭席', '蜜桃炙嫩鸭'],
    tier: 'feast',
    festivalIds: ['qixi'],
    minutes: 75,
    fuelCost: 5,
    foodGain: 72,
    funGain: 26,
    suggestedPrice: 76,
    ingredients: [
      { label: '冷鲜鸭肉', anyOf: ['duck_meat'], qty: 2 },
      { label: '粉嫩水蜜桃', anyOf: ['peach'], qty: 1 },
      { label: '洋甘菊桂花/百花蜜', anyOf: ['chamomile', 'honey'], qty: 1 },
    ],
    moodText: '鲜甜蜜桃汁解去炙鸭微腻，夏夜灯下细品格外浪漫',
    note: '七夕宴席主菜，果香肉嫩。',
  },

  // 16. 中秋节（+6，总 7）
  {
    id: 'fest_ma_yam_osmanthus_ball',
    name: '中秋紫薯桂花团圆球',
    aliases: ['中秋紫薯球', '紫薯桂花团圆球'],
    tier: 'simple',
    festivalIds: ['mid_autumn'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 38,
    funGain: 16,
    suggestedPrice: 21,
    ingredients: [
      { label: '紫心糯紫薯', anyOf: ['purple_yam'], qty: 1 },
      { label: '洋甘菊与桂花', anyOf: ['chamomile'], qty: 1 },
      { label: '蜜薯红薯', anyOf: ['sweet_potato'], qty: 1 },
    ],
    moodText: '滚满金桂的紫薯团圆球软糯香甜，赏月配茶正好解馋',
    note: '中秋限定家常甜点，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_ma_pumpkin_soy_soup',
    name: '中秋满月南瓜豆乳羹',
    aliases: ['满月南瓜羹', '中秋南瓜豆乳羹'],
    tier: 'simple',
    festivalIds: ['mid_autumn'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 40,
    funGain: 15,
    suggestedPrice: 20,
    ingredients: [
      { label: '板栗南瓜', anyOf: ['pumpkin'], qty: 1 },
      { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 },
      { label: '水果甜玉米', anyOf: ['corn'], qty: 1 },
    ],
    moodText: '金黄滚圆的一碗满月南瓜羹温滑醇厚，秋夜微凉喝着正暖',
    note: '中秋限定家常暖羹，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_ma_fig_kumquat_tea',
    name: '中秋无花果金桔赏月茶',
    aliases: ['中秋赏月茶', '无花果金桔茶'],
    tier: 'simple',
    festivalIds: ['mid_autumn'],
    minutes: 15,
    fuelCost: 1,
    foodGain: 30,
    funGain: 17,
    suggestedPrice: 20,
    ingredients: [
      { label: '蜜汁无花果', anyOf: ['fig'], qty: 1 },
      { label: '蜜香小金桔', anyOf: ['kumquat'], qty: 1 },
      { label: '洋甘菊与桂花', anyOf: ['chamomile'], qty: 1 },
    ],
    moodText: '清雅桂花茶带着无花果甜韵，配月饼最解腻',
    note: '中秋限定家常赏月茶，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_ma_osmanthus_duck_pot',
    name: '中秋桂花盐水老鸭煲',
    aliases: ['中秋桂花鸭', '桂花盐水鸭煲'],
    tier: 'chef',
    festivalIds: ['mid_autumn'],
    minutes: 55,
    fuelCost: 3,
    foodGain: 62,
    funGain: 20,
    suggestedPrice: 50,
    ingredients: [
      { label: '冷鲜鸭肉', anyOf: ['duck_meat'], qty: 1 },
      { label: '洋甘菊与桂花', anyOf: ['chamomile'], qty: 1 },
      { label: '水润白萝卜', anyOf: ['radish'], qty: 1 },
    ],
    moodText: '桂花飘香时节的肥嫩老鸭咸鲜润口，秋风一起最想这一煲',
    note: '中秋金陵经典鸭菜，清鲜滋润。',
  },
  {
    id: 'fest_ma_lotus_pork_ribs',
    name: '中秋粉藕板栗炖排骨',
    aliases: ['中秋粉藕排骨', '粉藕板栗排骨'],
    tier: 'chef',
    festivalIds: ['mid_autumn'],
    minutes: 60,
    fuelCost: 3,
    foodGain: 64,
    funGain: 20,
    suggestedPrice: 52,
    ingredients: [
      { label: '黑猪猪肉', anyOf: ['pork'], qty: 1 },
      { label: '浅滩嫩莲藕', anyOf: ['lotus'], qty: 1 },
      { label: '怀柔板栗仁', anyOf: ['chestnut'], qty: 1 },
    ],
    moodText: '炖得粉糯拉丝的秋藕与甜栗吸足排骨肉香，团圆饭桌人人夸',
    note: '中秋招牌炖汤硬菜，香醇暖胃。',
  },
  {
    id: 'fest_ma_crab_fish_reunion',
    name: '中秋青虾肥鳜团圆宴',
    aliases: ['中秋青虾鳜鱼宴', '青虾肥鳜团圆宴'],
    tier: 'feast',
    festivalIds: ['mid_autumn'],
    minutes: 80,
    fuelCost: 5,
    foodGain: 76,
    funGain: 27,
    suggestedPrice: 80,
    ingredients: [
      { label: '肥鳜鱼/肥青鱼', anyOf: ['mandarin_fish', 'black_carp'], qty: 1 },
      { label: '鲜青虾', anyOf: ['river_shrimp'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '秋肥鱼虾同席鲜香满堂，月圆夜里这一桌诚意十足',
    note: '中秋宴席主菜，鲜美丰盛。',
  },

  // 17. 重阳节（+6，总 7）
  {
    id: 'fest_cy_chamomile_kumquat_tea',
    name: '重阳菊花金桔清润茶',
    aliases: ['重阳菊花茶', '菊花金桔清润茶'],
    tier: 'simple',
    festivalIds: ['chongyang'],
    minutes: 15,
    fuelCost: 1,
    foodGain: 28,
    funGain: 16,
    suggestedPrice: 19,
    ingredients: [
      { label: '洋甘菊与桂花', anyOf: ['chamomile'], qty: 1 },
      { label: '蜜香小金桔', anyOf: ['kumquat'], qty: 1 },
      { label: '蜜汁无花果', anyOf: ['fig'], qty: 1 },
    ],
    moodText: '登高赏菊归来泡上一壶金黄菊花茶，秋燥一下全抚平',
    note: '重阳限定家常菊花茶，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_cy_sweet_potato_pumpkin',
    name: '重阳蜜薯南瓜登高糕',
    aliases: ['重阳登高糕', '蜜薯南瓜登高糕'],
    tier: 'simple',
    festivalIds: ['chongyang'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 40,
    funGain: 16,
    suggestedPrice: 21,
    ingredients: [
      { label: '蜜薯红薯', anyOf: ['sweet_potato'], qty: 1 },
      { label: '板栗南瓜', anyOf: ['pumpkin'], qty: 1 },
      { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 },
    ],
    moodText: '层层蒸透的双色登高糕绵软微甜，讨个步步登高的好意头',
    note: '重阳限定家常糕点，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_cy_mushroom_cabbage_soup',
    name: '重阳香菇白菜暖心锅',
    aliases: ['重阳暖心锅', '香菇白菜暖心锅'],
    tier: 'simple',
    festivalIds: ['chongyang'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 40,
    funGain: 15,
    suggestedPrice: 22,
    ingredients: [
      { label: '椴木鲜香菇', anyOf: ['mushroom'], qty: 1 },
      { label: '黄心大白菜', anyOf: ['cabbage'], qty: 1 },
      { label: '水润白萝卜', anyOf: ['radish'], qty: 1 },
    ],
    moodText: '秋风转凉时咕嘟一锅菌菇鲜蔬汤，鲜甜暖身格外舒服',
    note: '重阳限定家常汤锅，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_cy_chestnut_chicken_pot',
    name: '重阳怀柔板栗焖土鸡',
    aliases: ['重阳板栗焖鸡', '怀柔板栗焖土鸡'],
    tier: 'chef',
    festivalIds: ['chongyang'],
    minutes: 55,
    fuelCost: 3,
    foodGain: 62,
    funGain: 19,
    suggestedPrice: 48,
    ingredients: [
      { label: '冷鲜小禽肉', anyOf: ['chicken_meat'], qty: 1 },
      { label: '怀柔板栗仁', anyOf: ['chestnut'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '金秋板栗吸饱浓郁鸡汁变得沙甜软糯，满屋都是丰收肉香',
    note: '重阳招牌秋补菜，香浓实在。',
  },
  {
    id: 'fest_cy_mutton_noodle_soup',
    name: '重阳秋补羊肉宽汤面',
    aliases: ['重阳羊肉面', '秋补羊肉宽面'],
    tier: 'chef',
    festivalIds: ['chongyang'],
    minutes: 50,
    fuelCost: 3,
    foodGain: 60,
    funGain: 19,
    suggestedPrice: 46,
    ingredients: [
      { label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '冷鲜精选羊肉', anyOf: ['mutton'], qty: 1 },
      { label: '水润白萝卜', anyOf: ['radish'], qty: 1 },
    ],
    moodText: '一碗滚烫羊肉宽面下肚，秋高气爽登高浑身都有劲',
    note: '重阳招牌暖身面食，汤浓面劲。',
  },
  {
    id: 'fest_cy_duck_chestnut_feast',
    name: '重阳菊香板栗老鸭宴',
    aliases: ['重阳老鸭宴', '菊香板栗老鸭'],
    tier: 'feast',
    festivalIds: ['chongyang'],
    minutes: 80,
    fuelCost: 5,
    foodGain: 74,
    funGain: 26,
    suggestedPrice: 76,
    ingredients: [
      { label: '冷鲜鸭肉', anyOf: ['duck_meat'], qty: 2 },
      { label: '怀柔板栗仁', anyOf: ['chestnut'], qty: 1 },
      { label: '洋甘菊与桂花', anyOf: ['chamomile'], qty: 1 },
    ],
    moodText: '淡雅菊香衬着板栗老鸭醇厚肉味，重阳家宴雅致又滋补',
    note: '重阳宴席硬菜，滋润不燥。',
  },

  // 18. 万圣节（+6，总 7）
  {
    id: 'fest_hl_roast_pumpkin_wedge',
    name: '万圣节焦香烤南瓜块',
    aliases: ['万圣节烤南瓜', '焦香烤南瓜块'],
    tier: 'simple',
    festivalIds: ['halloween'],
    minutes: 20,
    fuelCost: 1,
    foodGain: 36,
    funGain: 15,
    suggestedPrice: 19,
    ingredients: [
      { label: '板栗南瓜', anyOf: ['pumpkin'], qty: 1 },
      { label: '洋甘菊桂花/香葱', anyOf: ['chamomile', 'scallion'], qty: 1 },
    ],
    moodText: '表皮焦糖微脆、内里粉糯香甜的烤南瓜块，万圣夜边看灯边吃正好',
    note: '万圣节限定家常小吃，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_hl_purple_yam_soup',
    name: '万圣节夜色紫薯浓羹',
    aliases: ['夜色紫薯浓羹', '万圣节紫薯羹'],
    tier: 'simple',
    festivalIds: ['halloween'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 40,
    funGain: 16,
    suggestedPrice: 21,
    ingredients: [
      { label: '紫心糯紫薯', anyOf: ['purple_yam'], qty: 1 },
      { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 },
      { label: '水果甜玉米', anyOf: ['corn'], qty: 1 },
    ],
    moodText: '神秘深紫的绵滑浓羹撒上金黄玉米粒，像女巫坩埚里的甜魔法',
    note: '万圣节限定家常热羹，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_hl_tomato_mushroom_pot',
    name: '万圣节女巫番茄菌菇锅',
    aliases: ['女巫番茄菌菇锅', '万圣节菌菇锅'],
    tier: 'simple',
    festivalIds: ['halloween'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 42,
    funGain: 16,
    suggestedPrice: 22,
    ingredients: [
      { label: '沙瓤西红柿', anyOf: ['tomato'], qty: 1 },
      { label: '椴木鲜香菇', anyOf: ['mushroom'], qty: 1 },
      { label: '黄心土豆', anyOf: ['potato'], qty: 1 },
    ],
    moodText: '咕嘟冒泡的红亮番茄菌菇锅热气腾腾，秋夜派对暖胃又有趣',
    note: '万圣节限定家常热锅，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_hl_pumpkin_pie',
    name: '万圣节肉桂蜂蜜南瓜派',
    aliases: ['万圣节南瓜派', '肉桂蜂蜜南瓜派'],
    tier: 'chef',
    festivalIds: ['halloween'],
    needEquip: 'oven',
    minutes: 50,
    fuelCost: 3,
    foodGain: 52,
    funGain: 22,
    suggestedPrice: 46,
    ingredients: [
      { label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '板栗南瓜', anyOf: ['pumpkin'], qty: 1 },
      { label: '鲜鸡蛋', anyOf: ['egg'], qty: 1 },
      { label: '百花蜜', anyOf: ['honey'], qty: 1 },
    ],
    moodText: '酥香派皮托着柔滑暖甜的南瓜蛋奶馅，满屋都是万圣夜甜香',
    note: '万圣节烤箱招牌甜点，浓郁香甜。',
  },
  {
    id: 'fest_hl_spiced_pork_stew',
    name: '万圣节暗夜香辣炖猪肋',
    aliases: ['万圣节炖猪肋', '暗夜香辣猪肋'],
    tier: 'chef',
    festivalIds: ['halloween'],
    minutes: 55,
    fuelCost: 3,
    foodGain: 62,
    funGain: 20,
    suggestedPrice: 48,
    ingredients: [
      { label: '黑猪猪肉', anyOf: ['pork'], qty: 1 },
      { label: '板栗南瓜', anyOf: ['pumpkin'], qty: 1 },
      { label: '花椒料包/茄子辣椒', anyOf: ['spice_pack', 'eggplant'], qty: 1 },
    ],
    moodText: '微辣焦香的炖猪肋裹着金黄南瓜泥，万圣夜吃得畅快淋漓',
    note: '万圣节招牌热菜，辛香解寒。',
  },
  {
    id: 'fest_hl_ghost_beef_pot',
    name: '万圣节黑椒南瓜烤牛腩',
    aliases: ['万圣节烤牛腩', '黑椒南瓜牛腩'],
    tier: 'feast',
    festivalIds: ['halloween'],
    needEquip: 'oven',
    minutes: 80,
    fuelCost: 5,
    foodGain: 76,
    funGain: 26,
    suggestedPrice: 78,
    ingredients: [
      { label: '精选牛肉', anyOf: ['beef'], qty: 2 },
      { label: '板栗南瓜', anyOf: ['pumpkin'], qty: 1 },
      { label: '黄心土豆', anyOf: ['potato'], qty: 1 },
      { label: '甜脆胡萝卜', anyOf: ['carrot'], qty: 1 },
    ],
    moodText: '整只南瓜盅里盛满酥烂黑椒烤牛腩，端上派对长桌惊艳全场',
    note: '万圣节烤箱宴席硬菜，丰盛霸气。',
  },

  // 19. 感恩节（+6，总 7）
  {
    id: 'fest_tg_mashed_potato_gravy',
    name: '感恩节香菇汁土豆泥',
    aliases: ['感恩节土豆泥', '香菇汁土豆泥'],
    tier: 'simple',
    festivalIds: ['thanksgiving'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 40,
    funGain: 15,
    suggestedPrice: 20,
    ingredients: [
      { label: '黄心土豆', anyOf: ['potato'], qty: 1 },
      { label: '椴木鲜香菇', anyOf: ['mushroom'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '淋满浓醇菌菇肉汁感的绵密土豆泥，是感恩节餐桌最踏实的温柔',
    note: '感恩节限定家常配菜，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_tg_corn_sweet_potato_bake',
    name: '感恩节甜玉米蜜薯烤盘',
    aliases: ['感恩节蜜薯烤盘', '甜玉米蜜薯烤盘'],
    tier: 'simple',
    festivalIds: ['thanksgiving'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 42,
    funGain: 16,
    suggestedPrice: 22,
    ingredients: [
      { label: '水果甜玉米', anyOf: ['corn'], qty: 1 },
      { label: '蜜薯红薯', anyOf: ['sweet_potato'], qty: 1 },
      { label: '板栗南瓜', anyOf: ['pumpkin'], qty: 1 },
    ],
    moodText: '玉米、蜜薯与南瓜齐聚一盘烘出焦糖秋香，满满都是丰收喜悦',
    note: '感恩节限定家常丰收盘，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_tg_berry_kumquat_sauce',
    name: '感恩节红莓金桔暖果盅',
    aliases: ['感恩节红莓盅', '红莓金桔果盅'],
    tier: 'simple',
    festivalIds: ['thanksgiving'],
    minutes: 20,
    fuelCost: 1,
    foodGain: 34,
    funGain: 16,
    suggestedPrice: 21,
    ingredients: [
      { label: '草莓/蓝莓', anyOf: ['strawberry', 'blueberry'], qty: 1 },
      { label: '蜜香小金桔', anyOf: ['kumquat'], qty: 1 },
      { label: '蜜汁无花果', anyOf: ['fig'], qty: 1 },
    ],
    moodText: '酸甜红亮的果酱暖盅清口解腻，搭着深秋热菜吃正好',
    note: '感恩节限定家常果酱甜品，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_tg_pumpkin_cream_tart',
    name: '感恩节奶香南瓜坚果挞',
    aliases: ['感恩节南瓜挞', '奶香南瓜坚果挞'],
    tier: 'chef',
    festivalIds: ['thanksgiving'],
    needEquip: 'oven',
    minutes: 50,
    fuelCost: 3,
    foodGain: 52,
    funGain: 21,
    suggestedPrice: 46,
    ingredients: [
      { label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '板栗南瓜', anyOf: ['pumpkin'], qty: 1 },
      { label: '鲜牛奶', anyOf: ['milk'], qty: 1 },
      { label: '鲜鸡蛋', anyOf: ['egg'], qty: 1 },
    ],
    moodText: '酥脆挞壳盛着奶香丝滑的南瓜馅，深秋傍晚切一块分外满足',
    note: '感恩节烤箱招牌甜点，温润香醇。',
  },
  {
    id: 'fest_tg_chicken_corn_pot',
    name: '感恩节丰收玉米炖土鸡',
    aliases: ['感恩节玉米炖鸡', '丰收玉米炖土鸡'],
    tier: 'chef',
    festivalIds: ['thanksgiving'],
    minutes: 55,
    fuelCost: 3,
    foodGain: 62,
    funGain: 20,
    suggestedPrice: 48,
    ingredients: [
      { label: '冷鲜小禽肉', anyOf: ['chicken_meat'], qty: 1 },
      { label: '水果甜玉米', anyOf: ['corn'], qty: 1 },
      { label: '甜脆胡萝卜', anyOf: ['carrot'], qty: 1 },
      { label: '黄心土豆', anyOf: ['potato'], qty: 1 },
    ],
    moodText: '金黄浓汤把土鸡与秋收蔬果炖成一锅暖意，围桌分食最舒心',
    note: '感恩节招牌浓汤锅，扎实暖胃。',
  },
  {
    id: 'fest_tg_apple_fig_pork_roast',
    name: '感恩节果香蜜汁烤猪排',
    aliases: ['感恩节烤猪排', '果香蜜汁烤猪排'],
    tier: 'feast',
    festivalIds: ['thanksgiving'],
    needEquip: 'oven',
    minutes: 80,
    fuelCost: 5,
    foodGain: 74,
    funGain: 26,
    suggestedPrice: 76,
    ingredients: [
      { label: '黑猪猪肉', anyOf: ['pork'], qty: 2 },
      { label: '蜜汁无花果', anyOf: ['fig'], qty: 1 },
      { label: '百花蜜', anyOf: ['honey'], qty: 1 },
      { label: '蜜薯红薯', anyOf: ['sweet_potato'], qty: 1 },
    ],
    moodText: '焦糖蜜汁包裹着厚切烤猪排与绵甜红薯，满屋飘满感恩丰年香',
    note: '感恩节烤箱宴席硬菜，甜咸焦香。',
  },

  // 20. 冬至（+7，总 8，逐名硬对齐规格书）
  {
    id: 'fest_ws_three_fresh_dumplings',
    name: '冬至三鲜白菜猪肉饺',
    aliases: ['冬至白菜猪肉饺', '三鲜白菜猪肉饺'],
    tier: 'chef',
    festivalIds: ['winter_solstice'],
    minutes: 50,
    fuelCost: 3,
    foodGain: 60,
    funGain: 19,
    suggestedPrice: 44,
    ingredients: [
      { label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '黑猪猪肉', anyOf: ['pork'], qty: 1 },
      { label: '黄心大白菜', anyOf: ['cabbage'], qty: 1 },
    ],
    moodText: '热腾腾的白菜猪肉饺子捞出锅，冬至吃了不冻耳朵心里暖洋洋',
    note: '冬至北方经典饺子，鲜香多汁。',
  },
  {
    id: 'fest_ws_mutton_carrot_dumplings',
    name: '冬至羊肉胡萝卜暖饺',
    aliases: ['冬至羊肉饺', '羊肉胡萝卜暖饺'],
    tier: 'chef',
    festivalIds: ['winter_solstice'],
    minutes: 50,
    fuelCost: 3,
    foodGain: 62,
    funGain: 19,
    suggestedPrice: 46,
    ingredients: [
      { label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '冷鲜精选羊肉', anyOf: ['mutton'], qty: 1 },
      { label: '甜脆胡萝卜', anyOf: ['carrot'], qty: 1 },
    ],
    moodText: '胡萝卜清甜解去羊肉膻气，咬开滚热暖饺数九天也不觉冷',
    note: '冬至经典温补水饺，皮筋馅香。',
  },
  {
    id: 'fest_ws_brown_sugar_rice_balls',
    name: '冬至红糖酒酿糯米圆',
    aliases: ['冬至糯米圆', '红糖酒酿糯米圆'],
    tier: 'simple',
    festivalIds: ['winter_solstice'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 42,
    funGain: 17,
    suggestedPrice: 22,
    ingredients: [
      { label: '紫薯/红薯/稻谷', anyOf: ['purple_yam', 'sweet_potato', 'rice'], qty: 1 },
      { label: '洋甘菊桂花/百花蜜', anyOf: ['chamomile', 'honey'], qty: 1 },
      { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 },
    ],
    moodText: '江南冬至一碗红糖酒酿糯米圆下肚，甜润暖意直透掌心',
    note: '冬至限定家常甜圆，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_ws_chestnut_mushroom_rice',
    name: '冬至板栗香菇糯米饭',
    aliases: ['冬至糯米饭', '板栗香菇糯米饭'],
    tier: 'chef',
    festivalIds: ['winter_solstice'],
    minutes: 50,
    fuelCost: 3,
    foodGain: 60,
    funGain: 19,
    suggestedPrice: 44,
    ingredients: [
      { label: '水乡稻谷', anyOf: ['rice'], qty: 1 },
      { label: '怀柔板栗仁', anyOf: ['chestnut'], qty: 1 },
      { label: '椴木鲜香菇', anyOf: ['mushroom'], qty: 1 },
    ],
    moodText: '粒粒油亮的糯米蒸透板栗与香菇鲜香，岭南冬至吃得扎实舒坦',
    note: '冬至招牌咸香糯米饭，饱腹持久。',
  },
  {
    id: 'fest_ws_cabbage_tofu_mutton_pot',
    name: '冬至白菜豆腐羊肉暖锅',
    aliases: ['冬至羊肉暖锅', '冬至白菜羊肉锅'],
    tier: 'feast',
    festivalIds: ['winter_solstice'],
    minutes: 80,
    fuelCost: 5,
    foodGain: 76,
    funGain: 26,
    suggestedPrice: 76,
    ingredients: [
      { label: '冷鲜精选羊肉', anyOf: ['mutton'], qty: 2 },
      { label: '黄心大白菜', anyOf: ['cabbage'], qty: 1 },
      { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '砂锅里奶白羊汤咕嘟沸腾，白菜清甜豆腐吸汁，冬至大如年',
    note: '冬至宴席主锅，极高饱腹与驱寒满足感。',
  },
  {
    id: 'fest_ws_redbean_sweet_porridge',
    name: '冬至赤豆甜粥',
    aliases: ['冬至红豆甜粥', '赤豆甜粥'],
    tier: 'simple',
    festivalIds: ['winter_solstice'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 40,
    funGain: 15,
    suggestedPrice: 20,
    ingredients: [
      { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 },
      { label: '蜜薯红薯/紫薯/稻谷', anyOf: ['sweet_potato', 'purple_yam', 'rice'], qty: 1 },
      { label: '洋甘菊桂花/百花蜜', anyOf: ['chamomile', 'honey'], qty: 1 },
    ],
    moodText: '熬出绵沙的冬至赤豆甜粥热气袅袅，漫长冬夜一下柔和起来',
    note: '冬至限定家常甜粥，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_ws_ginger_date_osmanthus_drink',
    name: '冬至姜枣桂花暖饮',
    aliases: ['冬至姜枣暖饮', '姜枣桂花暖饮'],
    tier: 'simple',
    festivalIds: ['winter_solstice'],
    minutes: 15,
    fuelCost: 1,
    foodGain: 30,
    funGain: 16,
    suggestedPrice: 19,
    ingredients: [
      { label: '洋甘菊与桂花', anyOf: ['chamomile'], qty: 1 },
      { label: '无花果/金桔', anyOf: ['fig', 'kumquat'], qty: 1 },
      { label: '蜜薯红薯/胡萝卜', anyOf: ['sweet_potato', 'carrot'], qty: 1 },
    ],
    moodText: '捧着滚热清甜的姜枣桂花暖饮吹一口白气，手脚立刻回暖',
    note: '冬至限定家常热饮，无需厨师证，新档单地即可备齐。',
  },

  // 21. 圣诞节（+6，总 7）
  {
    id: 'fest_xm_kumquat_berry_mulled',
    name: '圣诞金桔莓果热红饮',
    aliases: ['圣诞热红饮', '金桔莓果热红饮'],
    tier: 'simple',
    festivalIds: ['christmas'],
    minutes: 15,
    fuelCost: 1,
    foodGain: 30,
    funGain: 18,
    suggestedPrice: 21,
    ingredients: [
      { label: '蜜香小金桔', anyOf: ['kumquat'], qty: 1 },
      { label: '草莓/蓝莓', anyOf: ['strawberry', 'blueberry'], qty: 1 },
      { label: '洋甘菊与桂花', anyOf: ['chamomile'], qty: 1 },
    ],
    moodText: '红宝石般的无酒精热果饮飘着柑橘暖香，圣诞串灯下捧杯最浪漫',
    note: '圣诞限定家常热饮，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_xm_roast_potato_carrot',
    name: '圣诞迷迭香烤薯胡萝卜',
    aliases: ['圣诞烤薯胡萝卜', '迷迭香烤薯胡萝卜'],
    tier: 'simple',
    festivalIds: ['christmas'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 40,
    funGain: 15,
    suggestedPrice: 20,
    ingredients: [
      { label: '黄心土豆', anyOf: ['potato'], qty: 1 },
      { label: '甜脆胡萝卜', anyOf: ['carrot'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '烤得边缘金脆的土豆块配焦甜胡萝卜条，冬夜家常西餐味十足',
    note: '圣诞限定家常烤菜，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_xm_spinach_tomato_wreath',
    name: '圣诞花环时蔬番茄盘',
    aliases: ['圣诞花环时蔬盘', '圣诞番茄花环'],
    tier: 'simple',
    festivalIds: ['christmas'],
    minutes: 20,
    fuelCost: 1,
    foodGain: 36,
    funGain: 16,
    suggestedPrice: 21,
    ingredients: [
      { label: '鲜嫩菠菜', anyOf: ['spinach'], qty: 1 },
      { label: '沙瓤西红柿', anyOf: ['tomato'], qty: 1 },
      { label: '水果甜玉米', anyOf: ['corn'], qty: 1 },
    ],
    moodText: '翠绿菠菜摆成冬青花环点缀红番茄与玉米金珠，节日气息满格',
    note: '圣诞限定家常沙拉盘，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_xm_honey_ginger_cookie',
    name: '圣诞蜂蜜姜香小饼干',
    aliases: ['圣诞姜香饼干', '蜂蜜姜香小饼干'],
    tier: 'chef',
    festivalIds: ['christmas'],
    needEquip: 'oven',
    minutes: 45,
    fuelCost: 3,
    foodGain: 48,
    funGain: 21,
    suggestedPrice: 40,
    ingredients: [
      { label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '百花蜜', anyOf: ['honey'], qty: 1 },
      { label: '鲜鸡蛋', anyOf: ['egg'], qty: 1 },
    ],
    moodText: '一炉酥脆可爱的小姜饼端出来，整间屋子都被暖甜香气填满',
    note: '圣诞烤箱招牌小点，甜香酥脆。',
  },
  {
    id: 'fest_xm_creamy_mushroom_chicken',
    name: '圣诞白酱菌菇焖嫩鸡',
    aliases: ['圣诞白酱嫩鸡', '白酱菌菇焖鸡'],
    tier: 'chef',
    festivalIds: ['christmas'],
    minutes: 55,
    fuelCost: 3,
    foodGain: 62,
    funGain: 21,
    suggestedPrice: 50,
    ingredients: [
      { label: '冷鲜小禽肉', anyOf: ['chicken_meat'], qty: 1 },
      { label: '椴木鲜香菇', anyOf: ['mushroom'], qty: 1 },
      { label: '鲜牛奶', anyOf: ['milk'], qty: 1 },
    ],
    moodText: '浓醇奶白菌菇酱汁裹着滑嫩鸡块，冬夜配热面包吃得停不下勺',
    note: '圣诞招牌炖菜，奶香浓郁。',
  },
  {
    id: 'fest_xm_roast_beef_feast',
    name: '圣诞红果香草烤牛肋',
    aliases: ['圣诞烤牛肋', '红果香草烤牛肋'],
    tier: 'feast',
    festivalIds: ['christmas'],
    needEquip: 'oven',
    minutes: 85,
    fuelCost: 5,
    foodGain: 78,
    funGain: 28,
    suggestedPrice: 84,
    ingredients: [
      { label: '精选牛肉', anyOf: ['beef'], qty: 2 },
      { label: '巨峰葡萄/无花果', anyOf: ['grape', 'fig'], qty: 1 },
      { label: '黄心土豆', anyOf: ['potato'], qty: 1 },
      { label: '甜脆胡萝卜', anyOf: ['carrot'], qty: 1 },
    ],
    moodText: '红果酱汁浇在油润焦香的圣诞烤牛肋上，切开瞬间满桌欢呼',
    note: '圣诞烤箱宴席压轴大菜，风味饱满华丽。',
  },

  // 22. 跨年夜（+5 专属，含与元旦共享 2 道共 7 道）
  {
    id: 'fest_nye_countdown_yam_soup',
    name: '跨年夜紫薯玉米守钟羹',
    aliases: ['跨年守钟羹', '紫薯玉米守钟羹'],
    tier: 'simple',
    festivalIds: ['new_years_eve'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 40,
    funGain: 16,
    suggestedPrice: 20,
    ingredients: [
      { label: '紫心糯紫薯', anyOf: ['purple_yam'], qty: 1 },
      { label: '水果甜玉米', anyOf: ['corn'], qty: 1 },
      { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 },
    ],
    moodText: '捧着热腾腾的紫薯玉米羹等零点钟声，夜宵暖胃又不觉负担',
    note: '跨年夜限定家常热羹，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_nye_cabbage_mushroom_pot',
    name: '跨年夜白菜香菇围炉素锅',
    aliases: ['跨年围炉素锅', '白菜香菇素锅'],
    tier: 'simple',
    festivalIds: ['new_years_eve'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 42,
    funGain: 16,
    suggestedPrice: 22,
    ingredients: [
      { label: '黄心大白菜', anyOf: ['cabbage'], qty: 1 },
      { label: '椴木鲜香菇', anyOf: ['mushroom'], qty: 1 },
      { label: '水润白萝卜', anyOf: ['radish'], qty: 1 },
    ],
    moodText: '小锅在桌边咕嘟冒着白雾，鲜甜白菜香菇陪着辞旧迎新',
    note: '跨年夜限定家常小锅，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_nye_kumquat_fig_warm_cup',
    name: '跨年夜金桔无花果暖杯',
    aliases: ['跨年暖果杯', '金桔无花果暖杯'],
    tier: 'simple',
    festivalIds: ['new_years_eve'],
    minutes: 15,
    fuelCost: 1,
    foodGain: 30,
    funGain: 17,
    suggestedPrice: 19,
    ingredients: [
      { label: '蜜香小金桔', anyOf: ['kumquat'], qty: 1 },
      { label: '蜜汁无花果', anyOf: ['fig'], qty: 1 },
      { label: '洋甘菊与桂花', anyOf: ['chamomile'], qty: 1 },
    ],
    moodText: '热气氤氲的果香暖杯握在掌心，回头看这一年满是温柔回味',
    note: '跨年夜限定家常热饮，无需厨师证，新档单地即可备齐。',
  },
  {
    id: 'fest_nye_shrimp_noodle_skillet',
    name: '跨年夜青虾鲜菇炒意面',
    aliases: ['跨年青虾炒面', '青虾鲜菇炒意面'],
    tier: 'chef',
    festivalIds: ['new_years_eve'],
    minutes: 50,
    fuelCost: 3,
    foodGain: 58,
    funGain: 20,
    suggestedPrice: 48,
    ingredients: [
      { label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '鲜青虾', anyOf: ['river_shrimp'], qty: 1 },
      { label: '椴木鲜香菇', anyOf: ['mushroom'], qty: 1 },
    ],
    moodText: '大火快炒的弹牙青虾菌菇意面油亮喷香，跨年夜宵豪华加码',
    note: '跨年夜招牌主食，鲜香浓郁。',
  },
  {
    id: 'fest_nye_duck_plum_roast',
    name: '跨年夜蜜莓脆皮烤鸭席',
    aliases: ['跨年脆皮烤鸭席', '蜜莓脆皮烤鸭'],
    tier: 'feast',
    festivalIds: ['new_years_eve'],
    needEquip: 'oven',
    minutes: 80,
    fuelCost: 5,
    foodGain: 76,
    funGain: 27,
    suggestedPrice: 78,
    ingredients: [
      { label: '冷鲜鸭肉', anyOf: ['duck_meat'], qty: 2 },
      { label: '草莓/巨峰葡萄', anyOf: ['strawberry', 'grape'], qty: 1 },
      { label: '黄心土豆', anyOf: ['potato'], qty: 1 },
    ],
    moodText: '枣红酥皮鸭淋着酸甜果酱闪亮登场，跨年晚宴气氛直冲顶点',
    note: '跨年夜烤箱宴席硬菜，隆重喜庆。',
  },
];

const FESTIVAL_RECIPE_ID_SET = new Set(FESTIVAL_RECIPES.map((r) => r.id));
export const FESTIVAL_DISH_COUNT = FESTIVAL_RECIPE_ID_SET.size;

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
  /** 菜窗、资质和整方选料同时满足，口径与厨房菜单相同。 */
  canCook: boolean;
  unlocked: boolean;
  lockReason: string;
  fuelCost: number;
  minutes: number;
  suggestedPrice: number;
  ingredients: ReturnType<typeof evaluateRecipe>['ingredients'];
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
    ...ing,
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
    canCook: win.isActive && ev.canCook,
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

export const FESTIVAL_MENU_PREVIEW_LIMIT = 8;

function upcomingItems(items: Iterable<FestivalRecipePreviewItem>, withinDays: number): FestivalRecipePreviewItem[] {
  return Array.from(items)
    .filter((r) => !r.isActive && r.daysLeft > 0 && r.daysLeft <= withinDays)
    .sort((a, b) => a.daysLeft - b.daysLeft || a.name.localeCompare(b.name, 'zh'));
}

/** 未来 withinDays 天内即将开放、但当前窗口尚未激活的节庆限定菜（供提前备料，不混入可做列表）。 */
export function buildUpcomingFestivalRecipePreviews(
  state: FestivalPreviewHostState,
  dateKey: string,
  withinDays = 14,
): FestivalRecipePreviewItem[] {
  return upcomingItems(FESTIVAL_RECIPES.map((r) => toFestivalPreviewItem(state, r, dateKey)), withinDays);
}

/** 按主节庆分组的全部节庆限定菜只读图鉴（每道菜仅归入主组，总数严格 === FESTIVAL_RECIPES.length，兼容冻结面板）。
 * 组标题表示图鉴归属的主节日；组窗口/开放状态按组内菜谱实际涉及的全部节庆窗口汇总，避免主节日单一窗口与组内菜开放状态矛盾。 */
export function buildAllFestivalRecipeGroups(
  state: FestivalPreviewHostState,
  dateKey: string,
  previews?: ReadonlyMap<string, FestivalRecipePreviewItem>,
): FestivalRecipeGroup[] {
  const map = new Map<string, FestivalRecipeGroup>();
  const groupIds = new Map<string, Set<string>>();
  for (const r of FESTIVAL_RECIPES) {
    const primaryId = r.festivalIds?.[0] ?? 'festival';
    const def = FESTIVAL_BY_ID[primaryId as FestivalId];
    const item = previews?.get(r.id) ?? toFestivalPreviewItem(state, r, dateKey);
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

export interface FestivalAtlasGroup {
  festivalId: FestivalId;
  festivalName: string;
  region: 'cn' | 'intl' | 'both';
  /** 本节庆自身窗口（不含跨节共享菜延展） */
  festivalWindowText: string;
  festivalDaysLeft: number;
  festivalOpen: boolean;
  /** 本节自身窗口相对 dateKey 的阶段：开放中 / 尚未开始 / 已结束 / 历法待更新 */
  festivalPhase: 'active' | 'before' | 'after' | 'unknown';
  /** 组内跨节共享菜综合窗口（无跨节共享菜时为空串） */
  sharedWindowText: string;
  sharedOpen: boolean;
  /** 组内是否因跨节共享菜而在本节窗外有菜可烹饪 */
  hasCrossFestivalOpenDishes: boolean;
  openSharedDishCount: number;
  /** 组内是否存在任一当前可烹饪的菜（本节开放或跨节共享菜开放） */
  openForCooking: boolean;
  daysLeft: number;
  isActive: boolean;
  dishCount: number;
  recipes: FestivalRecipePreviewItem[];
}

export interface FestivalAtlasSummary {
  dateKey: string;
  totalFestivals: number;
  totalUniqueDishes: number;
  groups: FestivalAtlasGroup[];
}

/** 23 节庆全量分组图鉴（遍历全 23 节按全 festivalIds 分组去重，单列全局独立总菜数 totalUniqueDishes，分列节庆组窗口与跨节共享菜窗口）。 */
export function buildFestivalAtlasGroups(
  state: FestivalPreviewHostState,
  dateKey: string,
): FestivalAtlasSummary {
  const itemCache = new Map<string, FestivalRecipePreviewItem>();
  const getItem = (r: RecipeDef): FestivalRecipePreviewItem => {
    let hit = itemCache.get(r.id);
    if (!hit) {
      hit = toFestivalPreviewItem(state, r, dateKey);
      itemCache.set(r.id, hit);
    }
    return hit;
  };

  const festOrder = new Map<string, number>();
  FESTIVALS.forEach((f, idx) => festOrder.set(f.id, idx));

  const groups: FestivalAtlasGroup[] = FESTIVALS.map((def: FestivalDef) => {
    const seen = new Set<string>();
    const recipes: FestivalRecipePreviewItem[] = [];
    const sharedFestivalIdSet = new Set<string>();
    for (const r of FESTIVAL_RECIPES) {
      if (!(r.festivalIds ?? []).includes(def.id)) continue;
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      recipes.push(getItem(r));
      if ((r.festivalIds?.length ?? 0) > 1) {
        for (const fid of r.festivalIds ?? []) sharedFestivalIdSet.add(fid);
      }
    }
    const nearestFestWin = resolveFestivalWindowForIds([def.id], dateKey, { preferClosedWindow: true });
    const sharedWin = sharedFestivalIdSet.size > 0
      ? resolveFestivalWindowForIds([...sharedFestivalIdSet], dateKey)
      : null;
    const openSharedDishCount = recipes.filter((r) => r.festivalIds.length > 1 && r.openForCooking).length;
    // 本节刚闭但有跨节共享菜在开：保留刚结束的本节窗口并标「本节已闭」；无共享在开则取下一届未来窗口与倒计时保持一致。
    const festWin = !nearestFestWin.isActive && nearestFestWin.phase === 'after' && openSharedDishCount === 0
      ? resolveFestivalWindowForIds([def.id], dateKey)
      : nearestFestWin;
    const hasCrossFestivalOpenDishes = !festWin.isActive && openSharedDishCount > 0;
    const openForCooking = festWin.isActive || recipes.some((r) => r.openForCooking);
    return {
      festivalId: def.id,
      festivalName: def.name,
      region: def.region,
      festivalWindowText: festWin.windowText,
      festivalDaysLeft: festWin.daysLeft,
      festivalOpen: festWin.isActive,
      festivalPhase: festWin.phase,
      sharedWindowText: sharedWin ? sharedWin.windowText : '',
      sharedOpen: Boolean(sharedWin?.isActive),
      hasCrossFestivalOpenDishes,
      openSharedDishCount,
      openForCooking,
      daysLeft: festWin.isActive ? 0 : festWin.daysLeft,
      isActive: festWin.isActive,
      dishCount: recipes.length,
      recipes,
    };
  });

  groups.sort((a, b) => {
    const rank = (g: FestivalAtlasGroup) => (g.festivalOpen ? 0 : (g.hasCrossFestivalOpenDishes ? 1 : 2));
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    if (a.festivalDaysLeft !== b.festivalDaysLeft) return a.festivalDaysLeft - b.festivalDaysLeft;
    return (festOrder.get(a.festivalId) ?? 99) - (festOrder.get(b.festivalId) ?? 99);
  });

  return {
    dateKey,
    totalFestivals: FESTIVALS.length,
    totalUniqueDishes: itemCache.size,
    groups,
  };
}

/** 同一快照只评估一次整方，预告、旧版主节分组与跨节图鉴复用此结果。 */
function indexAtlasItems(atlas: FestivalAtlasSummary): Map<string, FestivalRecipePreviewItem> {
  const items = new Map<string, FestivalRecipePreviewItem>();
  for (const g of atlas.groups) for (const r of g.recipes) items.set(r.id, r);
  return items;
}

export function buildFestivalPanelData(state: FestivalPreviewHostState, dateKey: string) {
  const festivalAtlas = buildFestivalAtlasGroups(state, dateKey);
  const items = indexAtlasItems(festivalAtlas);
  const upcoming = upcomingItems(items.values(), 14);
  return {
    festivalAtlas,
    allFestivalRecipes: buildAllFestivalRecipeGroups(state, dateKey, items),
    upcomingFestivalRecipes: upcoming.slice(0, FESTIVAL_MENU_PREVIEW_LIMIT),
    upcomingFestivalRecipeCount: upcoming.length,
  };
}

const FESTIVAL_SHORT_ALIASES: Readonly<Record<string, FestivalId>> = {
  '腊八': 'laba',
  '元宵': 'lantern',
  '主显': 'epiphany',
  '情人': 'valentine',
  '复活': 'easter',
  '清明': 'qingming',
  '端午': 'dragon_boat',
  '七夕': 'qixi',
  '中秋': 'mid_autumn',
  '重阳': 'chongyang',
  '万圣': 'halloween',
  '感恩': 'thanksgiving',
  '圣诞': 'christmas',
  '跨年': 'new_years_eve',
};

const FESTIVAL_PREFIX_RE = /^(?:festivals?|节庆|年菜|节庆菜|节庆限定菜)(?:$|[:：/\s]+([\s\S]*))$/i;
const FESTIVAL_AMBIGUOUS_NAMES: Readonly<Record<string, readonly FestivalId[]>> = {
  '小年': ['xiaonian_north', 'xiaonian_south'],
};
const QUERY_ECHO_MAX_CHARS = 32;

function clipQueryEcho(raw: string, maxChars = QUERY_ECHO_MAX_CHARS): string {
  const compact = String(raw ?? '').replace(/\s+/g, ' ').trim();
  const chars = Array.from(compact);
  if (chars.length <= maxChars) return compact;
  return `${chars.slice(0, maxChars).join('')}…（共 ${chars.length} 字）`;
}

export type FestivalFilterResolveResult =
  | { ok: true; festival: FestivalDef; reason?: undefined }
  | { ok: false; reason: string; festival?: undefined };

export function resolveFestivalFilter(rawQuery: string): FestivalFilterResolveResult {
  const raw = String(rawQuery || '').trim();
  if (!raw) {
    return { ok: false, reason: '未指定节庆名称或 ID，请传入如「冬至」「winter_solstice」「元宵节」「lantern」等有效节庆。' };
  }
  const stripped = raw.replace(/^(?:festivals?|节庆|年菜|节庆菜|节庆限定菜)[:：/\s]+/i, '').trim();
  const q = stripped || raw;
  const low = q.toLowerCase();
  const compact = q.replace(/\s+/g, '');
  const compactLow = compact.toLowerCase();

  const byId = FESTIVALS.find((f) => f.id.toLowerCase() === low || f.id.toLowerCase() === compactLow);
  if (byId) return { ok: true, festival: byId };

  const byName = FESTIVALS.find((f) => f.name === compact || f.name.toLowerCase() === low || f.name.toLowerCase() === compactLow);
  if (byName) return { ok: true, festival: byName };

  const shortId = Object.prototype.hasOwnProperty.call(FESTIVAL_SHORT_ALIASES, compact)
    ? FESTIVAL_SHORT_ALIASES[compact]
    : undefined;
  if (shortId && typeof shortId === 'string' && Object.prototype.hasOwnProperty.call(FESTIVAL_BY_ID, shortId)) {
    return { ok: true, festival: FESTIVAL_BY_ID[shortId] };
  }

  const ambiguousRaw = Object.prototype.hasOwnProperty.call(FESTIVAL_AMBIGUOUS_NAMES, compact)
    ? FESTIVAL_AMBIGUOUS_NAMES[compact]
    : undefined;
  if (Array.isArray(ambiguousRaw) && ambiguousRaw.length > 0) {
    const ambiguous = ambiguousRaw;
    const opts = ambiguous.map((id) => `${FESTIVAL_BY_ID[id]?.name ?? id}(${id})`).join('、');
    return { ok: false, reason: `节庆筛选「${clipQueryEcho(q)}」命中多个节庆：${opts}，请明确指定全名或 ID。` };
  }

  const sample = FESTIVALS.slice(0, 8).map((f) => `${f.name}(${f.id})`).join('、');
  return {
    ok: false,
    reason: `未识别的节庆「${clipQueryEcho(q)}」。请传入 23 个节庆之一的完整名称或 ID，例如：${sample} 等（或传 category="festivals" 看全量总览）。`,
  };
}

export interface FestivalBrowseFilter {
  categoryFilter?: string;
  recipeFilter?: string;
  festival?: string;
  category?: string;
  recipe?: string;
  emptyCategoryColon?: boolean;
}

export function parseFestivalBrowseQuery(
  categoryRaw?: string,
  recipeRaw?: string,
): { isFestivalQuery: boolean; filter?: FestivalBrowseFilter } {
  const cat = String(categoryRaw ?? '').trim();
  const rec = String(recipeRaw ?? '').trim();
  if (!cat) return { isFestivalQuery: false };
  const m = FESTIVAL_PREFIX_RE.exec(cat);
  if (!m) return { isFestivalQuery: false };
  const hasSep = /[:：/\s]/.test(cat);
  const catSub = (m[1] ?? '').trim();
  if (hasSep && !catSub) {
    return {
      isFestivalQuery: true,
      filter: { emptyCategoryColon: true, ...(rec ? { recipeFilter: rec } : {}) },
    };
  }
  if (!catSub && !rec) return { isFestivalQuery: true };
  return {
    isFestivalQuery: true,
    filter: {
      ...(catSub ? { categoryFilter: catSub } : {}),
      ...(rec ? { recipeFilter: rec } : {}),
    },
  };
}

const BROWSE_OVERVIEW_CHAR_CAP = 3000;
const BROWSE_DETAIL_CHAR_CAP = 2500;
const BROWSE_UPCOMING_CAP = 5;

function tierShortLabel(t: 'simple' | 'chef' | 'feast'): string {
  return t === 'feast' ? '宴席' : (t === 'chef' ? '招牌' : '家常');
}

function formatOverviewGroupLine(g: FestivalAtlasGroup): string {
  const readyCnt = g.recipes.filter((r) => r.canCook).length;
  const openCnt = g.recipes.filter((r) => r.openForCooking).length;
  const festStat = g.festivalOpen
    ? '开放中'
    : (g.festivalPhase === 'unknown' || g.festivalDaysLeft >= 999
      ? '待更新'
      : (g.festivalPhase === 'after'
        ? (g.hasCrossFestivalOpenDishes ? '本节已闭' : `距正日${g.festivalDaysLeft}天`)
        : `距正日${g.festivalDaysLeft}天`));
  const festPart = `节窗${g.festivalWindowText || '待更新'}[${festStat}]`;
  const sharedPart = g.sharedWindowText
    ? `｜跨节菜窗${g.sharedWindowText}[${g.hasCrossFestivalOpenDishes ? `跨节开放${g.openSharedDishCount}道` : (g.sharedOpen ? '共享开放中' : '未开')}]`
    : '';
  const tail = openCnt > 0 ? `｜齐料${readyCnt}/${openCnt}可做` : '';
  return `◆ ${g.festivalName}(${g.festivalId}) ${g.dishCount}道｜${festPart}${sharedPart}${tail}`;
}

function formatSingleFestivalDetail(
  atlas: FestivalAtlasSummary,
  g: FestivalAtlasGroup,
  compactIngredients: boolean,
): string {
  const festStatus = g.festivalOpen
    ? '本节庆窗口开放中'
    : (g.festivalPhase === 'unknown' || g.festivalDaysLeft >= 999
      ? '下一年度历法待更新'
      : (g.festivalPhase === 'before'
        ? `本节庆窗口尚未开始${g.hasCrossFestivalOpenDishes ? '，组内跨节共享菜开放中' : `（距节日本日 ${g.festivalDaysLeft} 天）`}`
        : `本节庆窗口已闭${g.hasCrossFestivalOpenDishes ? '，组内跨节共享菜开放中' : `（距下届节日本日 ${g.festivalDaysLeft} 天）`}`));
  const sharedLine = g.sharedWindowText
    ? `${g.sharedWindowText}（${g.openSharedDishCount > 0 ? `跨节共享菜开放中，共 ${g.openSharedDishCount} 道` : (g.sharedOpen ? '跨节共享菜开放中' : '跨节共享菜窗口未开')}）`
    : '无跨节共享菜（全部仅在本节窗口开放）';
  const rows = g.recipes.map((r) => {
    const material = r.unlocked ? (r.missingLabels.length === 0 ? '材料齐·可做' : '缺料待备') : `未解锁(${r.lockReason})`;
    const rStat = r.openForCooking
      ? material
      : (r.unlocked
        ? (r.daysLeft >= 999 ? '窗口待更新' : `窗口未开（距节日本日 ${r.daysLeft} 天）`)
        : `未解锁(${r.lockReason})`);
    const ingTxt = r.ingredients
      .map((i) => `${i.label}${i.have}/${i.need}${!compactIngredients && !i.ok && i.hint ? `(${i.hint})` : ''}`)
      .join('、');
    const shareTag = r.festivalIds.length > 1 ? `·跨节:${r.festivalNames.join('/')}` : '';
    return `  - ${r.name}${r.cityTag ? `·${r.cityTag}` : ''}[${tierShortLabel(r.tier)}][${rStat}]（菜窗 ${r.windowText}${shareTag}）：${ingTxt}`;
  });
  return [
    `【节庆菜谱详情 · ${g.festivalName}（${g.festivalId}）· 本节 ${g.dishCount} 道 / 全年独立共 ${atlas.totalUniqueDishes} 道】`,
    `节庆组窗口：${g.festivalWindowText || '下一年度历法待更新'}（${festStatus}）`,
    `跨节共享菜窗口：${sharedLine}`,
    ...rows,
  ].join('\n');
}

/**
 * 生成 life_cook(action="browse", category="festivals" / "festivals:<节名或ID>", recipe?) 纯中文防爆窗图鉴文本：
 * - 首参 state 保持不动；
 * - 无过滤总览严格 <= 3,000 字符，单节展开严格 <= 2,500 字符；
 * - 双入口（recipe 与 category="festivals:<节名或ID>"）先解析节名/ID，未知或冲突显式拒绝；
 * - 清晰分列「节庆组窗口」与「跨节共享菜窗口」。
 */
export function buildFestivalBrowseText(
  state: FestivalPreviewHostState,
  dateKey: string,
  filter?: string | FestivalBrowseFilter,
): string {
  const atlas = buildFestivalAtlasGroups(state, dateKey);

  // 1. 解析并校验筛选条件（支持单参字符串或双入口对象）
  let targetFestival: FestivalDef | null = null;
  const plainRootRe = /^(?:festivals?|节庆|年菜|节庆菜|节庆限定菜)$/i;
  if (typeof filter === 'string') {
    const trimmed = filter.trim();
    if (trimmed && !plainRootRe.test(trimmed)) {
      const r = resolveFestivalFilter(trimmed);
      if (!r.ok) return r.reason;
      targetFestival = r.festival;
    }
  } else if (filter && typeof filter === 'object') {
    if (filter.emptyCategoryColon) {
      return 'category="festivals:" 缺少目标节庆名称或 ID，请传如 category="festivals:winter_solstice" 或 category="festivals:冬至"。';
    }
    const rawCatQ = String(filter.categoryFilter ?? '').trim();
    const legacyCatQ = String(filter.category ?? '').trim();
    const catQ = rawCatQ || (plainRootRe.test(legacyCatQ) ? '' : legacyCatQ);
    const recQ = String(filter.recipeFilter ?? filter.recipe ?? '').trim();
    const singleQ = String(filter.festival ?? '').trim();
    if (catQ && recQ) {
      const rCat = resolveFestivalFilter(catQ);
      if (!rCat.ok) return rCat.reason;
      const rRec = resolveFestivalFilter(recQ);
      if (!rRec.ok) return rRec.reason;
      if (rCat.festival.id !== rRec.festival.id) {
        return `节庆筛选参数冲突：category 指定了「${rCat.festival.name}(${rCat.festival.id})」，但 recipe 指定了「${rRec.festival.name}(${rRec.festival.id})」，请只指定同一个节庆。`;
      }
      targetFestival = rCat.festival;
    } else if (catQ || recQ || singleQ) {
      const r = resolveFestivalFilter(catQ || recQ || singleQ);
      if (!r.ok) return r.reason;
      targetFestival = r.festival;
    }
  }

  // 2. 单节展开（严格 <= 2,500 字符）
  if (targetFestival) {
    const grp = atlas.groups.find((g) => g.festivalId === targetFestival!.id);
    if (!grp) return `未找到节庆「${targetFestival.name}」的菜谱分组。`;
    let text = formatSingleFestivalDetail(atlas, grp, false);
    if (text.length > BROWSE_DETAIL_CHAR_CAP) {
      text = formatSingleFestivalDetail(atlas, grp, true);
    }
    if (text.length > BROWSE_DETAIL_CHAR_CAP) {
      text = `${text.slice(0, BROWSE_DETAIL_CHAR_CAP - 1)}…`;
    }
    return text;
  }

  // 3. 无过滤总览（23 节分组概览 + 封顶预告，严格 <= 3,000 字符）
  const header = `【全年 ${atlas.totalFestivals} 节庆限定菜谱图鉴 · 独立共 ${atlas.totalUniqueDishes} 道】（分列节庆组窗口与跨节共享菜窗口；展开单节传 category="festivals:<节名或ID>" 或 recipe="<节名或ID>"；节庆菜仅在开放窗口可烹饪，平时可提前备料）：`;
  const groupLines = atlas.groups.map(formatOverviewGroupLine);
  const upcoming = upcomingItems(indexAtlasItems(atlas).values(), 14);
  const upcomingBlock: string[] = [];
  if (upcoming.length > 0) {
    const capped = upcoming.slice(0, BROWSE_UPCOMING_CAP);
    upcomingBlock.push(`【14 天内将开预告（前 ${capped.length}/${upcoming.length} 道）】`);
    for (const r of capped) {
      upcomingBlock.push(`  - ${r.name}（${r.festivalNames.join('/')}，菜窗 ${r.windowText}，距节日本日 ${r.daysLeft} 天）`);
    }
    if (upcoming.length > capped.length) {
      upcomingBlock.push(`  …另有 ${upcoming.length - capped.length} 道，请展开对应节庆查看备料详情。`);
    }
  }

  let full = [header, ...groupLines, ...upcomingBlock].join('\n');
  if (full.length > BROWSE_OVERVIEW_CHAR_CAP && upcomingBlock.length > 0) {
    full = [header, ...groupLines].join('\n');
  }
  if (full.length > BROWSE_OVERVIEW_CHAR_CAP) {
    full = `${full.slice(0, BROWSE_OVERVIEW_CHAR_CAP - 1)}…`;
  }
  return full;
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
