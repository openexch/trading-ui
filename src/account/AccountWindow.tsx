// SPDX-License-Identifier: Apache-2.0
/**
 * The way into the exchange. One button opens an account for this browser;
 * whoever wants to come back from another device picks an own username and
 * password, or signs in. What a window has to say when something fails has
 * its line from the start, so nothing moves.
 */
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { EV, track } from '../analytics';
import { useAuth } from '../auth/AuthContext';
import type { AuthResult } from '../auth/AuthContext';
import type { AccountWindowProps } from '../page/ports';
import { Dialog } from '../ui';
import { accountRefusal } from '../words/refusals';
import type { AccountStep } from '../words/refusals';
import { isOutcomeUnknown, openGuestAccount } from './guest';
import { BODY, INPUT, LABEL, LINK, PRIMARY, WINDOW, WINDOW_TITLE } from './styles';

const TITLE: Readonly<Record<AccountStep, string>> = {
  guest: 'Start with demo money',
  own: 'Create a demo account',
  'sign-in': 'Sign in',
};

const USERNAME = /^[a-z0-9_]{3,20}$/;
const PASSWORD_MIN = 6;

export function AccountWindow({ start, size, onClose, onSignedIn }: AccountWindowProps) {
  const { login, register } = useAuth();
  const [step, setStep] = useState<AccountStep>(start === 'open' ? 'guest' : 'sign-in');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Closes the button for a second press before React draws it closed.
  const running = useRef(false);
  const first = useRef<HTMLElement | null>(null);

  // Never a name or a password: which way in, and whether it worked.
  useEffect(() => {
    track(EV.account_open, step === 'sign-in' ? { start } : { start, kind: step });
  }, [start, step]);
  useEffect(() => {
    first.current?.focus();
  }, [step]);

  const go = (next: AccountStep) => {
    if (running.current) return;
    setStep(next);
    setPassword('');
    setError('');
  };

  const run = async (call: () => Promise<AuthResult>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    track(EV.auth_submit, { mode: step });
    const result = await call();
    running.current = false;
    setBusy(false);
    if (!result.ok) {
      track(EV.auth_failure, { mode: step, status: result.status ?? null, code: result.code ?? null });
      setError(accountRefusal(result, step, isOutcomeUnknown(result)));
      return;
    }
    track(EV.auth_success, { mode: step });
    if (step !== 'sign-in') track(EV.account_opened, { kind: step });
    onSignedIn();
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const name = username.trim();
    if (step === 'own' && !USERNAME.test(name)) {
      setError('Use 3 to 20 lowercase letters, digits or _ for the username.');
    } else if (step === 'own' && password.length < PASSWORD_MIN) {
      setError(`Use ${PASSWORD_MIN} characters or more for the password.`);
    } else if (!name || !password) {
      setError('Enter your username and your password.');
    } else {
      void run(() => (step === 'own' ? register(name, password) : login(name, password)));
    }
  };

  // A window closed while the account is being opened would sign the person
  // in behind their back.
  const close = () => {
    if (!running.current) onClose();
  };
  const setFirst = (el: HTMLElement | null) => {
    if (el) first.current = el;
  };
  const failure = (
    <p role="alert" className="-my-2 min-h-10 text-[14px] leading-5 text-bad">
      {error}
    </p>
  );
  const link = (to: AccountStep, text: string) => (
    <button type="button" onClick={() => go(to)} className={`${LINK} ${size === 'phone' ? 'min-h-11' : ''}`}>
      {text}
    </button>
  );

  return (
    <Dialog
      open
      onClose={close}
      title={<span className={WINDOW_TITLE}>{TITLE[step]}</span>}
      sheet={size === 'phone'}
      widthClass={size === 'phone' ? '' : WINDOW}
      initialFocusRef={first}
    >
      {step === 'guest' ? (
        <div className={BODY}>
          <p className="m-0 text-[14px] leading-6">
            We open an account for this browser. No e-mail and no password. The money is not real.
          </p>
          {failure}
          <button
            ref={setFirst}
            type="button"
            aria-disabled={busy}
            onClick={() => void run(() => openGuestAccount(register))}
            className={PRIMARY}
          >
            {busy ? 'Opening your account' : 'Start'}
          </button>
          <div className="text-[14px] text-secondary">
            {link('own', 'Choose my own username')} or {link('sign-in', 'sign in')}
          </div>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className={BODY}>
          {step === 'own' && (
            <p className="m-0 text-[14px] leading-6">
              You get demo money to trade with. It is not real, and we do not ask for an e-mail.
            </p>
          )}
          <div>
            <label htmlFor="account-name" className={LABEL}>Username</label>
            <input
              id="account-name"
              ref={setFirst}
              value={username}
              onChange={e => setUsername(e.target.value)}
              disabled={busy}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              aria-describedby={step === 'own' ? 'account-name-help' : undefined}
              data-ph-mask
              className={INPUT}
            />
            {step === 'own' && (
              <div id="account-name-help" className="mt-1 text-[13px] leading-[18px] text-secondary">
                3 to 20 lowercase letters, digits or _
              </div>
            )}
          </div>
          <div>
            <label htmlFor="account-password" className={LABEL}>Password</label>
            <input
              id="account-password"
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              disabled={busy}
              autoComplete={step === 'own' ? 'new-password' : 'current-password'}
              aria-describedby={step === 'own' ? 'account-password-help' : undefined}
              data-ph-mask
              className={INPUT}
            />
            {step === 'own' && (
              <div id="account-password-help" className="mt-1 text-[13px] leading-[18px] text-secondary">
                {PASSWORD_MIN} characters or more
              </div>
            )}
          </div>
          {failure}
          <button type="submit" aria-disabled={busy} className={PRIMARY}>
            {step === 'own' ? (busy ? 'Opening your account' : 'Create account') : busy ? 'Signing in' : 'Sign in'}
          </button>
          <div className="text-[14px] text-secondary">
            {step === 'own' ? (
              <>Been here before? {link('sign-in', 'Sign in')}</>
            ) : (
              <>No account yet? {link('guest', 'Start with demo money')}</>
            )}
          </div>
        </form>
      )}
    </Dialog>
  );
}
