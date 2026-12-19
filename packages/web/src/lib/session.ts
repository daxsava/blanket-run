export interface Session {
  volunteerId: string;
  name: string;
}

const KEY = 'br.session';

export function getSession(): Session | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null');
  } catch {
    return null;
  }
}

/** Local demo sign-in. In AWS, identity comes from Cognito (Amplify Auth) instead. */
export function signIn(name: string): Session {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'volunteer';
  const session = { volunteerId: `${slug}-${Math.random().toString(36).slice(2, 6)}`, name: name.trim() };
  localStorage.setItem(KEY, JSON.stringify(session));
  return session;
}

export function signOut() {
  localStorage.removeItem(KEY);
}

/** Which sign-in the build uses: the local name-only demo, or Amazon Cognito (deployed). */
export const AUTH_MODE: 'local' | 'cognito' = import.meta.env.VITE_AUTH === 'cognito' ? 'cognito' : 'local';

/**
 * Headers that identify the caller. Local: the demo identity headers (the API only trusts them with
 * AUTH_MODE=local). Deployed: the Cognito ID token, verified by API Gateway's JWT authorizer.
 * Async because Amplify may refresh the token first; offline that throws and the outbox simply retries later.
 */
export async function authHeaders(opts: { coordinator?: boolean } = {}): Promise<Record<string, string>> {
  if (AUTH_MODE === 'cognito') {
    const { idToken } = await import('./cognito');
    return { authorization: `Bearer ${await idToken()}` };
  }
  const s = getSession();
  return {
    'x-volunteer-id': s?.volunteerId ?? 'coordinator',
    ...(s ? { 'x-volunteer-name': encodeURIComponent(s.name) } : {}),
    ...(opts.coordinator ? { 'x-role': 'coordinator' } : {}),
  };
}
