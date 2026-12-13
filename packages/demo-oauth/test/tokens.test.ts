import { randomBytes } from 'node:crypto'
import { expect, it } from 'vitest'
import { challenge, clientId, demoOAuth } from '../src/index.js'

const origin = 'http://127.0.0.1:4310'
const web = `${origin}/callback`
const native = 'http://127.0.0.1:50221/callback'
const resource = `${origin}/mcp`

it.each([
  { id: clientId, other: 'ai-lab-codex', redirect_uri: web, invalid: [native] },
  {
    id: 'ai-lab-codex',
    other: clientId,
    redirect_uri: native,
    invalid: [
      web,
      'http://127.0.0.1:0/callback',
      'http://127.0.0.1:65536/callback',
      'http://localhost:50221/callback',
      `${native}/else`,
      `${native}?a=b`,
      `${native}#fragment`,
      'http://127.0.0.1:50221@evil.example/callback',
    ],
  },
])(
  'binds redirects, codes, token rotation and revocation for $id',
  async ({ id, other, redirect_uri, invalid }) => {
    let time = 0
    const { app, authenticate } = demoOAuth(origin, () => time)
    const verifier = randomBytes(32).toString('base64url')
    const query = {
      client_id: id,
      resource,
      redirect_uri,
      state: 'test',
      response_type: 'code',
      code_challenge_method: 'S256',
      code_challenge: challenge(verifier),
    }
    const post = (route: string, p: Record<string, string>) =>
      app.request(`/oauth/${route}`, { method: 'POST', body: new URLSearchParams(p) })
    const authorize = async (choice: string) => {
      const r = await app.request(`/oauth/authorize?${new URLSearchParams(query)}`)
      const ticket = (await r.text()).match(/name="ticket" value="(.*?)"/)?.[1]
      const consent = await post('authorize', { ticket: String(ticket), user: 'alice', choice })
      const target = new URL(String(consent.headers.get('location')))
      expect(target.origin + target.pathname).toBe(redirect_uri)
      expect(target.searchParams.get('iss')).toBe(origin)
      expect(target.searchParams.get('state')).toBe(query.state)
      return target.searchParams
    }
    const metadata = await (await app.request('/.well-known/oauth-authorization-server')).json()
    expect(metadata.authorization_response_iss_parameter_supported).toBe(true)
    for (const redirect_uri of ['https://example.org', ...invalid]) {
      const params = new URLSearchParams({ ...query, redirect_uri })
      expect((await app.request(`/oauth/authorize?${params}`)).status).toBe(400)
    }
    expect((await authorize('deny')).get('error')).toBe('access_denied')
    const exchange = {
      client_id: id,
      resource,
      redirect_uri,
      grant_type: 'authorization_code',
      code_verifier: verifier,
      code: String((await authorize('allow')).get('code')),
    }
    expect(
      (await post('token', { ...exchange, code_verifier: verifier.split('').reverse().join('') }))
        .status,
    ).toBe(400)
    exchange.code = String((await authorize('allow')).get('code'))
    expect((await post('token', { ...exchange, client_id: other })).status).toBe(400)
    const first = await (await post('token', exchange)).json()
    expect((await post('token', exchange)).status).toBe(400)
    expect(authenticate(`Bearer ${first.access_token}`)?.scopes).toEqual(['shops:read'])
    expect(authenticate(`Bearer ${first.access_token}`)?.clientId).toBe(id)
    time += 301000
    expect(authenticate(`Bearer ${first.access_token}`)).toBeUndefined()
    const refresh = {
      client_id: id,
      resource,
      grant_type: 'refresh_token',
      refresh_token: first.refresh_token,
    }
    expect((await post('token', { ...refresh, client_id: other })).status).toBe(400)
    const next = await (await post('token', refresh)).json()
    expect((await post('token', refresh)).status).toBe(400)
    expect(authenticate(`Bearer ${next.access_token}`)?.user).toBe('alice')
    await post('revoke', { token: next.refresh_token })
    expect(authenticate(`Bearer ${next.access_token}`)).toBeUndefined()
  },
)
