import { expect, it } from 'vitest'
import { commerceFor } from '../src/index.js'

it('derives metrics from paid orders and never exposes another tenant', async () => {
  const api = commerceFor('alice')
  expect(await (await api.request('/shops/10001/metrics')).json()).toEqual({
    shopId: '10001',
    paid: 3,
    refunds: 1,
    gmvFen: 15700,
  })
  expect((await api.request('/shops/20001/orders')).status).toBe(404)
  expect(await (await commerceFor('unknown').request('/shops')).json()).toEqual([])
})
