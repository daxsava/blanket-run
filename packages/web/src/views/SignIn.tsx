import { useState } from 'react';
import { BoltIcon, Logo, ShieldIcon, ThermoIcon } from '../components/Icons';
import { Snow } from '../components/Snow';
import { t } from '../lib/i18n';
import { signIn, type Session } from '../lib/session';

export function SignIn({ onSignedIn }: { onSignedIn: (s: Session) => void }) {
  const [name, setName] = useState('');
  return (
    <main className="signin">
      <Snow />
      <div className="brand-lg">
        <span className="logo">
          <Logo size={72} />
        </span>
        <h1>
          Blanket <span className="grad-text">Run</span>
        </h1>
        <p className="muted">{t('Warm blankets to night shelters, tonight.')}</p>
      </div>
      <div className="signin-points">
        <div>
          <ThermoIcon size={22} />
          <br />
          {t('Coldest shelters first')}
        </div>
        <div>
          <BoltIcon size={22} />
          <br />
          {t('One tap to claim')}
        </div>
        <div>
          <ShieldIcon size={22} />
          <br />
          {t('Never double-booked')}
        </div>
      </div>
      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onSignedIn(signIn(name));
        }}
      >
        <label htmlFor="name">{t('Your name')}</label>
        <input id="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ravi Kumar" autoFocus maxLength={40} />
        <button className="btn btn-primary btn-block btn-xl" disabled={!name.trim()}>
          {t('Start volunteering')}
        </button>
        <p className="fineprint">{t('Local demo sign-in. The deployed app uses Amazon Cognito.')}</p>
      </form>
    </main>
  );
}
