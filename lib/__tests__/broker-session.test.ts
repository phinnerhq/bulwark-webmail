import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), debug: vi.fn(), info: vi.fn() } }));
let config: Record<string, unknown> = {};
vi.mock('@/lib/admin/config-manager', () => ({ configManager: { get: (key: string, fallback?: unknown) => config[key] ?? fallback } }));
vi.mock('@/lib/auth/session-age', () => ({ tokenSignedInAt: async () => ({ signedInAt: 1, stamp: { remember: false } }) }));
const redeemRefreshToken = vi.fn();
const storeRenewedTokens = vi.fn((_c: unknown, _s: unknown, tokens: { access_token: string }) => ({ accessToken: tokens.access_token, expiresIn: 300 }));
vi.mock('@/lib/oauth/slot-renewal', () => ({
  redeemRefreshToken: (...args: unknown[]) => redeemRefreshToken(...args),
  refreshTokenServer: async (cookies: { get(n: string): { value: string } | undefined }, slot: number) =>
    ({ serverId: cookies.get(slot === 0 ? 'jmap_rts' : `jmap_rts_${slot}`)?.value ?? null, upstream: null }),
  storeRenewedTokens: (...args: Parameters<typeof storeRenewedTokens>) => storeRenewedTokens(...args),
}));
const validator = vi.fn(async (_url: string) => true);
vi.mock('@/lib/oauth/token-exchange', () => ({
  getRequiredConfig: () => ({ discoveryUrl: 'https://auth.example/realms/hub' }),
  getDiscoveryValidator: () => validator,
}));
const discoverOAuth = vi.fn();
vi.mock('@/lib/oauth/discovery', () => ({ discoverOAuth: (...args: unknown[]) => discoverOAuth(...args) }));
const fetchUserinfo = vi.fn();
vi.mock('@/lib/oauth/userinfo', () => ({ fetchUserinfo: (...args: unknown[]) => fetchUserinfo(...args) }));

const { endBrokerSession, endBrokerSessionsAt } = await import('@/lib/oauth/broker-session');

const idToken = (claims: object) => `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
const brand = idToken({ iss: 'https://auth.example/realms/brand', sid: 'alice' });
const fetchMock = vi.fn();
const inAnHour = () => Math.floor(Date.now() / 1000) + 3600;

function cookies(values: Record<string, string>) {
  const store = new Map(Object.entries(values));
  return { get: (n: string) => (store.has(n) ? { name: n, value: store.get(n)! } : undefined), set: vi.fn(), delete: vi.fn() } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  config = { oauthBrokerIdTokenClaim: 'broker_id_token' };
  validator.mockResolvedValue(true);
  fetchUserinfo.mockResolvedValue({ sub: 'a', broker_id_token: brand });
  discoverOAuth.mockResolvedValue({ end_session_endpoint: 'https://auth.example/realms/brand/logout' });
  fetchMock.mockResolvedValue({ status: 200 });
  vi.stubGlobal('fetch', fetchMock);
});

describe('signing out behind an identity broker', () => {
  it('ends the session the account signed in with, keeping the id token out of the URL', async () => {
    await endBrokerSession(cookies({ jmap_rt: 'rt', jmap_rts: 'north', jmap_at: `${inAnHour()}.at` }), 0, '');
    expect(fetchUserinfo).toHaveBeenCalledWith('north', 'Bearer at');
    expect(discoverOAuth).toHaveBeenCalledWith('https://auth.example/realms/brand', expect.objectContaining({ issuerRule: 'own' }));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://auth.example/realms/brand/logout');
    expect(init).toMatchObject({ method: 'POST', redirect: 'manual' });
    expect(new URLSearchParams(init.body).get('id_token_hint')).toBe(brand);
    expect(redeemRefreshToken).not.toHaveBeenCalled();
  });

  it('renews a run-out access token and keeps what the renewal issued', async () => {
    redeemRefreshToken.mockResolvedValue({ kind: 'issued', tokens: { access_token: 'new', refresh_token: 'rt2' } });
    await endBrokerSession(cookies({ jmap_rt: 'rt', jmap_rts: 'north' }), 0, '');
    expect(storeRenewedTokens.mock.calls[0][2]).toMatchObject({ refresh_token: 'rt2' });
    expect(fetchUserinfo).toHaveBeenCalledWith('north', 'Bearer new');
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('does nothing without the claim configured, or with provider sign-out turned off', async () => {
    const jar = cookies({ jmap_rt: 'rt', jmap_at: `${inAnHour()}.at` });
    config = {};
    await endBrokerSession(jar, 0, '');
    config = { oauthBrokerIdTokenClaim: 'broker_id_token', oauthEndSession: false };
    await endBrokerSession(jar, 0, '');
    expect(fetchUserinfo).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['the claim is missing', () => fetchUserinfo.mockResolvedValue({ sub: 'a' })],
    ['the claim is no token', () => fetchUserinfo.mockResolvedValue({ sub: 'a', broker_id_token: 'nope' })],
    ['the issuer is an internal address', () => validator.mockResolvedValue(false)],
    ['the logout is over plain http', () => discoverOAuth.mockResolvedValue({ end_session_endpoint: 'http://auth.example/logout' })],
  ])('sends the id token nowhere when %s', async (_name, arrange) => {
    arrange();
    await endBrokerSession(cookies({ jmap_rt: 'rt', jmap_at: `${inAnHour()}.at` }), 0, '');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('lets the sign-out go on when the provider is out of reach', async () => {
    fetchMock.mockRejectedValue(new Error('down'));
    await expect(endBrokerSession(cookies({ jmap_rt: 'rt', jmap_at: `${inAnHour()}.at` }), 0, '')).resolves.toBeUndefined();
  });

  it('before a sign-in, ends only the sessions of accounts at that server', async () => {
    const at = `${inAnHour()}.`;
    const jar = cookies({ jmap_rt: 'a', jmap_rts: 'north', jmap_at: `${at}alice`, jmap_rt_1: 'b', jmap_rts_1: 'south', jmap_at_1: `${at}bob` });
    const serverOf = (slot: number) => ['north', 'south'][slot] ?? null;
    await endBrokerSessionsAt(jar, 'south', 5, serverOf, '');
    expect(fetchUserinfo.mock.calls).toEqual([['south', 'Bearer bob']]);
  });
});
