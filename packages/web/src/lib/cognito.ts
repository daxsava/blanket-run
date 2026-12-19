/**
 * Amplify Auth (Amazon Cognito). Only loaded in the deployed build (VITE_AUTH=cognito), via dynamic import,
 * so the local demo bundle stays small. Pool and client ids come from the CDK stack outputs at build time.
 */
import { Amplify } from 'aws-amplify';
import { fetchAuthSession } from 'aws-amplify/auth';

const userPoolId = import.meta.env.VITE_USER_POOL_ID;
const userPoolClientId = import.meta.env.VITE_USER_POOL_CLIENT_ID;
if (!userPoolId || !userPoolClientId) throw new Error('VITE_USER_POOL_ID / VITE_USER_POOL_CLIENT_ID missing from the build');

Amplify.configure({
  Auth: {
    Cognito: {
      userPoolId,
      userPoolClientId,
      loginWith: { email: true },
    },
  },
});

/**
 * The ID token: the API's JWT authorizer checks it against the pool and this app client (audience),
 * and the API reads `sub` (volunteer id), `name` and `cognito:groups` from it. Amplify refreshes it when needed.
 */
export async function idToken(): Promise<string> {
  const session = await fetchAuthSession();
  const token = session.tokens?.idToken?.toString();
  if (!token) throw new Error('NOT_SIGNED_IN');
  return token;
}
