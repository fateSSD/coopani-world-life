import test from 'node:test';
import assert from 'node:assert/strict';
import { buyingPower, checkBuy, purchaseReceipt, wageProofs } from '../src/wage.ts';

const bank = {
  wagePetId:'sample', wageCents:30000, buyEnabled:true, todayBuyLimit:100, todayBuyUsed:0, minExchange:10,
  barometer:{exchangeRateBps:10000,buyFeeBps:0},
};

test('额度、本人自有、日限、停用与待核分别限制可兑上限，缺字段的旧服不猜',()=>{
  const q=(extra={},cash=500)=>buyingPower({...bank,...extra},cash,'sample');
  assert.equal(q().max,10000);
  assert.equal(q({wageCents:2356}).max,2356);
  assert.equal(q({},23.56).max,2356);
  assert.equal(q({todayBuyUsed:90.01}).max,0);
  assert.match(q({wageCents:0}).text,/已核工资额度不足/);
  assert.match(q({},0).text,/自有资金不足/);
  assert.match(q({buyEnabled:false}).text,/暂停购汇/);
  assert.equal(buyingPower(bank,100,'sample',true).max,0);
  for(const extra of [{wagePetId:'another'},{wageCents:undefined},{wageCents:'10000'},{buyEnabled:undefined},
    {todayBuyUsed:0.001},{barometer:{}},{barometer:{exchangeRateBps:10000,buyFeeBps:0.5}}]){
    assert.equal(q(extra).max,0);
    assert.match(q(extra).text,/待核/);
  }
});

test('非默认牌价和费用，按分两步取整，逐分穷举验证实际可兑上限',()=>{
  for(const rate of [9000,9750,10000,11000]) for(const fee of [0,250,1234,5000]){
    for(const used of [0,20.55,89.99,90,98.76]){
      const info={...bank,todayBuyUsed:used,barometer:{exchangeRateBps:rate,buyFeeBps:fee}};
      let expected=0;
      for(let n=1000;n<=30000;n++){
        const out=Math.round(n*rate/10000), net=out-Math.round(out*fee/10000);
        if(net>=1000 && net+Math.round(used*100)<=10000) expected=n;
      }
      assert.equal(buyingPower(info,300,'sample').max,expected);
      if(expected) assert.equal(checkBuy(info,300,'sample',expected/100),'');
      assert.ok(checkBuy(info,300,'sample',(expected+1)/100));
    }
  }
});

test('回执仅认本人、原键、方向、原生数字本金和净到账，损坏工资记录不补登',()=>{
  const data={key:'old',petId:'sample',direction:'to_whale',ownPaid:100,whaleReceived:95.06,
    exchangeRateBps:9750,buyFeeBps:250,feeWhale:2.44,balance:95.06};
  const status=extra=>purchaseReceipt({...data,...extra},'sample','old',100);
  assert.equal(status({}),'paid');
  for(const extra of [{key:'x'},{petId:'x'},{direction:'to_own'},{ownPaid:'100'},{whaleReceived:95.061},
    {feeWhale:2.45},{balance:null},{resolution:'rejected'}]) assert.equal(status(extra),'unknown');
  const rejected={resolution:'rejected',petId:'sample',key:'old',amount:100,direction:'to_whale'};
  assert.equal(purchaseReceipt({...rejected,reason:'NOT_PURCHASED'},'sample','old',100),'rejected');
  assert.equal(purchaseReceipt({...rejected,reason:'TIMEOUT'},'sample','old',100),'unknown');
  assert.deepEqual(wageProofs([{stage:'open'},{key:'old'},null]),[]);
});
