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

export function authHeaders(): Record<string, string> {
  const s = getSession();
  return s ? { 'x-volunteer-id': s.volunteerId, 'x-volunteer-name': encodeURIComponent(s.name) } : {};
}
