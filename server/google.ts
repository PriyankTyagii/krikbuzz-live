// Checks a Firebase ID token without the Firebase Admin SDK: it is a signed JWT, and Google
// publishes the keys. The audience and issuer must be our own project.
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { config } from './config.ts';

const googleKeys = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'),
);

export type GoogleFan = { uid: string; email: string; name: string };

export async function readGoogleToken(
  idToken: string,
  projectId = config.FIREBASE_PROJECT_ID,
  keys: JWTVerifyGetKey = googleKeys,
): Promise<GoogleFan | null> {
  if (!projectId) return null;
  try {
    const { payload } = await jwtVerify(idToken, keys, {
      algorithms: ['RS256'],
      audience: projectId,
      issuer: `https://securetoken.google.com/${projectId}`,
    });
    const provider = (payload.firebase as { sign_in_provider?: string } | undefined)?.sign_in_provider;
    if (!payload.sub || typeof payload.email !== 'string' || payload.email_verified !== true) return null;
    // The project may have other sign-in methods on. This route is only for Google.
    if (provider !== 'google.com') return null;
    const name = typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim() : 'Fan';
    return { uid: payload.sub, email: payload.email.toLowerCase(), name: name.slice(0, 60) };
  } catch {
    return null;
  }
}
