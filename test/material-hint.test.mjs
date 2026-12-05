/**
 * 缺料时说清「去哪弄」。（2026-12-05，Mr.Q：「加上吧」）
 *
 * 起因：菜谱卡片只写「鲜羊奶 0/1」，不说羊奶哪来 —— 他看见篮里有「鲜牛奶」，
 * 就以为判定错了来报 bug。状态在、但她看不见，这个项目最常犯的一类缺陷。
 *
 * 判据：
 * 1. 只说**真拿得到**的路 —— 动物副产按周期产量、作物按种子价与成熟时间；
 * 2. 查不到就不写（加工品、成品菜不硬编来源），宁可不说，不许编；
 * 3. 不缺料时不产出 hint —— 不加常驻噪音。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { materialHint, evaluateRecipe, findRecipe } = await import('../src/recipes.ts');

test('缺羊奶：指向奶山羊，带价格与产量', () => {
  const hint = materialHint(['goat_milk']);
  assert.match(hint, /奶山羊/, `没指到奶山羊：${hint}`);
  assert.match(hint, /24 小时/, `没说周期：${hint}`);
  assert.match(hint, /×2/, `没说产量：${hint}`);
});

test('缺小麦：指向种子、给价与成熟时间', () => {
  const hint = materialHint(['wheat']);
  assert.match(hint, /种子/, hint);
  assert.match(hint, /小时成熟/, hint);
});

test('查不到来源的材料：给空串，不硬编', () => {
  assert.equal(materialHint(['nope_x']), '');
  assert.equal(materialHint([]), '');
});

test('不缺料就不产出 hint（不加常驻噪音）', () => {
  const recipe = findRecipe('无花果羊奶酪欧包');
  assert.ok(recipe, '这条菜谱必须存在');
  const ev = evaluateRecipe(
    {
      job: { certs: ['厨师证'] },
      skills: { cooking: 60 },
      gear: ['oven'],
      /* 篮里把三样都堆满。 */
      pantry: [
        { itemId: 'fig', name: '蜜汁无花果', qty: 5, kind: 'fruit' },
        { itemId: 'wheat', name: '黄金冬小麦', qty: 5, kind: 'starch' },
        { itemId: 'goat_milk', name: '鲜羊奶', qty: 5, kind: 'egg_dairy' },
      ],
    },
    recipe,
  );
  assert.equal(ev.ingredients.every((i) => i.ok), true, '三样都够');
  assert.deepEqual(ev.ingredients.map((i) => i.hint), ['', '', ''], '不缺料不该带 hint');
});

test('缺料时只有缺的那几样带 hint', () => {
  const recipe = findRecipe('无花果羊奶酪欧包');
  const ev = evaluateRecipe(
    {
      job: { certs: ['厨师证'] },
      skills: { cooking: 60 },
      gear: ['oven'],
      /* 只有牛奶（和羊奶不是一个东西）—— 正是他当时踩的坑。 */
      pantry: [{ itemId: 'milk', name: '鲜牛奶', qty: 15, kind: 'egg_dairy' }],
    },
    recipe,
  );
  const goat = ev.ingredients.find((i) => i.label === '鲜羊奶');
  assert.ok(goat, '必须有鲜羊奶这一行');
  assert.equal(goat.ok, false, '牛奶不能顶羊奶 —— 这正是那次误报的根');
  assert.match(goat.hint, /奶山羊/, `羊奶缺了要说去哪弄：${goat.hint}`);
});
