import React, { useEffect, useState } from 'react';
import { Lock, Mail, RefreshCw, ShieldAlert, X } from 'lucide-react';
import { verifyTransferChallengeApi } from '../services/transaction.service';

function formatCountdown(totalSeconds) {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function StepUpChallengeModal({
  challenge,
  onClose,
  onVerified,
}) {
  const [otp, setOtp] = useState('');
  const [secondsLeft, setSecondsLeft] = useState(challenge?.expiresInSeconds || 300);
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState('');

  useEffect(() => {
    setOtp('');
    setErrorText('');
    setSecondsLeft(challenge?.expiresInSeconds || 300);
  }, [challenge?.challengeId, challenge?.expiresInSeconds]);

  useEffect(() => {
    if (!challenge) return undefined;
    const timer = setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [challenge]);

  useEffect(() => {
    if (!challenge) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [challenge, submitting, onClose]);

  if (!challenge) return null;

  const isExpired = secondsLeft <= 0;

  const handleOtpChange = (e) => {
    const digitsOnly = e.target.value.replace(/\D/g, '').slice(0, 6);
    setOtp(digitsOnly);
    if (errorText) setErrorText('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isExpired) {
      setErrorText('Verification window expired. Start the transfer again.');
      return;
    }
    if (otp.length !== 6) {
      setErrorText('Enter the 6-digit verification code sent to your email.');
      return;
    }

    setSubmitting(true);
    setErrorText('');

    try {
      const res = await verifyTransferChallengeApi({
        challengeId: challenge.challengeId,
        otp,
      });
      onVerified(res);
    } catch (err) {
      setErrorText(err.message || 'Verification failed. Check your code and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="step-up-title"
    >
      <div className="w-full max-w-lg rounded-2xl bg-[#12161F] border border-white/15 shadow-2xl shadow-black/60 overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-white/10 bg-[#0E121A]">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 p-2 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-400">
              <ShieldAlert size={18} strokeWidth={1.75} />
            </div>
            <div>
              <h3 id="step-up-title" className="text-base font-semibold text-white tracking-tight">
                Step-up verification required
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                A 6-digit authorization code was sent to your registered email.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 transition-colors cursor-pointer disabled:opacity-40"
            aria-label="Close verification dialog"
          >
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Risk & AI Context */}
          <div className="rounded-xl bg-[#0A0C10] border border-white/10 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <span className="text-slate-400 font-medium">Risk score</span>
                <span className="font-mono font-semibold text-amber-300 tabular-nums">
                  {challenge.riskScore ?? '—'}/100
                </span>
                {challenge.aiTypology && (
                  <span className="px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-[10px] font-mono text-slate-300">
                    {challenge.aiTypology}
                  </span>
                )}
              </div>

              <span
                className={`font-mono text-xs font-medium tabular-nums ${
                  isExpired ? 'text-rose-400' : 'text-slate-300'
                }`}
              >
                {isExpired ? 'Expired' : formatCountdown(secondsLeft)}
              </span>
            </div>

            {challenge.aiReasoning && (
              <p className="text-xs text-slate-300 leading-relaxed">
                {challenge.aiReasoning}
              </p>
            )}

            {Array.isArray(challenge.reasons) && challenge.reasons.length > 0 && (
              <ul className="space-y-1 pt-2 border-t border-white/10">
                {challenge.reasons.map((reason, idx) => (
                  <li key={idx} className="text-[11px] text-slate-400 flex items-start gap-2">
                    <span className="mt-1.5 w-1 h-1 rounded-full bg-amber-400 shrink-0" />
                    <span>{reason}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* OTP Form */}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label htmlFor="challenge-otp-input" className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                  <Mail size={13} strokeWidth={1.75} className="text-slate-400" />
                  <span>Email verification code</span>
                </label>
                <span className="text-[11px] text-slate-500">Max 3 attempts</span>
              </div>

              <input
                id="challenge-otp-input"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                autoFocus
                disabled={isExpired || submitting}
                placeholder="000000"
                value={otp}
                onChange={handleOtpChange}
                className="w-full rounded-xl bg-[#0A0C10] border border-white/15 px-4 py-3 text-center font-mono text-xl tracking-[0.45em] text-white placeholder-slate-600 focus:border-emerald-400 focus:outline-none tabular-nums disabled:opacity-50"
              />

              {errorText ? (
                <p className="text-xs text-rose-400" role="alert">
                  {errorText}
                </p>
              ) : (
                <p className="text-[11px] text-slate-500">
                  Entering this code authorizes the pending ledger debit immediately.
                </p>
              )}
            </div>

            <div className="flex items-center justify-end gap-3 pt-1">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="px-4 py-2.5 rounded-xl bg-white/5 border border-white/10 text-xs font-medium text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>

              <button
                type="submit"
                disabled={submitting || isExpired || otp.length !== 6}
                className="px-5 py-2.5 rounded-xl bg-emerald-500 text-slate-950 hover:bg-emerald-400 font-semibold text-xs transition-all active:scale-[0.98] flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
              >
                {submitting ? (
                  <>
                    <RefreshCw size={14} strokeWidth={1.75} className="animate-spin" />
                    <span>Verifying...</span>
                  </>
                ) : (
                  <>
                    <Lock size={14} strokeWidth={1.75} />
                    <span>Authorize transfer</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
