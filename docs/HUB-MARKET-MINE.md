# Hub 侧：`GET /v1/market/listings` 支持 `?mine=1`

> 给 Hub 服务端维护者。这是「鱼市街未到期摊位隐身」的**根治**那一半；
> `coopani-world-life` 客户端的兜底已经发了（见 CHANGELOG 2.1.15），
> 它会在发现这个参数生效后**自动切过来**，不需要再发一版客户端。

## 1. 要解决什么

`/v1/market/listings` 按全服排序回一页（默认/客户端 `limit=40`）。全服一两天内新增挂单
超过 40 笔，玩家自己前两天挂上去的摊位就被挤到第 41 名之后，**回执里一条 `isMine` 都没有**。
客户端据此判定「你还没挂摊子」，面板显示 `0/3`，而商品在 Hub 上仍然正常挂售 ——
玩家看到的现象是「我的东西被系统吞了」，还会因此找不到 `stallId` 去下架。

## 2. 需要的改动（最小集）

### 2.1 新增查询参数 `mine=1`

`GET /v1/market/listings?mine=1[&town_id=…][&category=…][&limit=N]`

- 语义：**只返回当前鉴权 `petId` 名下、仍在有效期内、`stockLeft > 0` 的挂单**；
- 与既有参数可组合（`town_id` / `category` 照旧生效）；
- 鉴权：沿用现有 `Authorization: Bearer <token>`，`petId` 从 token 里取，
  **不接受客户端传 `pet_id`**（否则等于允许查别人的挂摊）；
- 未带鉴权时：返回 `401`，**不要**退化成「忽略参数回全服页」——
  静默忽略正是这次问题的根源，客户端只能靠「回执里有没有别人的东西」来猜。

### 2.2 回执里带上 `total`

```json
{
  "ok": true,
  "data": {
    "buyerTownId": "lanzhou-reedpond",
    "total": 3,
    "listings": [ /* ... */ ]
  }
}
```

`total` = **应用过滤条件后、分页前的总条数**（`mine=1` 时就是「我名下共几笔」）。
客户端用它判断这一页有没有被截断：`listings.length >= total` 才算完整。
现在客户端拿不到 `total`，只能假设「没截断」——那正是把「第 41 名」误判成「0 条」的地方。

### 2.3 （可选，建议）支持 `offset`

`offset=N` + `limit=N` 做标准分页，`total` 不变。有了它，客户端连兜底那套都不用，
任何规模的挂单都能翻完。没有也能用，只是单城挂单超过 200 时仍可能漏。

## 3. 参考实现（伪代码）

```js
// GET /v1/market/listings
const mine = req.query.mine === '1' || req.query.mine === 'true';
const limit = clamp(int(req.query.limit, 40), 1, 200);
const offset = clamp(int(req.query.offset, 0), 0, 10_000);

if (mine && !req.pet) return send(401, { ok: false, error: { code: 'UNAUTHORIZED' } });

const where = ['l.stock_left > 0', 'l.expires_at > now()'];
const args = [];
if (req.query.town_id) { where.push('l.town_id = ?'); args.push(req.query.town_id); }
if (req.query.category) { where.push('l.category = ?'); args.push(req.query.category); }
if (mine) { where.push('l.seller_pet_id = ?'); args.push(req.pet.id); }

const total = db.one(`select count(*) c from listings l where ${where.join(' and ')}`, args).c;
const rows = db.all(
  `select * from listings l where ${where.join(' and ')}
   order by l.created_at desc
   limit ? offset ?`,
  [...args, limit, offset],
);

send(200, { ok: true, data: { buyerTownId: req.pet?.townId ?? null, total, listings: rows.map(toListing) } });
```

要点：`mine=1` 只是在同一套 `where` 上多一个 `seller_pet_id = ?`，排序、映射、
`isMine` 计算全部复用现有逻辑 —— 不要为它另写一条查询路径，那样两边的
有效期/库存过滤迟早不一致。

## 4. 客户端如何自动接上

`hubListMyStalls()`（`src/hub-client.ts`）的顺序是：

1. 先发 `?mine=1&limit=200`；
2. **回执里出现任何 `isMine: false` 的条目 ⇒ 判定这个 Hub 不认该参数**，
   记进进程内能力缓存，本次及后续都改走兜底（本城大页 → 全服大页 → 并集）；
3. 一旦服务端开始生效，第 1 步直接命中，`mode` 从 `fallback` 变成 `server`，
   `complete` 恒为 `true`，请求数从 2–3 次降到 1 次。

也就是说：**Hub 上线这个参数后，老客户端下个刷新周期（15 分钟）就自动变好**，
不需要用户更新扩展。

## 5. 验收用例

```bash
# 我名下有 3 笔、全服 50 笔
curl -s -H "Authorization: Bearer $TOKEN" \
  "https://<hub>/v1/market/listings?mine=1&limit=200" | jq '{total: .data.total, ids: [.data.listings[].id], mine: [.data.listings[].isMine]}'
# 期望：total == 3，且 listings 全部 isMine == true

curl -s -H "Authorization: Bearer $TOKEN" \
  "https://<hub>/v1/market/listings?limit=40" | jq '.data.total'
# 期望：50（全服总数），用于确认 total 是「分页前」的条数
```

两条都对上，客户端那边不用再改任何一行。
