import React, { useEffect, useState } from 'react';
import { Search, Users, ArrowRightLeft, Receipt, TrendingUp, Briefcase, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../contexts/AppContext.tsx';
import { formatDisplayDate, formatMoney } from '../utils/format.ts';

interface SearchResults {
  customers: Array<{ id: number; name: string; phone?: string | null }>;
  transactions: Array<{ id: number; txnCode: string; description: string; txnDate: string; amount: string; direction: string }>;
  expenses: Array<{ id: number; title: string; categoryName: string; expenseDate: string; amount: string }>;
  income: Array<{ id: number; source: string; incomeDate: string; amount: string }>;
  salary: Array<{ id: number; employeeName: string; salaryPeriod: string; netSalary: string }>;
}

export const GlobalSearchModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const { t, i18n } = useTranslation('common');
  const { apiGet, navigate, prefs } = useApp();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResults | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !query.trim()) {
      setResults(null);
      return;
    }
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const data = await apiGet<SearchResults>(`/api/v1/search?q=${encodeURIComponent(query.trim())}`);
        setResults(data);
      } catch {
        setResults(null);
      } finally {
        setLoading(false);
      }
    }, 220);
    return () => clearTimeout(timer);
  }, [open, query, apiGet]);

  if (!open) return null;

  const hasAny =
    results &&
    (results.customers.length > 0 ||
      results.transactions.length > 0 ||
      results.expenses.length > 0 ||
      results.income.length > 0 ||
      results.salary.length > 0);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 p-4 pt-16 sm:pt-24" onClick={onClose}>
      <div
        className="w-full max-w-2xl rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-[var(--border-subtle)]">
          <Search className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('searchPlaceholder')}
            className="flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          <button onClick={onClose} className="p-1.5 rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface-alt)] cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="max-h-[60vh] overflow-y-auto p-3 space-y-4">
          {loading && <p className="text-xs text-[var(--text-muted)] px-2 py-4 text-center">{t('loading')}</p>}
          {!loading && query.trim() && !hasAny && (
            <p className="text-sm text-[var(--text-muted)] px-2 py-8 text-center">{t('noRecords')}</p>
          )}
          {results && results.customers.length > 0 && (
            <div>
              <p className="px-2 pb-1.5 text-xs font-semibold text-[var(--text-muted)] flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5" />
                {t('nav.customers')}
              </p>
              {results.customers.map((c) => (
                <button
                  key={c.id}
                  onClick={() => {
                    navigate('customers', { customerId: c.id });
                    onClose();
                  }}
                  className="w-full flex items-center justify-between px-3 py-2.5 rounded-lg hover:bg-[var(--bg-surface-alt)] text-left cursor-pointer"
                >
                  <span className="text-sm font-medium text-[var(--text-primary)]">{c.name}</span>
                  <span className="text-xs text-[var(--text-muted)] font-num">{c.phone || '—'}</span>
                </button>
              ))}
            </div>
          )}
          {results && results.transactions.length > 0 && (
            <div>
              <p className="px-2 pb-1.5 text-xs font-semibold text-[var(--text-muted)] flex items-center gap-1.5">
                <ArrowRightLeft className="w-3.5 h-3.5" />
                {t('nav.transactions')}
              </p>
              {results.transactions.map((tx) => (
                <button
                  key={tx.id}
                  onClick={() => {
                    navigate('calendar', { date: tx.txnDate });
                    onClose();
                  }}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg hover:bg-[var(--bg-surface-alt)] text-left cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[var(--text-primary)] truncate">{tx.description}</p>
                    <p className="text-xs text-[var(--text-muted)] font-num">
                      {tx.txnCode} · {formatDisplayDate(tx.txnDate, prefs.dateFormat, i18n.language)}
                    </p>
                  </div>
                  <span className={`text-sm font-semibold font-num shrink-0 ${tx.direction === 'in' ? 'text-[var(--color-in)]' : 'text-[var(--color-out)]'}`}>
                    {tx.direction === 'in' ? '+' : '-'}{formatMoney(tx.amount, prefs.currencySymbol)}
                  </span>
                </button>
              ))}
            </div>
          )}
          {results && results.expenses.length > 0 && (
            <div>
              <p className="px-2 pb-1.5 text-xs font-semibold text-[var(--text-muted)] flex items-center gap-1.5">
                <Receipt className="w-3.5 h-3.5" />
                {t('nav.expenses')}
              </p>
              {results.expenses.map((e) => (
                <button
                  key={e.id}
                  onClick={() => {
                    navigate('expenses');
                    onClose();
                  }}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg hover:bg-[var(--bg-surface-alt)] text-left cursor-pointer"
                >
                  <div>
                    <p className="text-sm font-medium text-[var(--text-primary)]">{e.title}</p>
                    <p className="text-xs text-[var(--text-muted)]">{e.categoryName} · {formatDisplayDate(e.expenseDate, prefs.dateFormat, i18n.language)}</p>
                  </div>
                  <span className="text-sm font-semibold font-num text-[var(--color-out)]">{formatMoney(e.amount, prefs.currencySymbol)}</span>
                </button>
              ))}
            </div>
          )}
          {results && results.income.length > 0 && (
            <div>
              <p className="px-2 pb-1.5 text-xs font-semibold text-[var(--text-muted)] flex items-center gap-1.5">
                <TrendingUp className="w-3.5 h-3.5" />
                {t('nav.income')}
              </p>
              {results.income.map((i) => (
                <button
                  key={i.id}
                  onClick={() => {
                    navigate('income');
                    onClose();
                  }}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg hover:bg-[var(--bg-surface-alt)] text-left cursor-pointer"
                >
                  <div>
                    <p className="text-sm font-medium text-[var(--text-primary)]">{i.source}</p>
                    <p className="text-xs text-[var(--text-muted)]">{formatDisplayDate(i.incomeDate, prefs.dateFormat, i18n.language)}</p>
                  </div>
                  <span className="text-sm font-semibold font-num text-[var(--color-in)]">{formatMoney(i.amount, prefs.currencySymbol)}</span>
                </button>
              ))}
            </div>
          )}
          {results && results.salary.length > 0 && (
            <div>
              <p className="px-2 pb-1.5 text-xs font-semibold text-[var(--text-muted)] flex items-center gap-1.5">
                <Briefcase className="w-3.5 h-3.5" />
                {t('nav.salary')}
              </p>
              {results.salary.map((s) => (
                <button
                  key={s.id}
                  onClick={() => {
                    navigate('salary');
                    onClose();
                  }}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg hover:bg-[var(--bg-surface-alt)] text-left cursor-pointer"
                >
                  <div>
                    <p className="text-sm font-medium text-[var(--text-primary)]">{s.employeeName}</p>
                    <p className="text-xs text-[var(--text-muted)] font-num">{s.salaryPeriod}</p>
                  </div>
                  <span className="text-sm font-semibold font-num text-[var(--text-primary)]">{formatMoney(s.netSalary, prefs.currencySymbol)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
