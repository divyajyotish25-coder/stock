import React from 'react';
import { ShieldCheck } from 'lucide-react';

interface GoogleLoginGateProps {
  signingIn: boolean;
  authError: string | null;
  strictAuthRequired: boolean;
  allowedEmailHint?: string;
  onGoogleSignIn: () => void;
  onContinueAsGuest?: () => void;
}

export const GoogleLoginGate: React.FC<GoogleLoginGateProps> = ({
  signingIn,
  authError,
  strictAuthRequired,
  allowedEmailHint,
  onGoogleSignIn,
  onContinueAsGuest,
}) => {
  return (
    <div
      data-testid="login-security-gate"
      className="min-h-screen bg-[#0B0F17] text-slate-100 flex items-center justify-center p-4"
    >
      <div className="max-w-md w-full bg-[#111824] border border-[#222D40] rounded-lg p-6 space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-md bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5 text-emerald-400" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-base font-bold text-white">NiftyPulse Desk</h1>
            <p className="text-xs text-slate-400">Sign in with Google to access your NSE trading bot</p>
          </div>
        </div>

        <p className="text-xs text-slate-300 leading-relaxed">
          Your Google account secures access on Render and automatically syncs your paper portfolio, Blind Playground history, and self-trained strategy models to your private Firebase Firestore database.
        </p>

        {allowedEmailHint && (
          <div className="p-2.5 rounded bg-[#0E141F] border border-[#222D40] text-[11px] text-slate-400">
            Restricted deployment: authorized owner account only.
          </div>
        )}

        {authError && (
          <div className="p-3 rounded bg-rose-950/50 border border-rose-500/40 text-xs text-rose-300 leading-relaxed">
            {authError}
          </div>
        )}

        <div className="space-y-2.5">
          <button
            type="button"
            disabled={signingIn}
            onClick={onGoogleSignIn}
            className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-2.5 text-sm font-semibold rounded-md bg-white hover:bg-slate-100 disabled:opacity-60 text-slate-900 transition-colors"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.44 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.09A12 12 0 0 0 12 24z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.29a7.2 7.2 0 0 1 0-4.58V6.62H1.28a12 12 0 0 0 0 10.76l4-3.09z"
              />
              <path
                fill="#EA4335"
                d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.62l4 3.09c.95-2.84 3.6-4.95 6.72-4.95z"
              />
            </svg>
            {signingIn ? 'Signing in with Google...' : 'Continue with Google'}
          </button>

          {!strictAuthRequired && onContinueAsGuest && (
            <button
              type="button"
              onClick={onContinueAsGuest}
              className="w-full py-2 px-4 text-xs text-slate-400 hover:text-slate-200 border border-[#222D40] rounded-md transition-colors"
            >
              Continue in Local Guest Preview
            </button>
          )}
        </div>

        <div className="pt-2 border-t border-[#1C2536] flex items-center justify-between text-[11px] text-slate-500">
          <span>Google OAuth · Firebase Auth</span>
          <span>Zero Real Money Risk</span>
        </div>
      </div>
    </div>
  );
};
