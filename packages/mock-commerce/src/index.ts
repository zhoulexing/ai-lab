import { Hono } from 'hono'

const shops = [
  { id: '10001', name: '水果旗舰店', owner: 'alice' },
  { id: '10002', name: '水果分店', owner: 'alice' },
  { id: '20001', name: '数码旗舰店', owner: 'bob' },
]
const orders = [
  { id: 'A01', shopId: '10001', product: '苹果', amountFen: 4900, refunded: false },
  { id: 'A02', shopId: '10001', product: '草莓', amountFen: 6900, refunded: true },
  { id: 'A03', shopId: '10001', product: '苹果', amountFen: 3900, refunded: false },
  { id: 'B01', shopId: '10002', product: '橙子', amountFen: 2500, refunded: false },
  { id: 'C01', shopId: '20001', product: '键盘', amountFen: 24900, refunded: false },
]

export function commerceFor(user: string) {
  const visible = shops.filter((s) => s.owner === user).map(({ id, name }) => ({ id, name }))
  return new Hono()
    .get('/shops', (c) => c.json(visible))
    .get('/shops/:id/:kind', (c) => {
      const { id, kind } = c.req.param()
      if (!visible.some((s) => s.id === id)) return c.notFound()
      const rows = orders.filter((o) => o.shopId === id)
      switch (kind) {
        case 'orders':
          return c.json(rows)
        case 'products':
          return c.json([...new Set(rows.map((o) => o.product))])
        case 'metrics':
          return c.json({
            shopId: id,
            paid: rows.length,
            refunds: rows.filter((o) => o.refunded).length,
            gmvFen: rows.reduce((sum, o) => sum + o.amountFen, 0),
          })
        default:
          return c.notFound()
      }
    })
}
