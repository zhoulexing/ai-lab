import { randomBytes } from 'node:crypto'
import { expect, it } from 'vitest'
import { challenge, clientId, demoOAuth } from '../src/index.js'

const origin = 'http://127.0.0.1:4310'
const redirect_uri = `${origin}/callback`
const resource = `${origin}/mcp`

it('binds redirects, consumes codes, rotates refresh tokens and revokes the grant', async () => {
  let time = 0
  const { app, authenticate } = demoOAuth(origin, () => time)
  const verifier = randomBytes(32).toString('base64url')
  const query = {
    client_id: clientId,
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
    return new URL(String(consent.headers.get('location'))).searchParams
  }
  expect(
    (
      await app.request(
        '/oauth/authorize?' +
          new URLSearchParams({ ...query, redirect_uri: 'https://example.org' }),
      )
    ).status,
  ).toBe(400)
  expect((await authorize('deny')).get('error')).toBe('access_denied')
  const exchange = {
    client_id: clientId,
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
  const first = await (await post('token', exchange)).json()
  expect((await post('token', exchange)).status).toBe(400)
  expect(authenticate(`Bearer ${first.access_token}`)?.scopes).toEqual(['shops:read'])
  time += 301000
  expect(authenticate(`Bearer ${first.access_token}`)).toBeUndefined()
  const refresh = {
    client_id: clientId,
    resource,
    grant_type: 'refresh_token',
    refresh_token: first.refresh_token,
  }
  const next = await (await post('token', refresh)).json()
  expect((await post('token', refresh)).status).toBe(400)
  expect(authenticate(`Bearer ${next.access_token}`)?.user).toBe('alice')
  await post('revoke', { token: next.refresh_token })
  expect(authenticate(`Bearer ${next.access_token}`)).toBeUndefined()
})
