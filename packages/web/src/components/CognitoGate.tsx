import { Authenticator, ThemeProvider, type Theme } from '@aws-amplify/ui-react';
import '@aws-amplify/ui-react/styles.css';
import { I18n } from 'aws-amplify/utils';
import { fetchUserAttributes, signOut } from 'aws-amplify/auth';
import { useEffect, useState, type ReactNode } from 'react';
import '../lib/cognito';
import { getLang, t } from '../lib/i18n';
import type { Session } from '../lib/session';

// The Authenticator ships no Hindi; these cover the screens volunteers see.
I18n.putVocabulariesForLanguage('hi', {
  'Sign In': 'साइन इन',
  'Sign in': 'साइन इन करें',
  'Create Account': 'खाता बनाएँ',
  Email: 'ईमेल',
  'Enter your Email': 'अपना ईमेल लिखें',
  Password: 'पासवर्ड',
  'Enter your Password': 'अपना पासवर्ड लिखें',
  'Confirm Password': 'पासवर्ड दोबारा लिखें',
  'Please confirm your Password': 'पासवर्ड दोबारा लिखें',
  Name: 'नाम',
  'Enter your Name': 'अपना नाम लिखें',
  'Forgot your password?': 'पासवर्ड भूल गए?',
  'Reset Password': 'पासवर्ड बदलें',
  'Send code': 'कोड भेजें',
  'Back to Sign In': 'साइन इन पर वापस',
  Confirm: 'पुष्टि करें',
  'Confirmation Code': 'पुष्टि कोड',
  'Enter your code': 'अपना कोड लिखें',
  'Resend Code': 'कोड फिर भेजें',
  'We Emailed You': 'हमने आपको ईमेल भेजा है',
  Submit: 'भेजें',
  'Signing in': 'साइन इन हो रहा है',
  'Creating Account': 'खाता बन रहा है',
});

const theme: Theme = {
  name: 'blanketrun',
  tokens: {
    colors: {
      brand: { primary: { 80: '#f4a340', 90: '#e0912f', 100: '#c97d1f' } },
    },
  },
};

/** Cognito sign-in / sign-up / verification; then hands the app a session built from the ID token's user. */
export default function CognitoGate({ children }: { children: (session: Session, signOut: () => void) => ReactNode }) {
  I18n.setLanguage(getLang());
  return (
    <ThemeProvider theme={theme}>
      <div className="cognito">
        <div className="brand-lg">
          <span className="logo" aria-hidden>
            ▤
          </span>
          <h1>Blanket Run</h1>
        </div>
        <Authenticator signUpAttributes={['name']} loginMechanisms={['email']}>
          {({ user }) => (user ? <SignedIn userId={user.userId}>{children}</SignedIn> : <></>)}
        </Authenticator>
      </div>
    </ThemeProvider>
  );
}

function SignedIn({ userId, children }: { userId: string; children: (session: Session, signOut: () => void) => ReactNode }) {
  const [name, setName] = useState<string>();
  useEffect(() => {
    fetchUserAttributes()
      .then((a) => setName(a.name ?? a.email ?? t('Volunteer')))
      .catch(() => setName(t('Volunteer')));
  }, [userId]);
  if (!name) return null;
  return <div className="cognito-app">{children({ volunteerId: userId, name }, () => void signOut())}</div>;
}
