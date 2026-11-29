import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import {
  createAccountApi,
  getUserAccountsApi,
  getAccountBalanceApi,
} from '../services/account.service';
import {
  createTransactionApi,
  getUserTransactionsApi,
  createInitialFundsApi,
} from '../services/transaction.service';
import StepUpChallengeModal from '../components/StepUpChallengeModal';
import AiCopilotDrawer from '../components/AiCopilotDrawer';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Bot,
  Check,
  Copy,
  CreditCard,
  DollarSign,
  Landmark,
  LogOut,
  PlusCircle,
  RefreshCw,
  Send,
  Shield,
  ShieldAlert,
  Wallet,
} from 'lucide-react';

const STATUS_BADGE_STYLES = {
  ACTIVE: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400',
  FROZEN: 'bg-rose-500/10 border-rose-500/30 text-rose-400',
  CLOSED: 'bg-slate-500/10 border-slate-500/30 text-slate-400',
};

const TXN_STATUS_STYLES = {
  COMPLETED: 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400',
  PENDING: 'bg-amber-500/10 border-amber-500/20 text-amber-300',
  FAILED: 'bg-rose-500/10 border-rose-500/20 text-rose-400',
  REVERSED: 'bg-slate-500/10 border-slate-500/20 text-slate-300',
};

export default function DashboardPage() {
  const { user, logout } = useAuth();

  const [accounts, setAccounts] = useState([]);
  const [balances, setBalances] = useState({});
  const [transactions, setTransactions] = useState([]);

  const [isLoadingAccounts, setIsLoadingAccounts] = useState(true);
  const [isCreatingAccount, setIsCreatingAccount] = useState(false);
  const [isRefreshingTxns, setIsRefreshingTxns] = useState(true);
  const [accountMessage, setAccountMessage] = useState(null);

  const [transferData, setTransferData] = useState({
    fromAccount: '',
    toAccount: '',
    amount: '',
    remarks: '',
  });
  const [transferLoading, setTransferLoading] = useState(false);
  const [transferMessage, setTransferMessage] = useState(null);

  const [activeChallenge, setActiveChallenge] = useState(null);
  const [isCopilotOpen, setIsCopilotOpen] = useState(false);

  const [depositData, setDepositData] = useState({
    toAccount: '',
    amount: '',
  });
  const [depositLoading, setDepositLoading] = useState(false);
  const [depositMessage, setDepositMessage] = useState(null);

  const [copiedId, setCopiedId] = useState('');

  const fetchAccountBalance = useCallback(async (accountId) => {
    try {
      const res = await getAccountBalanceApi(accountId);
      setBalances((prev) => ({
        ...prev,
        [accountId]: res.balance,
      }));
    } catch (err) {
      console.error(`Failed to load balance for account ${accountId}:`, err);
    }
  }, []);

  const fetchAccounts = useCallback(async () => {
    setIsLoadingAccounts(true);
    try {
      const data = await getUserAccountsApi();
      const userAccounts = data.accounts || [];
      setAccounts(userAccounts);

      if (userAccounts.length > 0) {
        setTransferData((prev) => ({
          ...prev,
          fromAccount: prev.fromAccount || userAccounts[0]._id,
        }));
        setDepositData((prev) => ({
          ...prev,
          toAccount: prev.toAccount || userAccounts[0]._id,
        }));
      }

      userAccounts.forEach((acc) => {
        fetchAccountBalance(acc._id);
      });
    } catch (err) {
      console.error('Failed to load accounts:', err);
    } finally {
      setIsLoadingAccounts(false);
    }
  }, [fetchAccountBalance]);

  const fetchTransactions = useCallback(async () => {
    setIsRefreshingTxns(true);
    try {
      const data = await getUserTransactionsApi();
      setTransactions(data.transactions || []);
    } catch (err) {
      console.error('Failed to fetch transactions:', err);
    } finally {
      setIsRefreshingTxns(false);
    }
  }, []);

  useEffect(() => {
    fetchAccounts();
    fetchTransactions();
  }, [fetchAccounts, fetchTransactions]);

  const handleCreateAccount = async () => {
    setIsCreatingAccount(true);
    setAccountMessage(null);
    try {
      await createAccountApi();
      await fetchAccounts();
      setAccountMessage({ type: 'success', text: 'New bank account opened.' });
    } catch (err) {
      setAccountMessage({
        type: 'error',
        text: err.message || 'Failed to create account. Please try again.',
      });
    } finally {
      setIsCreatingAccount(false);
    }
  };

  const handleCopyId = (id) => {
    navigator.clipboard.writeText(id);
    setCopiedId(id);
    setTimeout(() => setCopiedId(''), 2000);
  };

  const handleTransferSuccessCleanup = async (res, customText) => {
    const metaParts = [];
    if (res?.risk?.score !== undefined) {
      metaParts.push(`Risk ${res.risk.score}/100`);
    }
    if (res?.risk?.evalTimeMs !== undefined) {
      metaParts.push(`${res.risk.evalTimeMs}ms Tier-0`);
    }
    if (res?.risk?.aiDecision === 'DE_ESCALATE_ALLOW') {
      metaParts.push('Cleared by AI review');
    }

    setTransferMessage({
      type: 'success',
      text: customText || res?.message || 'Transfer completed.',
      meta: metaParts.join(' · '),
    });

    setTransferData((prev) => ({ ...prev, amount: '', remarks: '' }));
    await Promise.all([fetchAccounts(), fetchTransactions()]);
  };

  const handleTransferSubmit = async (e) => {
    e.preventDefault();
    if (!transferData.fromAccount || !transferData.toAccount || !transferData.amount) {
      setTransferMessage({ type: 'error', text: 'Fill in sender, receiver account ID, and amount.' });
      return;
    }

    if (transferData.fromAccount === transferData.toAccount.trim()) {
      setTransferMessage({ type: 'error', text: 'Sender and receiver accounts cannot be the same.' });
      return;
    }

    setTransferLoading(true);
    setTransferMessage(null);

    try {
      const res = await createTransactionApi({
        fromAccount: transferData.fromAccount,
        toAccount: transferData.toAccount.trim(),
        amount: transferData.amount,
        remarks: transferData.remarks,
      });
      await handleTransferSuccessCleanup(res);
    } catch (err) {
      if (err.status === 403 && err.data?.status === 'CHALLENGE_REQUIRED') {
        setActiveChallenge(err.data);
        setTransferMessage({
          type: 'warning',
          text: err.data.message || 'Verification code sent to your email.',
          meta: `Risk score ${err.data.riskScore}/100`,
        });
      } else if (err.status === 403 && err.data?.status === 'ACCOUNT_FROZEN') {
        setTransferMessage({
          type: 'error',
          text: err.data.message || 'Account frozen due to a critical security alert.',
          meta: err.data.reason || '',
        });
        await fetchAccounts();
      } else {
        setTransferMessage({
          type: 'error',
          text: err.message || 'Transfer failed. Verify receiver ID and available balance.',
        });
      }
    } finally {
      setTransferLoading(false);
    }
  };

  const handleChallengeVerified = async (res) => {
    setActiveChallenge(null);
    await handleTransferSuccessCleanup(
      res,
      res?.message || 'Verification accepted and transfer settled.'
    );
  };

  const handleDepositSubmit = async (e) => {
    e.preventDefault();
    if (!depositData.toAccount || !depositData.amount) {
      setDepositMessage({ type: 'error', text: 'Select an account and enter an amount.' });
      return;
    }

    setDepositLoading(true);
    setDepositMessage(null);

    try {
      const res = await createInitialFundsApi({
        toAccount: depositData.toAccount.trim(),
        amount: depositData.amount,
      });

      setDepositMessage({
        type: 'success',
        text: res.message || 'Initial funds deposited.',
      });

      setDepositData((prev) => ({ ...prev, amount: '' }));
      await Promise.all([fetchAccounts(), fetchTransactions()]);
    } catch (err) {
      setDepositMessage({
        type: 'error',
        text:
          err.message ||
          'Deposit failed. Ensure your user has system funding permissions.',
      });
    } finally {
      setDepositLoading(false);
    }
  };

  const isMyAccount = (accId) => {
    if (!accId) return false;
    const cleanId = typeof accId === 'object' ? accId._id : accId;
    return accounts.some((a) => a._id === cleanId);
  };

  return (
    <div className="min-h-[100dvh] bg-[#0A0C10] text-slate-100 font-sans pb-16">
      {/* Header */}
      <header className="sticky top-0 z-30 bg-[#12161F]/90 backdrop-blur-md border-b border-white/10 px-4 sm:px-6 h-16 flex items-center">
        <div className="max-w-7xl w-full mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center text-emerald-400">
              <Landmark size={18} strokeWidth={1.75} />
            </div>
            <div className="flex items-baseline gap-2.5">
              <span className="text-lg font-bold tracking-tight text-white">
                kube<span className="text-slate-400 font-normal">Pay</span>
              </span>
              <span className="hidden sm:inline text-[11px] px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-slate-400">
                Core Ledger
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setIsCopilotOpen(true)}
              className="px-3.5 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 hover:bg-emerald-500/20 transition-all active:scale-[0.98] flex items-center gap-1.5 text-xs font-medium cursor-pointer whitespace-nowrap"
            >
              <Bot size={15} strokeWidth={1.75} />
              <span>Copilot</span>
            </button>

            <div className="text-right hidden sm:block pl-2 border-l border-white/10">
              <div className="text-sm font-semibold text-white flex items-center gap-2 justify-end">
                <span>{user?.name || 'User'}</span>
                {user?.systemUser && (
                  <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 border border-amber-500/30">
                    System
                  </span>
                )}
              </div>
              <div className="text-xs text-slate-400">{user?.email}</div>
            </div>

            <button
              type="button"
              onClick={logout}
              className="p-2.5 rounded-xl bg-white/5 text-slate-300 border border-white/10 hover:text-rose-300 hover:bg-rose-500/10 hover:border-rose-500/25 transition-all flex items-center gap-1.5 text-xs font-medium cursor-pointer"
              title="Sign out"
            >
              <LogOut size={15} strokeWidth={1.75} />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 pt-8 space-y-10">
        {/* 1. Accounts Overview */}
        <section className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-white flex items-center gap-2">
                <Wallet size={19} strokeWidth={1.75} className="text-slate-400" />
                <span>Bank accounts</span>
              </h1>
              <p className="text-xs text-slate-400 mt-1">
                Manage active ledger accounts, copy account identifiers, and inspect real-time balances.
              </p>
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={fetchAccounts}
                disabled={isLoadingAccounts}
                className="px-3.5 py-2 rounded-xl bg-white/5 border border-white/10 text-slate-300 hover:text-white hover:bg-white/10 text-xs font-medium transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw
                  size={14}
                  strokeWidth={1.75}
                  className={isLoadingAccounts ? 'animate-spin' : ''}
                />
                <span>Refresh</span>
              </button>

              <button
                type="button"
                onClick={handleCreateAccount}
                disabled={isCreatingAccount}
                className="px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 hover:bg-emerald-400 text-xs font-semibold transition-all active:scale-[0.98] flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <PlusCircle size={15} strokeWidth={1.75} />
                <span>{isCreatingAccount ? 'Creating...' : 'Open account'}</span>
              </button>
            </div>
          </div>

          {accountMessage && (
            <div
              className={`p-3 rounded-xl text-xs font-medium border ${
                accountMessage.type === 'success'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
              }`}
              role="status"
            >
              {accountMessage.text}
            </div>
          )}

          {isLoadingAccounts && accounts.length === 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {[0, 1, 2].map((skeleton) => (
                <div
                  key={skeleton}
                  className="p-5 rounded-2xl bg-[#12161F] border border-white/10 space-y-4 animate-pulse"
                >
                  <div className="flex justify-between">
                    <div className="h-4 w-24 rounded bg-white/10" />
                    <div className="h-4 w-14 rounded bg-white/10" />
                  </div>
                  <div className="h-8 w-36 rounded bg-white/10" />
                  <div className="h-8 w-full rounded bg-white/5" />
                </div>
              ))}
            </div>
          ) : accounts.length === 0 ? (
            <div className="p-8 rounded-2xl bg-[#12161F] border border-white/10 text-center space-y-2.5">
              <CreditCard size={32} strokeWidth={1.5} className="mx-auto text-slate-500" />
              <p className="text-sm text-slate-200 font-medium">No bank accounts found</p>
              <p className="text-xs text-slate-400">
                Select Open account above to initialize your first INR ledger account.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {accounts.map((acc, index) => {
                const balance = balances[acc._id];
                const status = acc.status || 'ACTIVE';
                const badgeClass =
                  STATUS_BADGE_STYLES[status] || STATUS_BADGE_STYLES.ACTIVE;

                return (
                  <div
                    key={acc._id}
                    className="p-5 rounded-2xl bg-[#12161F] border border-white/10 hover:border-white/20 transition-colors flex flex-col justify-between space-y-4"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-slate-400">
                          Account #{index + 1}
                        </span>
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-md border font-semibold uppercase ${badgeClass}`}
                        >
                          {status}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-500 font-mono">
                        {acc.currency || 'INR'}
                      </span>
                    </div>

                    <div>
                      <span className="text-[11px] font-medium text-slate-400">
                        Available balance
                      </span>
                      <div className="text-2xl font-bold text-white mt-0.5 flex items-center justify-between tabular-nums">
                        <span>
                          ₹ {balance !== undefined ? balance.toLocaleString() : '—'}
                        </span>
                        <button
                          type="button"
                          onClick={() => fetchAccountBalance(acc._id)}
                          className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-white/5 transition-colors cursor-pointer"
                          title="Refresh balance"
                        >
                          <RefreshCw size={14} strokeWidth={1.75} />
                        </button>
                      </div>
                    </div>

                    <div className="pt-3 border-t border-white/10 flex items-center justify-between text-xs">
                      <div className="truncate max-w-[200px]">
                        <span className="text-[10px] text-slate-500 block">Account ID</span>
                        <span className="font-mono text-slate-300 text-[11px] select-all">
                          {acc._id}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopyId(acc._id)}
                        className="px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 hover:bg-white/10 text-slate-300 text-xs flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        {copiedId === acc._id ? (
                          <>
                            <Check size={12} strokeWidth={1.75} className="text-emerald-400" />
                            <span className="text-emerald-400 font-medium text-[11px]">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy size={12} strokeWidth={1.75} />
                            <span className="text-[11px]">Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 2. Transfer & Funding Workspace */}
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          {/* Transfer Money Card */}
          <div className="p-6 rounded-2xl bg-[#12161F] border border-white/10 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-white flex items-center gap-2">
                  <Send size={17} strokeWidth={1.75} className="text-emerald-400" />
                  <span>Transfer money</span>
                </h2>
                <p className="text-xs text-slate-400 mt-1">
                  Protected by Tier-0 risk scoring and Tier-1 AI step-up review.
                </p>
              </div>
              <span className="text-[10px] font-mono px-2 py-1 rounded-md bg-[#0A0C10] border border-white/10 text-slate-400 shrink-0">
                Daily limit ₹50,000
              </span>
            </div>

            {transferMessage && (
              <div
                className={`p-3.5 rounded-xl text-xs border space-y-1 ${
                  transferMessage.type === 'success'
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                    : transferMessage.type === 'warning'
                      ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                      : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                }`}
                role="status"
              >
                <div className="font-medium flex items-center gap-2">
                  {transferMessage.type === 'warning' && (
                    <ShieldAlert size={14} strokeWidth={1.75} className="shrink-0" />
                  )}
                  <span>{transferMessage.text}</span>
                </div>
                {transferMessage.meta && (
                  <p className="text-[11px] opacity-85 font-mono tabular-nums">
                    {transferMessage.meta}
                  </p>
                )}
              </div>
            )}

            <form onSubmit={handleTransferSubmit} className="space-y-4">
              <div className="space-y-2">
                <label htmlFor="from-account" className="block text-xs font-medium text-slate-300">
                  From account
                </label>
                <select
                  id="from-account"
                  value={transferData.fromAccount}
                  onChange={(e) =>
                    setTransferData({ ...transferData, fromAccount: e.target.value })
                  }
                  required
                  className="w-full bg-[#0A0C10] text-white text-xs rounded-xl py-3 px-3 border border-white/15 focus:border-emerald-400 focus:outline-none transition-colors tabular-nums"
                >
                  {accounts.map((acc, idx) => (
                    <option key={acc._id} value={acc._id}>
                      Account #{idx + 1} ({acc._id}) — ₹{' '}
                      {balances[acc._id] !== undefined ? balances[acc._id].toLocaleString() : '0'}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label htmlFor="to-account" className="block text-xs font-medium text-slate-300">
                  Receiver account ID
                </label>
                <input
                  id="to-account"
                  type="text"
                  required
                  placeholder="Enter 24-character account ObjectId"
                  value={transferData.toAccount}
                  onChange={(e) =>
                    setTransferData({ ...transferData, toAccount: e.target.value })
                  }
                  className="w-full bg-[#0A0C10] text-white placeholder-slate-500 text-xs rounded-xl py-3 px-3 border border-white/15 focus:border-emerald-400 focus:outline-none font-mono"
                />
              </div>

              <div className="space-y-2">
                <label htmlFor="transfer-amount" className="block text-xs font-medium text-slate-300">
                  Amount (₹)
                </label>
                <div className="relative flex items-center">
                  <span className="absolute left-3.5 text-slate-400 text-sm font-semibold">₹</span>
                  <input
                    id="transfer-amount"
                    type="number"
                    min="1"
                    required
                    placeholder="500"
                    value={transferData.amount}
                    onChange={(e) =>
                      setTransferData({ ...transferData, amount: e.target.value })
                    }
                    className="w-full bg-[#0A0C10] text-white placeholder-slate-500 text-sm rounded-xl py-3 pl-8 pr-4 border border-white/15 focus:border-emerald-400 focus:outline-none font-semibold tabular-nums"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label htmlFor="transfer-remarks" className="block text-xs font-medium text-slate-300">
                    Payment remarks (optional)
                  </label>
                  <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                    {transferData.remarks.length}/200
                  </span>
                </div>
                <input
                  id="transfer-remarks"
                  type="text"
                  maxLength={200}
                  placeholder="e.g. Semester 4 tuition fee, rent, or invoice settlement"
                  value={transferData.remarks}
                  onChange={(e) =>
                    setTransferData({ ...transferData, remarks: e.target.value })
                  }
                  className="w-full bg-[#0A0C10] text-white placeholder-slate-500 text-xs rounded-xl py-3 px-3 border border-white/15 focus:border-emerald-400 focus:outline-none"
                />
                <p className="text-[11px] text-slate-500">
                  Recorded on the ledger and evaluated during security checks.
                </p>
              </div>

              <button
                type="submit"
                disabled={transferLoading || accounts.length === 0}
                className="w-full py-3 rounded-xl bg-emerald-500 text-slate-950 font-semibold text-xs hover:bg-emerald-400 transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer"
              >
                {transferLoading ? (
                  <>
                    <RefreshCw size={14} strokeWidth={1.75} className="animate-spin" />
                    <span>Evaluating risk & settling...</span>
                  </>
                ) : (
                  <>
                    <span>Send money</span>
                    <ArrowUpRight size={15} strokeWidth={1.75} />
                  </>
                )}
              </button>
            </form>
          </div>

          {/* Initial Deposit / Funding Card */}
          <div className="p-6 rounded-2xl bg-[#12161F] border border-white/10 space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-white flex items-center gap-2">
                <DollarSign size={17} strokeWidth={1.75} className="text-slate-300" />
                <span>Deposit initial funds</span>
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                System-level credit funding to seed an account for testing.
              </p>
            </div>

            {depositMessage && (
              <div
                className={`p-3 rounded-xl text-xs font-medium border ${
                  depositMessage.type === 'success'
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                }`}
                role="status"
              >
                {depositMessage.text}
              </div>
            )}

            <form onSubmit={handleDepositSubmit} className="space-y-4">
              <div className="space-y-2">
                <label htmlFor="deposit-account" className="block text-xs font-medium text-slate-300">
                  Target account
                </label>
                <select
                  id="deposit-account"
                  value={depositData.toAccount}
                  onChange={(e) =>
                    setDepositData({ ...depositData, toAccount: e.target.value })
                  }
                  required
                  className="w-full bg-[#0A0C10] text-white text-xs rounded-xl py-3 px-3 border border-white/15 focus:border-emerald-400 focus:outline-none transition-colors"
                >
                  {accounts.map((acc, idx) => (
                    <option key={acc._id} value={acc._id}>
                      Account #{idx + 1} ({acc._id})
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label htmlFor="deposit-amount" className="block text-xs font-medium text-slate-300">
                  Deposit amount (₹)
                </label>
                <div className="relative flex items-center">
                  <span className="absolute left-3.5 text-slate-400 text-sm font-semibold">₹</span>
                  <input
                    id="deposit-amount"
                    type="number"
                    min="1"
                    required
                    placeholder="1000"
                    value={depositData.amount}
                    onChange={(e) =>
                      setDepositData({ ...depositData, amount: e.target.value })
                    }
                    className="w-full bg-[#0A0C10] text-white placeholder-slate-500 text-sm rounded-xl py-3 pl-8 pr-4 border border-white/15 focus:border-emerald-400 focus:outline-none font-semibold tabular-nums"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={depositLoading || accounts.length === 0}
                className="w-full py-3 rounded-xl bg-white/10 text-white border border-white/15 hover:bg-white/15 font-semibold text-xs transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer"
              >
                {depositLoading ? (
                  <>
                    <RefreshCw size={14} strokeWidth={1.75} className="animate-spin" />
                    <span>Depositing funds...</span>
                  </>
                ) : (
                  <>
                    <span>Deposit initial funds</span>
                    <ArrowDownLeft size={15} strokeWidth={1.75} />
                  </>
                )}
              </button>
            </form>
          </div>
        </section>

        {/* 3. Transaction History Ledger */}
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-semibold tracking-tight text-white flex items-center gap-2">
                <Shield size={19} strokeWidth={1.75} className="text-slate-400" />
                <span>Transaction history</span>
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Double-entry ledger records across your accounts.
              </p>
            </div>

            <button
              type="button"
              onClick={fetchTransactions}
              disabled={isRefreshingTxns}
              className="px-3.5 py-2 rounded-xl bg-white/5 border border-white/10 text-slate-300 hover:text-white hover:bg-white/10 text-xs font-medium transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                size={14}
                strokeWidth={1.75}
                className={isRefreshingTxns ? 'animate-spin' : ''}
              />
              <span>Refresh ledger</span>
            </button>
          </div>

          <div className="bg-[#12161F] border border-white/10 rounded-2xl overflow-hidden">
            {isRefreshingTxns && transactions.length === 0 ? (
              <div className="p-6 space-y-3 animate-pulse">
                {[0, 1, 2].map((row) => (
                  <div key={row} className="h-10 rounded-lg bg-white/5" />
                ))}
              </div>
            ) : transactions.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <p className="text-sm text-slate-200 font-medium">No transactions recorded yet</p>
                <p className="text-xs text-slate-400">
                  Deposit funds or initiate a transfer to populate the ledger.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#0A0C10]/80 border-b border-white/10 text-slate-400 text-[11px] font-medium">
                    <tr>
                      <th className="py-3.5 px-4">Type</th>
                      <th className="py-3.5 px-4">Amount</th>
                      <th className="py-3.5 px-4">Remarks</th>
                      <th className="py-3.5 px-4">From account</th>
                      <th className="py-3.5 px-4">To account</th>
                      <th className="py-3.5 px-4">Status</th>
                      <th className="py-3.5 px-4">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 text-slate-300">
                    {transactions.map((txn) => {
                      const fromId =
                        typeof txn.fromAccount === 'object'
                          ? txn.fromAccount?._id
                          : txn.fromAccount;
                      const toId =
                        typeof txn.toAccount === 'object' ? txn.toAccount?._id : txn.toAccount;

                      const isCredit = isMyAccount(toId);
                      const isDebit = isMyAccount(fromId);
                      const txnStatus = txn.status || 'COMPLETED';
                      const statusClass =
                        TXN_STATUS_STYLES[txnStatus] || TXN_STATUS_STYLES.COMPLETED;

                      return (
                        <tr key={txn._id} className="hover:bg-white/[0.02] transition-colors">
                          <td className="py-3.5 px-4">
                            {isCredit && !isDebit ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 font-semibold text-[10px]">
                                <ArrowDownLeft size={12} strokeWidth={1.75} />
                                CREDIT
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-rose-500/10 border border-rose-500/20 text-rose-400 font-semibold text-[10px]">
                                <ArrowUpRight size={12} strokeWidth={1.75} />
                                DEBIT
                              </span>
                            )}
                          </td>

                          <td className="py-3.5 px-4 font-semibold text-sm tabular-nums whitespace-nowrap">
                            <span
                              className={
                                isCredit && !isDebit ? 'text-emerald-400' : 'text-slate-100'
                              }
                            >
                              {isCredit && !isDebit ? '+' : '-'} ₹{' '}
                              {txn.amount?.toLocaleString()}
                            </span>
                          </td>

                          <td className="py-3.5 px-4 max-w-[200px]">
                            {txn.remarks ? (
                              <span
                                className="text-slate-200 truncate block"
                                title={txn.remarks}
                              >
                                {txn.remarks}
                              </span>
                            ) : (
                              <span className="text-slate-500">—</span>
                            )}
                          </td>

                          <td className="py-3.5 px-4 font-mono text-[11px] text-slate-400">
                            <span className={isMyAccount(fromId) ? 'text-white font-medium' : ''}>
                              {fromId || 'System'}
                            </span>
                          </td>

                          <td className="py-3.5 px-4 font-mono text-[11px] text-slate-400">
                            <span className={isMyAccount(toId) ? 'text-white font-medium' : ''}>
                              {toId || 'Unknown'}
                            </span>
                          </td>

                          <td className="py-3.5 px-4">
                            <span
                              className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${statusClass}`}
                            >
                              {txnStatus}
                            </span>
                          </td>

                          <td className="py-3.5 px-4 text-slate-400 text-[11px] whitespace-nowrap tabular-nums">
                            {txn.createdAt
                              ? new Date(txn.createdAt).toLocaleString()
                              : 'Recent'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      </main>

      <StepUpChallengeModal
        challenge={activeChallenge}
        onClose={() => setActiveChallenge(null)}
        onVerified={handleChallengeVerified}
      />

      <AiCopilotDrawer
        isOpen={isCopilotOpen}
        onClose={() => setIsCopilotOpen(false)}
        onTransferCompleted={(res) => {
          setIsCopilotOpen(false);
          handleTransferSuccessCleanup(res);
        }}
        onChallengeRequired={(challengeData) => {
          setIsCopilotOpen(false);
          setActiveChallenge(challengeData);
        }}
        onAccountFrozen={async (frozenData) => {
          setIsCopilotOpen(false);
          setTransferMessage({
            type: 'error',
            text: frozenData?.message || 'Account frozen due to security alert.',
            meta: frozenData?.reason || '',
          });
          await fetchAccounts();
        }}
      />
    </div>
  );
}
