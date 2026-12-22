import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  LogIn,
  LogOut,
  RefreshCw,
  Server,
  ShieldCheck,
} from 'lucide-react';

interface PingResponse {
  ok: boolean;
  status: string;
  service: string;
  uptimeSec: number;
  keepAliveEnabled: boolean;
  keepAliveIntervalSec: number;
  lastSelfPingAt: number | null;
  autoBot?: {
    runningBots: number;
    totalUsersTracked: number;
    totalOpenPositions: number;
    scanIntervalSec: number;
    lastEngineTickAt: number | null;
  };
  timestamp: number;
}

interface SecurityDeployViewProps {
  isAuthenticated: boolean;
  userName: string | null;
  userEmail: string | null;
  userPhotoUrl: string | null;
  envRequireAuth: boolean;
  allowedEmail: string;
  signingIn: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  onShowLoginGate: () => void;
}

export const SecurityDeployView: React.FC<SecurityDeployViewProps> = ({
  isAuthenticated,
  userName,
  userEmail,
  userPhotoUrl,
  envRequireAuth,
  allowedEmail,
  signingIn,
  onSignIn,
  onSignOut,
  onShowLoginGate,
}) => {
  const [pingInfo, setPingInfo] = useState<PingResponse | null>(null);
  const [pingLoading, setPingLoading] = useState<boolean>(false);
  const [pingError, setPingError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://your-app.onrender.com';
  const hostname = typeof window !== 'undefined' ? window.location.hostname : 'your-app.onrender.com';
  const pingUrl = `${origin}/api/ping`;

  const checkPing = useCallback(async () => {
    setPingLoading(true);
    setPingError(null);
    try {
      const res = await fetch('/api/ping', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as PingResponse;
      setPingInfo(data);
    } catch {
      setPingError('Unable to reach /api/ping right now.');
    } finally {
      setPingLoading(false);
    }
  }, []);

  useEffect(() => {
    void checkPing();
  }, [checkPing]);

  const copyText = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  return (
    <div className="space-y-5" data-testid="security-deploy-view">
      {/* Header */}
      <section className="bg-[#111824] border border-[#222D40] rounded-lg p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-white">Google Login, Security & Render Keep-Alive</h1>
          <p className="text-xs text-slate-400 mt-1">
            Secured by Firebase Google Sign-In with owner-isolated Firestore storage and Render Free-Tier 24/7 keep-alive support.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isAuthenticated ? (
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-[#182234] hover:bg-rose-950/60 text-slate-100 border border-[#2B3B55] transition-colors whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              Sign Out of Google
            </button>
          ) : (
            <button
              type="button"
              onClick={onShowLoginGate}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-white hover:bg-slate-100 text-slate-900 transition-colors whitespace-nowrap"
            >
              <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
              Open Google Login Screen
            </button>
          )}
          <button
            type="button"
            disabled={pingLoading}
            onClick={checkPing}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-[#0B0F17] hover:bg-[#161F2E] text-slate-200 border border-[#222D40] rounded-md whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${pingLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Test /api/ping
          </button>
        </div>
      </section>

      {/* Google Login Status & Render Free-Tier Keep-Alive */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="bg-[#111824] border border-[#222D40] rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-white">Google Login & Cloud Protection</h2>
            </div>
            <span className={`text-xs font-mono ${isAuthenticated ? 'text-emerald-400' : 'text-amber-400'}`}>
              {isAuthenticated ? 'GOOGLE VERIFIED' : 'GUEST PREVIEW'}
            </span>
          </div>

          <div className="space-y-2.5 text-xs text-slate-300">
            <div className="flex items-center justify-between py-2 border-b border-[#1C2536]">
              <span className="text-slate-400">Google Account</span>
              <span className="inline-flex items-center gap-2 font-mono text-slate-100">
                {userPhotoUrl && (
                  <img
                    src={userPhotoUrl}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="w-4 h-4 rounded-full border border-emerald-500/40"
                  />
                )}
                {userEmail ? `${userName ? `${userName} (${userEmail})` : userEmail}` : 'Not signed in'}
              </span>
            </div>
            <div className="flex items-center justify-between py-2 border-b border-[#1C2536]">
              <span className="text-slate-400">Render Login Enforcement</span>
              <span className="font-mono text-slate-100">
                {envRequireAuth ? 'Required (Google Login Only)' : 'Google Login First (Guest Optional in Dev)'}
              </span>
            </div>
            <div className="flex items-center justify-between py-2 border-b border-[#1C2536]">
              <span className="text-slate-400">Owner Email Filter</span>
              <span className="font-mono text-slate-100">
                {allowedEmail ? allowedEmail : 'Any verified Google user (isolated per user)'}
              </span>
            </div>
            <div className="flex items-center justify-between py-2">
              <span className="text-slate-400">Firebase Authorized Domain</span>
              <button
                type="button"
                onClick={() => copyText('host', hostname)}
                className="inline-flex items-center gap-1.5 font-mono text-emerald-300 hover:text-emerald-200"
              >
                <span>{hostname}</span>
                {copiedKey === 'host' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              </button>
            </div>
          </div>

          <button
            type="button"
            disabled={signingIn}
            onClick={onSignIn}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-semibold rounded-md bg-white hover:bg-slate-100 disabled:opacity-60 text-slate-900 transition-colors"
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
            {signingIn
              ? 'Signing in with Google...'
              : isAuthenticated
                ? 'Switch Google Account'
                : 'Continue with Google'}
          </button>
        </section>

        {/* Render Free-Tier Keep-Alive Card */}
        <section className="bg-[#111824] border border-[#222D40] rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-emerald-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-white">Render Free-Tier Keep-Alive</h2>
            </div>
            <span className={`text-xs font-mono ${pingInfo?.ok ? 'text-emerald-400' : 'text-slate-400'}`}>
              {pingInfo?.ok ? `ALIVE · UP ${pingInfo.uptimeSec}s` : 'CHECKING...'}
            </span>
          </div>

          {pingError && <div className="text-xs text-rose-400">{pingError}</div>}

          <p className="text-xs text-slate-400 leading-relaxed">
            Render Free web services sleep after 15 minutes of inactivity. Your server runs an automatic SSRF-safe self-ping every 13 minutes on Render, plus a free <span className="font-mono text-slate-200">/api/ping</span> endpoint you can monitor externally with UptimeRobot or cron-job.org every 10 minutes.
          </p>

          <div className="bg-[#0B0F17] border border-[#222D40] rounded-md p-3 flex items-center justify-between gap-2">
            <code className="text-xs font-mono text-emerald-300 truncate">{pingUrl}</code>
            <button
              type="button"
              onClick={() => copyText('ping', pingUrl)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] bg-[#182234] hover:bg-[#22314A] text-slate-200 border border-[#2B3B55] rounded shrink-0"
            >
              {copiedKey === 'ping' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              {copiedKey === 'ping' ? 'Copied' : 'Copy URL'}
            </button>
          </div>

          {pingInfo && (
            <div className="grid grid-cols-3 gap-2.5 text-xs font-mono tabular-nums pt-1">
              <div className="bg-[#0E141F] border border-[#1C2536] rounded p-2.5">
                <div className="text-[10px] font-sans text-slate-400">Built-In Self-Ping</div>
                <div className="text-slate-100 mt-0.5">
                  {pingInfo.keepAliveEnabled
                    ? `Active (${Math.round(pingInfo.keepAliveIntervalSec / 60)}m)`
                    : 'Auto on Render'}
                </div>
              </div>
              <div className="bg-[#0E141F] border border-[#1C2536] rounded p-2.5">
                <div className="text-[10px] font-sans text-slate-400">24×7 Server Bot</div>
                <div className={`mt-0.5 ${(pingInfo.autoBot?.runningBots ?? 0) > 0 ? 'text-emerald-400' : 'text-slate-300'}`}>
                  {(pingInfo.autoBot?.runningBots ?? 0) > 0
                    ? `${pingInfo.autoBot?.runningBots} ON · ${pingInfo.autoBot?.scanIntervalSec ?? 20}s`
                    : `Idle · ${pingInfo.autoBot?.scanIntervalSec ?? 20}s`}
                </div>
              </div>
              <div className="bg-[#0E141F] border border-[#1C2536] rounded p-2.5">
                <div className="text-[10px] font-sans text-slate-400">Server Uptime</div>
                <div className="text-emerald-400 mt-0.5">{pingInfo.uptimeSec}s</div>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Step-by-Step Render Deployment Guide */}
      <section className="bg-[#111824] border border-[#222D40] rounded-lg p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Server className="w-4 h-4 text-sky-400" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-white">Deploy on Render Free Tier with Google Login</h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 text-xs">
          <div className="bg-[#0E141F] border border-[#1E293B] rounded-md p-3.5 space-y-1.5">
            <div className="font-mono text-[11px] text-emerald-400 font-semibold">STEP 1 · BLUEPRINT</div>
            <div className="font-semibold text-slate-100">Import render.yaml on Render</div>
            <p className="text-slate-400 leading-relaxed">
              Push to GitHub and open Render Dashboard → New → Blueprint. <code className="text-slate-200">render.yaml</code> sets up the Free plan, build/start commands, and <code className="text-slate-200">/api/ping</code> health check.
            </p>
          </div>

          <div className="bg-[#0E141F] border border-[#1E293B] rounded-md p-3.5 space-y-1.5">
            <div className="font-mono text-[11px] text-emerald-400 font-semibold">STEP 2 · GOOGLE LOGIN</div>
            <div className="font-semibold text-slate-100">Authorize Your Render Domain</div>
            <p className="text-slate-400 leading-relaxed">
              In Firebase Console → Authentication → Settings → Authorized domains, add your Render hostname (e.g. <code className="text-slate-200">niftypulse-desk.onrender.com</code>) so Google Sign-In works immediately.
            </p>
          </div>

          <div className="bg-[#0E141F] border border-[#1E293B] rounded-md p-3.5 space-y-1.5">
            <div className="font-mono text-[11px] text-emerald-400 font-semibold">STEP 3 · OWNER ONLY (OPTIONAL)</div>
            <div className="font-semibold text-slate-100">Lock to Your Gmail</div>
            <p className="text-slate-400 leading-relaxed">
              Keep <code className="text-slate-200">VITE_REQUIRE_AUTH=true</code> so Google Login is required. Optionally set <code className="text-slate-200">VITE_ALLOWED_EMAIL</code> to your Gmail if only you should access your Render app.
            </p>
          </div>

          <div className="bg-[#0E141F] border border-[#1E293B] rounded-md p-3.5 space-y-1.5">
            <div className="font-mono text-[11px] text-emerald-400 font-semibold">STEP 4 · 24/7 UPTIME</div>
            <div className="font-semibold text-slate-100">Keep Render Free Tier Awake</div>
            <p className="text-slate-400 leading-relaxed">
              Add a free 10-minute HTTP check on cron-job.org or UptimeRobot pointing to <code className="text-slate-200">https://your-app.onrender.com/api/ping</code> alongside the built-in 13-minute server self-ping.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
};
