import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Bot, CheckCircle2, RefreshCw, Send, ShieldAlert, X } from 'lucide-react';
import { approveAiTransferApi, sendAiChatApi } from '../services/ai.service';

const STARTER_PROMPTS = [
  'Check my account balances',
  'Show my last 5 transactions',
  'Analyze my spending this month',
];

export default function AiCopilotDrawer({
  isOpen,
  onClose,
  onTransferCompleted,
  onChallengeRequired,
  onAccountFrozen,
}) {
  const [messages, setMessages] = useState([
    {
      role: 'assistant',
      content:
        'Ask about account balances, monthly spending, recent ledger activity, or prepare a transfer with cryptographic confirmation.',
      action: null,
    },
  ]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [approvingToken, setApprovingToken] = useState('');
  const endRef = useRef(null);

  useEffect(() => {
    if (isOpen) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const submitMessage = async (textToSend) => {
    const clean = textToSend.trim();
    if (!clean || sending) return;

    const historyForApi = messages
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, { role: 'user', content: clean }]);
    setInput('');
    setSending(true);

    try {
      const res = await sendAiChatApi({
        message: clean,
        conversationHistory: historyForApi,
      });

      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: res.reply || 'Request processed.',
          action: res.action || null,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: err.message || 'Unable to reach AI Copilot right now.',
          isError: true,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleFormSubmit = (e) => {
    e.preventDefault();
    submitMessage(input);
  };

  const handleApproveTransfer = async (confirmationToken, messageIdx) => {
    if (!confirmationToken || approvingToken) return;
    setApprovingToken(confirmationToken);

    try {
      const res = await approveAiTransferApi({ confirmationToken });
      setMessages((prev) =>
        prev.map((msg, idx) =>
          idx === messageIdx ? { ...msg, actionStatus: 'APPROVED', action: null } : msg
        )
      );
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: res.message || 'Transfer executed and recorded in ledger.',
        },
      ]);
      onTransferCompleted(res);
    } catch (err) {
      if (err.status === 403 && err.data?.status === 'CHALLENGE_REQUIRED') {
        setMessages((prev) =>
          prev.map((msg, idx) =>
            idx === messageIdx ? { ...msg, actionStatus: 'CHALLENGED', action: null } : msg
          )
        );
        setMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            content:
              'Security engine flagged this transfer for step-up verification. Enter the email OTP in the verification dialog.',
          },
        ]);
        onChallengeRequired(err.data);
      } else if (err.status === 403 && err.data?.status === 'ACCOUNT_FROZEN') {
        onAccountFrozen(err.data);
        setMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            content: err.data?.message || 'Account frozen due to security violation.',
            isError: true,
          },
        ]);
      } else {
        setMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            content: err.message || 'Transfer approval failed.',
            isError: true,
          },
        ]);
      }
    } finally {
      setApprovingToken('');
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/60 backdrop-blur-[2px]">
      <aside
        className="w-full max-w-md h-full bg-[#12161F] border-l border-white/10 flex flex-col shadow-2xl shadow-black/70"
        aria-label="KubePay Financial Copilot"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between bg-[#0E121A]">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-400">
              <Bot size={16} strokeWidth={1.75} />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Financial copilot</h2>
              <p className="text-[11px] text-slate-400">Tool-augmented ledger assistant</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
            aria-label="Close Copilot"
          >
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {messages.length === 1 && (
            <div className="flex flex-wrap gap-2">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => submitMessage(prompt)}
                  className="text-[11px] px-3 py-1.5 rounded-lg bg-[#0A0C10] border border-white/10 text-slate-300 hover:text-white hover:border-white/25 transition-colors cursor-pointer text-left"
                >
                  {prompt}
                </button>
              ))}
            </div>
          )}

          {messages.map((msg, idx) => (
            <div
              key={idx}
              className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[88%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                  msg.role === 'user'
                    ? 'bg-emerald-500 text-slate-950 font-medium'
                    : msg.isError
                      ? 'bg-rose-500/10 border border-rose-500/25 text-rose-300'
                      : 'bg-[#0A0C10] border border-white/10 text-slate-200'
                }`}
              >
                {msg.content}
              </div>

              {/* Human-in-the-Loop Transfer Confirmation Card */}
              {msg.action?.type === 'TRANSFER_CONFIRMATION_REQUIRED' && msg.action.details && (
                <div className="mt-2 w-full max-w-[92%] rounded-xl bg-[#0A0C10] border border-emerald-500/30 p-3.5 space-y-3">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-emerald-400 font-semibold flex items-center gap-1.5">
                      <ShieldAlert size={13} strokeWidth={1.75} />
                      <span>Transfer authorization required</span>
                    </span>
                    <span className="font-mono text-slate-400">HMAC-signed</span>
                  </div>

                  <div className="space-y-1 text-xs">
                    <div className="flex justify-between">
                      <span className="text-slate-400">Recipient</span>
                      <span className="text-white font-medium">
                        {msg.action.details.recipientName || msg.action.details.toAccount}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Amount</span>
                      <span className="text-white font-semibold tabular-nums">
                        ₹ {Number(msg.action.details.amount).toLocaleString()}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Remaining balance</span>
                      <span className="text-slate-300 tabular-nums">
                        ₹ {Number(msg.action.details.availableBalanceAfter).toLocaleString()}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={approvingToken === msg.action.confirmationToken}
                    onClick={() => handleApproveTransfer(msg.action.confirmationToken, idx)}
                    className="w-full py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs transition-all active:scale-[0.98] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {approvingToken === msg.action.confirmationToken ? (
                      <>
                        <RefreshCw size={13} strokeWidth={1.75} className="animate-spin" />
                        <span>Authorizing...</span>
                      </>
                    ) : (
                      <>
                        <span>Confirm transfer</span>
                        <ArrowUpRight size={14} strokeWidth={1.75} />
                      </>
                    )}
                  </button>
                </div>
              )}

              {msg.actionStatus === 'APPROVED' && (
                <span className="mt-1.5 text-[11px] text-emerald-400 flex items-center gap-1">
                  <CheckCircle2 size={12} strokeWidth={1.75} />
                  <span>Confirmed and settled</span>
                </span>
              )}
            </div>
          ))}

          {sending && (
            <div className="flex items-start">
              <div className="rounded-xl px-3.5 py-2.5 bg-[#0A0C10] border border-white/10 text-xs text-slate-400 flex items-center gap-2">
                <RefreshCw size={12} strokeWidth={1.75} className="animate-spin" />
                <span>Inspecting ledger...</span>
              </div>
            </div>
          )}

          <div ref={endRef} />
        </div>

        {/* Input */}
        <form onSubmit={handleFormSubmit} className="p-4 border-t border-white/10 bg-[#0E121A]">
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about balances, analytics, or transfers..."
              disabled={sending}
              className="flex-1 rounded-xl bg-[#0A0C10] border border-white/15 px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              className="p-2.5 rounded-xl bg-emerald-500 text-slate-950 hover:bg-emerald-400 transition-all active:scale-[0.98] disabled:opacity-50 cursor-pointer"
              aria-label="Send message"
            >
              <Send size={15} strokeWidth={1.75} />
            </button>
          </div>
        </form>
      </aside>
    </div>
  );
}
