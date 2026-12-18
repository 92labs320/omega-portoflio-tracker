import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';

import { getKv, removeKv, setKv, wipeLocalData } from './db';
import { ACCOUNT_TOKEN_KEY, ApiError, api, getAccountToken, isCloudAvailable, setSyncEnabled } from './sync';

/**
 * Optional account: Sign in with Apple, Google or an email code.
 * Signing in links the portfolio to the account so it syncs across devices;
 * "Continue without account" keeps everything on the iPhone as before.
 */

export interface Account {
  id: string;
  email: string;
  provider: 'apple' | 'google' | 'email' | string;
}

export interface AuthMethods {
  apple: boolean;
  google: boolean;
  email: boolean;
}

const KV_ACCOUNT = 'account.info';
const KV_ONBOARDED = 'onboarding.done';

export async function getAccount(): Promise<Account | null> {
  if (!(await getAccountToken())) return null;
  const raw = await getKv(KV_ACCOUNT);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Account;
  } catch {
    return null;
  }
}

export async function isOnboarded(): Promise<boolean> {
  return (await getKv(KV_ONBOARDED)) === '1' || (await getAccountToken()) !== null;
}

export async function setOnboarded(): Promise<void> {
  await setKv(KV_ONBOARDED, '1');
}

// ---------- Native modules (loaded lazily: older installed builds don't ship them) ----------

function hasNative(name: string): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { requireOptionalNativeModule } = require('expo-modules-core') as typeof import('expo-modules-core');
    return Boolean(requireOptionalNativeModule(name));
  } catch {
    return false;
  }
}

type AppleMod = typeof import('expo-apple-authentication');
type AuthSessionMod = typeof import('expo-auth-session');

function appleModule(): AppleMod | null {
  if (!hasNative('ExpoAppleAuthentication')) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-apple-authentication') as AppleMod;
  } catch {
    return null;
  }
}

function authSessionModule(): AuthSessionMod | null {
  if (!hasNative('ExpoWebBrowser') || !hasNative('ExpoApplication')) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-auth-session') as AuthSessionMod;
  } catch {
    return null;
  }
}

const googleClientId = (): string =>
  ((Constants.expoConfig?.extra as { googleIosClientId?: string } | undefined)?.googleIosClientId ?? '').trim();

/** Which buttons to show: the server must accept the method and this build must support it. */
export async function availableMethods(): Promise<AuthMethods> {
  const none = { apple: false, google: false, email: false };
  if (!isCloudAvailable()) return none;
  let server: AuthMethods = { apple: true, google: false, email: false };
  try {
    server = await api<AuthMethods>('/api/auth/config', { method: 'GET' }, null);
  } catch {
    // Offline: still show the buttons, the sign-in call will explain.
    server = { apple: true, google: true, email: true };
  }
  const apple = appleModule();
  const appleOk = server.apple && apple !== null && (await apple.isAvailableAsync().catch(() => false));
  return {
    apple: appleOk,
    google: server.google && googleClientId().length > 0 && authSessionModule() !== null,
    email: server.email,
  };
}

// ---------- Sign in ----------

interface SignInResponse {
  token: string;
  account: Account;
}

async function finishSignIn(res: SignInResponse): Promise<Account> {
  await SecureStore.setItemAsync(ACCOUNT_TOKEN_KEY, res.token, {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
  await setKv(KV_ACCOUNT, JSON.stringify(res.account));
  await setOnboarded();
  // Upload everything on this iPhone to the account, then pull what the account already has.
  await setSyncEnabled(true);
  return res.account;
}

/** Thrown when the person closes the Apple or Google sheet: show nothing. */
export class SignInCancelled extends Error {}

export async function signInWithApple(): Promise<Account> {
  const apple = appleModule();
  if (!apple) throw new Error('Sign in with Apple needs the latest version of Omega.');
  let credential;
  try {
    credential = await apple.signInAsync({
      requestedScopes: [apple.AppleAuthenticationScope.EMAIL, apple.AppleAuthenticationScope.FULL_NAME],
    });
  } catch (e) {
    if ((e as { code?: string }).code === 'ERR_REQUEST_CANCELED') throw new SignInCancelled();
    throw e;
  }
  if (!credential.identityToken) throw new Error('Apple did not return a sign-in token. Try again.');
  return finishSignIn(
    await api<SignInResponse>(
      '/api/auth/apple',
      { method: 'POST', body: JSON.stringify({ identityToken: credential.identityToken }) },
      null,
    ),
  );
}

const GOOGLE_DISCOVERY = {
  authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenEndpoint: 'https://oauth2.googleapis.com/token',
};

export async function signInWithGoogle(): Promise<Account> {
  const AuthSession = authSessionModule();
  const clientId = googleClientId();
  if (!AuthSession || !clientId) throw new Error('Google sign-in needs the latest version of Omega.');
  // iOS OAuth clients redirect to the reversed client ID scheme, registered in app.json.
  const redirectUri = `com.googleusercontent.apps.${clientId.replace(/\.apps\.googleusercontent\.com$/, '')}:/oauthredirect`;
  const request = new AuthSession.AuthRequest({
    clientId,
    redirectUri,
    scopes: ['openid', 'email', 'profile'],
    responseType: AuthSession.ResponseType.Code,
    usePKCE: true,
    extraParams: { prompt: 'select_account' },
  });
  const result = await request.promptAsync(GOOGLE_DISCOVERY);
  if (result.type === 'cancel' || result.type === 'dismiss') throw new SignInCancelled();
  if (result.type !== 'success' || !result.params.code) throw new Error('Google sign-in did not complete. Try again.');
  const tokens = await AuthSession.exchangeCodeAsync(
    { clientId, redirectUri, code: result.params.code, extraParams: { code_verifier: request.codeVerifier ?? '' } },
    GOOGLE_DISCOVERY,
  );
  if (!tokens.idToken) throw new Error('Google did not return a sign-in token. Try again.');
  return finishSignIn(
    await api<SignInResponse>('/api/auth/google', { method: 'POST', body: JSON.stringify({ idToken: tokens.idToken }) }, null),
  );
}

export async function sendEmailCode(email: string): Promise<void> {
  await api('/api/auth/email-start', { method: 'POST', body: JSON.stringify({ email }) }, null);
}

export async function verifyEmailCode(email: string, code: string): Promise<Account> {
  return finishSignIn(
    await api<SignInResponse>('/api/auth/email-verify', { method: 'POST', body: JSON.stringify({ email, code }) }, null),
  );
}

// ---------- Session ----------

/** Forgets the account on this iPhone. With `eraseLocal`, also removes its transactions from the iPhone. */
async function clearLocalAccount(eraseLocal: boolean): Promise<void> {
  await SecureStore.deleteItemAsync(ACCOUNT_TOKEN_KEY).catch(() => {});
  await removeKv(KV_ACCOUNT);
  await setSyncEnabled(false);
  if (eraseLocal) await wipeLocalData();
}

/**
 * Signs out: the portfolio stays in the account and is removed from this iPhone,
 * so the next person (or "Continue without account") starts empty.
 * Call syncNow() before, so no change is lost.
 */
export async function signOut(): Promise<void> {
  const token = await getAccountToken();
  if (token) await api('/api/auth/session', { method: 'DELETE' }, token).catch(() => {});
  await clearLocalAccount(true);
}

/** Permanently deletes the account and its cloud data. Transactions on this iPhone are removed too. */
export async function deleteAccount(): Promise<void> {
  const token = await getAccountToken();
  if (!token) return;
  await api('/api/account', { method: 'DELETE' }, token);
  await clearLocalAccount(true);
}

/**
 * Checks the session at launch. If the account was deleted or signed out elsewhere,
 * forget it locally but keep the iPhone's transactions.
 */
export async function checkSession(): Promise<void> {
  const token = await getAccountToken();
  if (!token) return;
  try {
    const { account } = await api<{ account: Account }>('/api/auth/session', { method: 'GET' }, token);
    await setKv(KV_ACCOUNT, JSON.stringify(account));
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) await clearLocalAccount(false);
  }
}
