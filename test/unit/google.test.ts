// A Google token is only good if Google signed it, for our project, for a checked email.
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { beforeAll, expect, test } from 'vitest';
import { readGoogleToken } from '../../server/google.ts';

const project = 'our-project';
let sign: (over?: Record<string, unknown>, aud?: string) => Promise<string>;
let forged: string;
let keys: ReturnType<typeof createLocalJWKSet>;

beforeAll(async () => {
  const good = await generateKeyPair('RS256');
  const bad = await generateKeyPair('RS256');
  keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(good.publicKey)), kid: 'k', alg: 'RS256' }] });
  const make = (key: typeof good.privateKey, over: Record<string, unknown> = {}, aud = project) =>
    new SignJWT({ email: 'Fan@Gmail.com', email_verified: true, name: 'Fan', firebase: { sign_in_provider: 'google.com' }, ...over })
      .setProtectedHeader({ alg: 'RS256', kid: 'k' })
      .setSubject('uid-1')
      .setAudience(aud)
      .setIssuer(`https://securetoken.google.com/${aud}`)
      .setExpirationTime('5m')
      .sign(key);
  sign = (over, aud) => make(good.privateKey, over, aud);
  forged = await make(bad.privateKey);
});

test('accepts a real token and lower-cases the email', async () => {
  expect(await readGoogleToken(await sign(), project, keys)).toEqual({ uid: 'uid-1', email: 'fan@gmail.com', name: 'Fan' });
});

test('refuses forged, other-project, unverified and non-Google tokens', async () => {
  expect(await readGoogleToken(forged, project, keys)).toBeNull();
  expect(await readGoogleToken(await sign({}, 'someone-else'), project, keys)).toBeNull();
  expect(await readGoogleToken(await sign({ email_verified: false }), project, keys)).toBeNull();
  expect(await readGoogleToken(await sign({ firebase: { sign_in_provider: 'password' } }), project, keys)).toBeNull();
  expect(await readGoogleToken('not-a-token', project, keys)).toBeNull();
});
