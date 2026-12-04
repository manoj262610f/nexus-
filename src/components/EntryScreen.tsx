import { ArrowRight, Building2, Cloud, LogIn, Play, ShieldCheck, Terminal, UtensilsCrossed } from 'lucide-react';
import { useState } from 'react';
import { useFirebase } from '../firebase/FirebaseProvider';

interface EntryScreenProps {
  storageMode: 'FIRESTORE' | 'DEMO_ADAPTER';
  geminiConfigured: boolean;
  onEnter: (operatorName: string, startMissionMode: boolean) => void;
}

export function EntryScreen({ storageMode, geminiConfigured, onEnter }: EntryScreenProps) {
  const { user, authBusy, firestoreOnline, metadata, signInWithGoogle, signOutUser } = useFirebase();
  const [operatorName, setOperatorName] = useState('Alex Rivera (Demo SRE Lead)');
  const [authError, setAuthError] = useState<string | null>(null);

  const effectiveOperator = user?.displayName || operatorName;

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    try {
      const signedIn = await signInWithGoogle();
      if (signedIn?.displayName) {
        setOperatorName(signedIn.displayName);
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google sign-in failed.');
    }
  };

  return (
    <div className="min-h-screen bg-[#070B14] text-slate-100 flex flex-col justify-center px-6 py-12">
      <div className="max-w-5xl mx-auto w-full grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
        <div className="lg:col-span-7 space-y-6">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-cyan-400 tracking-wide">
            <ShieldCheck className="w-4 h-4" />
            <span>QBite – SVCE Smart Cafe Synthetic Simulation</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{storageMode === 'FIRESTORE' ? 'Cloud Firestore Persistence' : 'Simulation Mode'}</span>
          </div>

          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white leading-tight [text-wrap:balance]">
            NEXUS AI
            <span className="block text-lg sm:text-2xl font-medium text-slate-300 mt-2">
              Autonomous Enterprise Operations Intelligence
            </span>
          </h1>

          <p className="text-xs font-mono tracking-widest uppercase text-cyan-400">
            Detect · Understand · Decide · Recover · Verify
          </p>

          <p className="text-sm sm:text-base text-slate-400 leading-relaxed max-w-xl">
            Enterprise IT incident intelligence platform demonstrated on{' '}
            <span className="text-slate-200 font-medium">QBite – SVCE Smart Cafe</span>. Investigate Student, Kitchen,
            and Administrator workflow disruptions across 6 interconnected virtual services and 6 injectable QBite
            failure scenarios (plus 5 legacy benchmark scenarios).
          </p>

          <div className="rounded-lg border border-amber-500/30 bg-[#0B1220] p-4 flex items-start gap-3">
            <Building2 className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="text-xs text-slate-300 space-y-1">
              <p className="font-medium text-white">Cloud Firestore Persistence &amp; QBite Isolation</p>
              <p className="text-slate-400">
                NEXUS AI persists operational records exclusively in Cloud Firestore database{' '}
                <span className="font-mono text-cyan-300">{metadata.firestoreDatabaseId}</span>. Recovery executions
                and fault-injection scenarios operate in a controlled sandbox so live QBite production data remains
                read-only and untouched.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-800/80">
            <div>
              <p className="text-xs font-medium text-slate-400">9-Stage AI Engine</p>
              <p className="text-sm text-slate-200 mt-1">Separates observed facts, missing evidence, and hypotheses</p>
            </div>
            <div>
              <p className="text-xs font-medium text-slate-400">Human Approval Gate</p>
              <p className="text-sm text-slate-200 mt-1">SHA-256 plan hash validation &amp; operator sign-off</p>
            </div>
            <div>
              <p className="text-xs font-medium text-slate-400">Verified Recovery</p>
              <p className="text-sm text-slate-200 mt-1">Before/after HTTP, latency, and error-rate verification</p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5">
          <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-6 sm:p-8 space-y-6">
            <div>
              <div className="flex items-center gap-2 text-xs font-mono text-violet-400 mb-1">
                <UtensilsCrossed className="w-3.5 h-3.5" />
                <span>PRIMARY ENTERPRISE · QBITE SVCE</span>
              </div>
              <h2 className="text-lg font-semibold text-white">Intelligence Command Centre</h2>
              <p className="text-xs text-slate-400 mt-1">
                Sign in with Google for Firebase Cloud Sync or enter a demo operator identity to launch the 21 modules.
              </p>
            </div>

            <div className="space-y-4">
              <div>
                <label htmlFor="operator-name" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Operator Identity
                </label>
                <input
                  id="operator-name"
                  type="text"
                  value={effectiveOperator}
                  onChange={(e) => setOperatorName(e.target.value)}
                  disabled={Boolean(user)}
                  className="w-full rounded-lg border border-slate-700 bg-[#070B14] px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500 disabled:opacity-75"
                  placeholder="Enter operator name"
                />
              </div>

              <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3.5 space-y-2 text-xs">
                <div className="flex items-center justify-between text-slate-300">
                  <span className="text-slate-400">Primary Enterprise</span>
                  <span className="font-mono text-cyan-400">QBite – SVCE Smart Cafe</span>
                </div>
                <div className="flex items-center justify-between text-slate-300">
                  <span className="text-slate-400">Firebase Cloud Sync</span>
                  <span className={`font-mono ${user ? 'text-emerald-400' : firestoreOnline === false ? 'text-rose-400' : 'text-cyan-300'}`}>
                    {user
                      ? `Signed in (${user.email || 'Google'})`
                      : `${metadata.projectId} / ${metadata.firestoreDatabaseId} · Ready`}
                  </span>
                </div>
                <div className="flex items-center justify-between text-slate-300">
                  <span className="text-slate-400">Persistence Adapter</span>
                  <span className="font-mono text-slate-200">
                    {storageMode === 'FIRESTORE'
                      ? `Cloud Firestore (${metadata.firestoreDatabaseId})`
                      : 'Demo Snapshot Store'}
                  </span>
                </div>
                <div className="flex items-center justify-between text-slate-300">
                  <span className="text-slate-400">Gemini Investigation</span>
                  <span className={`font-mono ${geminiConfigured ? 'text-emerald-400' : 'text-amber-400'}`}>
                    {geminiConfigured ? 'Configured (Server)' : 'Demo Analyzer Ready'}
                  </span>
                </div>
              </div>

              {authError && (
                <p className="text-xs text-rose-400 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2">
                  {authError}
                </p>
              )}
            </div>

            <div className="space-y-3 pt-1">
              {!user ? (
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={() => void handleGoogleSignIn()}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 text-sm font-medium text-cyan-200 transition-colors disabled:opacity-50"
                >
                  <LogIn className="w-4 h-4 text-cyan-400" />
                  <span>{authBusy ? 'Connecting Google Account...' : 'Sign in with Google (Cloud Sync)'}</span>
                </button>
              ) : (
                <div className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs">
                  <span className="flex items-center gap-2 text-emerald-200 truncate">
                    <Cloud className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{user.email}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void signOutUser()}
                    className="text-slate-300 hover:text-white underline shrink-0 ml-2"
                  >
                    Sign out
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => onEnter(effectiveOperator.trim() || 'Alex Rivera (Demo SRE Lead)', false)}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-medium text-white transition-colors"
              >
                <Terminal className="w-4 h-4" />
                <span>Enter Command Center</span>
                <ArrowRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => onEnter(effectiveOperator.trim() || 'Alex Rivera (Demo SRE Lead)', true)}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-violet-500/40 bg-violet-500/10 hover:bg-violet-500/20 text-sm font-medium text-violet-200 transition-colors"
              >
                <Play className="w-4 h-4 text-violet-400" />
                <span>Launch Mission Mode (QBite Demo)</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
