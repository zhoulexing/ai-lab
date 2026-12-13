import { createHash, randomBytes } from 'node:crypto'
import { Hono } from 'hono'

export const clientId = 'ai-lab-local'
const codexId = 'ai-lab-codex'
const secret = () => randomBytes(32).toString('base64url')
export const challenge = (value: string) => createHash('sha256').update(value).digest('base64url')
const consentPolicy = (callback = '') =>
  `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'${callback}; frame-ancestors 'none'`
const allowed = ['shops:read', 'reports:generate']
type Session = { clientId: string; user: string; scopes: string[]; expires: number; grant: string }
type Code = Session & { pkce: string; redirect: string }
type Consent = {
  clientId: string
  pkce: string
  state: string
  scopes: string[]
  expires: number
  redirect: string
}

// Pre-registered public clients and fake identities. Bind this demo to loopback only.
export function demoOAuth(origin: string, now = Date.now) {
  const endpoint = `${origin}/mcp`
  const webRedirect = `${origin}/callback`
  function validRedirect(id: string, uri: string) {
    if (id === clientId) return uri === webRedirect
    // Native loopback redirect (RFC 8252 §7.3). Only the listener port can vary.
    if (id !== codexId || uri === webRedirect) return false
    const port = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/callback$/.exec(uri)?.[1]
    return !!port && Number(port) <= 65535
  }
  const metadata = `${origin}/.well-known/oauth-protected-resource/mcp`
  const codes = new Map<string, Code>()
  const pending = new Map<string, Consent>()
  const access = new Map<string, Session>()
  const refresh = new Map<string, Session>()
  const app = new Hono()
  function consume<T extends { expires: number; clientId: string }>(
    map: Map<string, T>,
    key: string,
    client?: string,
  ) {
    const record = map.get(key)
    if (client && record?.clientId !== client) return
    map.delete(key)
    return record && record.expires > now() ? record : undefined
  }
  function issue(session: Session) {
    const a = secret(),
      r = secret()
    access.set(a, { ...session, expires: now() + 300_000 })
    refresh.set(r, { ...session, expires: now() + 86_400_000 })
    return {
      token_type: 'Bearer',
      access_token: a,
      refresh_token: r,
      expires_in: 300,
      scope: session.scopes.join(' '),
    }
  }
  function authenticate(header: string | undefined) {
    const value = header?.match(/^Bearer (\S+)$/i)?.[1]
    if (!value) return
    const session = access.get(value)
    if (!session || session.expires <= now()) return
    return { user: session.user, scopes: session.scopes, clientId: session.clientId }
  }
  app.get('/.well-known/oauth-protected-resource/mcp', (c) =>
    c.json({
      resource: endpoint,
      authorization_servers: [origin],
      scopes_supported: allowed,
      bearer_methods_supported: ['header'],
    }),
  )
  app.get('/.well-known/oauth-authorization-server', (c) =>
    c.json({
      issuer: origin,
      authorization_response_iss_parameter_supported: true,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/oauth/token`,
      revocation_endpoint: `${origin}/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none'],
      code_challenge_methods_supported: ['S256'],
      scopes_supported: allowed,
    }),
  )
  app.use('/oauth/*', async (c, next) => {
    c.header('Cache-Control', 'no-store')
    c.header('Referrer-Policy', 'strict-origin')
    c.header('Content-Security-Policy', consentPolicy())
    await next()
  })
  app.get('/oauth/authorize', (c) => {
    const q = c.req.query()
    if (
      !q.client_id ||
      !q.redirect_uri ||
      !validRedirect(q.client_id, q.redirect_uri) ||
      q.resource !== endpoint ||
      q.response_type !== 'code' ||
      !q.state ||
      q.code_challenge_method !== 'S256' ||
      !/^[\w-]{43}$/.test(q.code_challenge ?? '')
    )
      return c.json({ error: 'invalid_request' }, 400)
    const scopes = (q.scope ?? 'shops:read').split(' ')
    if (!scopes.includes('shops:read') || scopes.some((s) => !allowed.includes(s)))
      return c.json({ error: 'invalid_scope' }, 400)
    const redirect = q.redirect_uri
    const client = q.client_id === codexId ? 'Codex' : 'AI Lab'
    if (q.client_id === codexId) {
      c.header('Content-Security-Policy', consentPolicy(` ${new URL(redirect).origin}`))
    }
    const ticket = secret()
    pending.set(ticket, {
      clientId: q.client_id,
      pkce: q.code_challenge as string,
      state: q.state,
      scopes,
      expires: now() + 120000,
      redirect,
    })
    return c.html(`<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AI Lab · 本地模拟授权</title>
      <style>
        body{background:#f3f5f3;color:#122e34;font:16px/1.6 system-ui;margin:0;padding:24px}
        main{max-width:420px;margin:10vh auto;background:white;border:1px solid #dce4e0;border-radius:18px;padding:32px}
        strong{color:#087255;letter-spacing:2px}h1{font-size:24px}
        p{color:#456467;overflow-wrap:anywhere}button,select{font:inherit;padding:9px 15px;border:1px solid #cbdad5;background:white;border-radius:8px;cursor:pointer}
        select{display:block;width:100%;margin:10px 0 28px}button[value=allow]{background:#087255;color:white}
      </style><main><strong>AI LAB</strong>
      <h1>授权 ${client} 访问模拟店铺</h1><p>本地实验账户 · 无需输入密码</p><p>请求权限：读取店铺、订单、商品和报告（shops:read）${scopes.includes('reports:generate') ? '<br>生成和取消报告（reports:generate）' : ''}</p><p>回调地址：${redirect}</p>
      <form method="post"><input type="hidden" name="ticket" value="${ticket}">
      <label>模拟商家<select name="user"><option value="alice">张三 · 水果店</option><option value="bob">李四 · 数码店</option></select></label>
      <button name="choice" value="allow">同意授权</button> <button name="choice" value="deny">拒绝</button></form></main></html>`)
  })
  app.post('/oauth/authorize', async (c) => {
    const form = await c.req.parseBody()
    const consent = consume(pending, String(form.ticket))
    if (!consent || (form.user !== 'alice' && form.user !== 'bob'))
      return c.json({ error: 'invalid_request' }, 400)
    const destination = new URL(consent.redirect)
    destination.searchParams.set('state', consent.state)
    destination.searchParams.set('iss', origin)
    if (form.choice !== 'allow') destination.searchParams.set('error', 'access_denied')
    else {
      const code = secret()
      codes.set(code, {
        clientId: consent.clientId,
        user: form.user,
        scopes: consent.scopes,
        pkce: consent.pkce,
        redirect: consent.redirect,
        expires: now() + 60_000,
        grant: secret(),
      })
      destination.searchParams.set('code', code)
    }
    return c.redirect(destination.toString(), 303)
  })
  app.post('/oauth/token', async (c) => {
    const p = await c.req.parseBody()
    if ((p.client_id !== clientId && p.client_id !== codexId) || p.resource !== endpoint)
      return c.json({ error: 'invalid_request' }, 400)
    if (p.grant_type === 'authorization_code') {
      const code = consume(codes, String(p.code), p.client_id)
      if (
        !code ||
        code.redirect !== p.redirect_uri ||
        typeof p.code_verifier !== 'string' ||
        !/^[-a-zA-Z0-9._~]{43,128}$/.test(p.code_verifier) ||
        challenge(p.code_verifier) !== code.pkce
      )
        return c.json({ error: 'invalid_grant' }, 400)
      return c.json(
        issue({
          clientId: code.clientId,
          user: code.user,
          scopes: code.scopes,
          grant: code.grant,
          expires: 0,
        }),
      )
    }
    if (p.grant_type === 'refresh_token') {
      const session = consume(refresh, String(p.refresh_token), p.client_id)
      if (!session) return c.json({ error: 'invalid_grant' }, 400)
      return c.json(issue(session))
    }
    return c.json({ error: 'unsupported_grant_type' }, 400)
  })
  app.post('/oauth/revoke', async (c) => {
    const p = await c.req.parseBody()
    const grant = (access.get(String(p.token)) ?? refresh.get(String(p.token)))?.grant
    if (grant)
      for (const map of [access, refresh])
        for (const [key, value] of map) if (value.grant === grant) map.delete(key)
    return c.body(null, 200)
  })
  return { app, authenticate, metadata }
}
