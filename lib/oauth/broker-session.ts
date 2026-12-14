import { configManager } from '@/lib/admin/config-manager';
import { logger } from '@/lib/logger';
import { observeUpstream } from '@/lib/metrics/upstream';
import { discoverOAuth } from '@/lib/oauth/discovery';
import { isEndSessionEnabled } from '@/lib/oauth/end-session';
import { redeemRefreshToken, refreshTokenServer, storeRenewedTokens } from '@/lib/oauth/slot-renewal';
import { getDiscoveryValidator, getRequiredConfig } from '@/lib/oauth/token-exchange';
import { accessTokenCookieName, decodeCachedAccessToken, refreshTokenCookieName } from '@/lib/oauth/tokens';
import { fetchUserinfo } from '@/lib/oauth/userinfo';
import { tokenSignedInAt } from '@/lib/auth/session-age';

/*
 * Signing out behind an identity broker.
 *
 * A provider that only passes the sign-in on (a Keycloak realm brokering to
 * another one) holds a session of its own, and so does the realm behind it,
 * where the person typed their password. The broker forwards a logout only
 * while its own session lives. Keycloak drops that one as soon as a sign-in
 * asked for offline_access, and it ends long before a "Remember me" session
 * behind it: signing out then leaves the person signed in there, and the next
 * click on their provider opens the mailbox without a password.
 *
 * With OAUTH_BROKER_ID_TOKEN_CLAIM set, the broker's userinfo answer carries
 * the id token of the realm behind it under that claim. It names the exact
 * session, so this server asks that realm to end it (RP-Initiated Logout by
 * POST), whatever became of the broker's. Nobody else's session is touched,
 * and one that is already gone stays gone.
 */

type CookieStore = Parameters<typeof refreshTokenServer>[0];

const LOGOUT_TIMEOUT_MS = 3000;

function brokerClaim(): string {
  return isEndSessionEnabled() ? configManager.get<string>('oauthBrokerIdTokenClaim', '')?.trim() ?? '' : '';
}

/** The issuer an id token names. Not verified here: the issuer verifies its own token. */
function issuerOf(idToken: string): string | null {
  try {
    const { iss } = JSON.parse(Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return typeof iss === 'string' && iss ? iss : null;
  } catch {
    return null;
  }
}

/** The slot's access token: the cached one while it lasts, else a renewed one, kept for the slot. */
async function slotAccessToken(cookieStore: CookieStore, slot: number, basePath: string | undefined) {
  const refreshToken = cookieStore.get(refreshTokenCookieName(slot))?.value;
  if (!refreshToken) return null;
  const server = await refreshTokenServer(cookieStore, slot, refreshToken);
  // A server the user typed is not the admin's broker.
  if (!server || server.upstream) return null;
  const cached = decodeCachedAccessToken(cookieStore.get(accessTokenCookieName(slot))?.value);
  if (cached) return { accessToken: cached.accessToken, serverId: server.serverId };

  const redemption = await redeemRefreshToken(refreshToken, server.serverId, null);
  if (redemption.kind !== 'issued' || !redemption.tokens.access_token) return null;
  const age = await tokenSignedInAt(cookieStore, slot, refreshToken);
  const { accessToken } = storeRenewedTokens(cookieStore, slot, { ...redemption.tokens, access_token: redemption.tokens.access_token }, {
    remember: age?.stamp?.remember ?? true,
    age,
    basePath,
    server,
  });
  return { accessToken, serverId: server.serverId };
}

/**
 * End the session behind the broker that `slot` signed in with. Does nothing
 * without the claim configured, and never fails the sign-out it is part of.
 * Call it before the slot's tokens are revoked: they are what tells the
 * session.
 */
export async function endBrokerSession(cookieStore: CookieStore, slot: number, basePath: string | undefined): Promise<void> {
  const claim = brokerClaim();
  if (!claim) return;
  try {
    const signIn = await slotAccessToken(cookieStore, slot, basePath);
    if (!signIn) return;
    const idToken = (await fetchUserinfo(signIn.serverId, `Bearer ${signIn.accessToken}`))?.[claim];
    const issuer = typeof idToken === 'string' ? issuerOf(idToken) : null;
    if (typeof idToken !== 'string' || !issuer) {
      logger.warn('Broker sign-out: userinfo names no id token under the configured claim', { slot, claim });
      return;
    }

    // Held to the same rule as the broker's own endpoints: its origin, or a public address.
    const { discoveryUrl } = getRequiredConfig(signIn.serverId);
    const validateEndpoint = getDiscoveryValidator(discoveryUrl);
    if (validateEndpoint && !(await validateEndpoint(issuer))) {
      logger.warn('Broker sign-out: the issuer resolves to a non-public address', { issuer });
      return;
    }
    const endpoint = (await discoverOAuth(issuer.replace(/\/+$/, ''), { validateEndpoint, issuerRule: 'own' }))?.end_session_endpoint;
    if (!endpoint || new URL(endpoint).protocol !== 'https:') {
      logger.warn('Broker sign-out: the issuer advertises no https end_session_endpoint', { issuer });
      return;
    }
    // POST keeps the id token out of access logs.
    const response = await observeUpstream('oauth', () => fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ id_token_hint: idToken }).toString(),
      redirect: 'manual',
      signal: AbortSignal.timeout(LOGOUT_TIMEOUT_MS),
    }));
    if (response.status >= 400) logger.warn('Broker sign-out: the issuer refused the logout', { issuer, status: response.status });
  } catch (error) {
    logger.warn('Broker sign-out failed', { slot, error: error instanceof Error ? error.message : 'Unknown error' });
  }
}

/**
 * Before a sign-in at `serverId` that may be someone else's: end the sessions
 * behind the broker of the accounts signed in there, or it offers only the
 * person it remembers. Every account keeps its tokens and stays signed in.
 */
export async function endBrokerSessionsAt(
  cookieStore: CookieStore,
  serverId: string | null,
  slotCount: number,
  serverOf: (slot: number) => string | null,
  basePath: string | undefined,
): Promise<void> {
  if (!brokerClaim()) return;
  const slots = Array.from({ length: slotCount }, (_, slot) => slot)
    .filter((slot) => cookieStore.get(refreshTokenCookieName(slot)) && serverOf(slot) === serverId);
  await Promise.all(slots.map((slot) => endBrokerSession(cookieStore, slot, basePath)));
}
