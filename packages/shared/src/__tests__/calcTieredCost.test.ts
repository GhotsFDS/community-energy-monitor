import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { calcTieredCost, TIER_PRICING } from '../constants.js'

describe('calcTieredCost', () => {
  it('0 kWh 费用为 0', () => {
    assert.equal(calcTieredCost(0), 0)
  })

  it('第一阶梯内 (≤200kWh) 按 0.52 元/kWh', () => {
    assert.equal(calcTieredCost(100), +(100 * 0.52).toFixed(2))
    assert.equal(calcTieredCost(200), +(200 * 0.52).toFixed(2))
  })

  it('第二阶梯 (200-400kWh) 按 0.55 元/kWh', () => {
    // 300kWh = 200*0.52 + 100*0.55 = 104 + 55 = 159
    assert.equal(calcTieredCost(300), 159)
    assert.equal(calcTieredCost(400), +(200 * 0.52 + 200 * 0.55).toFixed(2))
  })

  it('第三阶梯 (>400kWh) 按 0.68 元/kWh', () => {
    // 500kWh = 200*0.52 + 200*0.55 + 100*0.68 = 104 + 110 + 68 = 282
    assert.equal(calcTieredCost(500), 282)
  })

  it('阶梯边界值正确', () => {
    const { tier1, tier2 } = TIER_PRICING
    // 恰好在边界处
    const at200 = calcTieredCost(tier1.limit)
    const at201 = calcTieredCost(tier1.limit + 1)
    assert.ok(at201 > at200, '201kWh 应比 200kWh 费用高')

    const at400 = calcTieredCost(tier2.limit)
    const at401 = calcTieredCost(tier2.limit + 1)
    assert.ok(at401 > at400, '401kWh 应比 400kWh 费用高')
  })

  it('费用随用电量单调递增', () => {
    let prev = 0
    for (const kwh of [50, 100, 200, 300, 400, 500, 1000]) {
      const cost = calcTieredCost(kwh)
      assert.ok(cost >= prev, `${kwh}kWh 费用应 >= ${kwh - 50}kWh 费用`)
      prev = cost
    }
  })
})
