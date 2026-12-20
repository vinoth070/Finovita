import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Wallet,
  Receipt,
  TrendingUp,
  Briefcase,
  HandCoins,
  Landmark,
  Scale,
  Users,
  CalendarCheck,
  ArrowRightLeft,
  CalendarDays,
  BarChart3,
  FileText,
  Database,
  Settings,
  Search,
  Bell,
  Plus,
  LogOut,
  Menu,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  Globe,
  Sun,
  Moon,
  CreditCard,
  Target,
  History,
  Activity,
  CheckCircle2,
  AlertTriangle,
  WifiOff,
  Loader2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useApp, type NavPage } from '../contexts/AppContext.tsx';
import { useTheme } from '../theme/ThemeProvider.tsx';
import { logOut } from '../lib/firebase.ts';
import { FinoraLogo } from './FinoraLogo.tsx';
import { GlobalSearchModal } from './GlobalSearchModal.tsx';
import { NotificationsDrawer } from './NotificationsDrawer.tsx';
import { OfflineIndicator, PWAInstallButton } from './PWAInstallButton.tsx';

interface NavItem {
  key: NavPage;
  labelKey: string;
  icon: React.ComponentType<{ className?: string }>;
  group: 'main' | 'lending' | 'insights' | 'system';
}

const NAV_ITEMS: NavItem[] = [
  { key: 'dashboard', labelKey: 'nav.dashboard', icon: LayoutDashboard, group: 'main' },
  { key: 'finance', labelKey: 'nav.finance', icon: Wallet, group: 'main' },
  { key: 'accounts', labelKey: 'nav.accounts', icon: CreditCard, group: 'main' },
  { key: 'expenses', labelKey: 'nav.expenses', icon: Receipt, group: 'main' },
  { key: 'income', labelKey: 'nav.income', icon: TrendingUp, group: 'main' },
  { key: 'salary', labelKey: 'nav.salary', icon: Briefcase, group: 'main' },
  { key: 'goals', labelKey: 'nav.goals', icon: Target, group: 'main' },
  { key: 'lending', labelKey: 'nav.lending', icon: HandCoins, group: 'lending' },
  { key: 'borrowing', labelKey: 'nav.borrowing', icon: Landmark, group: 'lending' },
  { key: 'receivables', labelKey: 'nav.receivables', icon: Scale, group: 'lending' },
  { key: 'customers', labelKey: 'nav.customers', icon: Users, group: 'lending' },
  { key: 'collections', labelKey: 'nav.collections', icon: CalendarCheck, group: 'lending' },
  { key: 'transactions', labelKey: 'nav.transactions', icon: ArrowRightLeft, group: 'insights' },
  { key: 'calendar', labelKey: 'nav.calendar', icon: CalendarDays, group: 'insights' },
  { key: 'dateHistory', labelKey: 'nav.dateHistory', icon: History, group: 'insights' },
  { key: 'analytics', labelKey: 'nav.analytics', icon: BarChart3, group: 'insights' },
  { key: 'reports', labelKey: 'nav.reports', icon: FileText, group: 'insights' },
  { key: 'data', labelKey: 'nav.data', icon: Database, group: 'system' },
  { key: 'systemHealth', labelKey: 'nav.systemHealth', icon: Activity, group: 'system' },
  { key: 'settings', labelKey: 'nav.settings', icon: Settings, group: 'system' },
];

export const AppShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { t, i18n } = useTranslation('common');
  const { page, navigate, user, toast, unreadCount, updatePrefs, saveStatus, lastSavedAt, lastSaveError, registerBackHandler } = useApp();
  const { resolvedAppearance, setAppearance } = useTheme();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileDrawer, setMobileDrawer] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);

  // Close mobile drawer on hardware Back before navigating
  useEffect(() => {
    if (!mobileDrawer) return;
    return registerBackHandler(() => {
      setMobileDrawer(false);
      return true;
    });
  }, [mobileDrawer, registerBackHandler]);

  // Close quick actions popover on hardware Back
  useEffect(() => {
    if (!quickOpen) return;
    return registerBackHandler(() => {
      setQuickOpen(false);
      return true;
    });
  }, [quickOpen, registerBackHandler]);

  // Desktop Cmd/Ctrl+K shortcut for Global Search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const currentNav = NAV_ITEMS.find((n) => n.key === page);

  const toggleLang = async () => {
    const next = i18n.language === 'ta' ? 'en' : 'ta';
    await updatePrefs({ language: next });
  };

  const toggleAppearance = async () => {
    const next = resolvedAppearance === 'dark' ? 'light' : 'dark';
    setAppearance(next);
    await updatePrefs({ appearance: next });
  };

  const quickActions: Array<{ label: string; target: NavPage; openModal?: boolean }> = [
    { label: t('quickActions.addExpense'), target: 'expenses', openModal: true },
    { label: t('quickActions.addIncome'), target: 'income', openModal: true },
    { label: i18n.language === 'ta' ? 'புதிய நிதி இலக்கு' : 'New Financial Goal', target: 'goals', openModal: true },
    { label: t('quickActions.addCustomer'), target: 'customers', openModal: true },
    { label: t('quickActions.giveMoney'), target: 'lending', openModal: true },
    { label: t('quickActions.borrowMoney'), target: 'borrowing', openModal: true },
    { label: t('quickActions.receivePayment'), target: 'collections' },
    { label: t('quickActions.makePayment'), target: 'borrowing' },
    { label: t('quickActions.addSalary'), target: 'salary', openModal: true },
    { label: t('quickActions.viewDailyRecords'), target: 'dateHistory' },
  ];

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex">
      {/* Desktop Sidebar */}
      <aside
        className={`no-print hidden lg:flex flex-col shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] sticky top-0 h-screen transition-[width] duration-200 ${
          collapsed ? 'w-[74px]' : 'w-[258px]'
        }`}
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-[var(--border-subtle)]">
          <button onClick={() => navigate('dashboard')} className="cursor-pointer min-w-0">
            <FinoraLogo compact={collapsed} size={32} />
          </button>
          <button
            onClick={() => setCollapsed((c) => !c)}
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-alt)] cursor-pointer shrink-0"
            aria-label="Toggle sidebar"
          >
            {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-0.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = page === item.key;
            return (
              <button
                key={item.key}
                onClick={() => navigate(item.key)}
                title={collapsed ? t(item.labelKey) : undefined}
                className={`w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap min-h-[40px] ${
                  active
                    ? 'text-[var(--color-primary)] bg-[var(--color-primary-soft)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-alt)]'
                }`}
              >
                <Icon className="w-4.5 h-4.5 shrink-0" />
                {!collapsed && <span className="truncate">{t(item.labelKey)}</span>}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-[var(--border-subtle)]">
          <button
            onClick={() => void logOut()}
            className="w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--color-out)] hover:bg-[var(--bg-surface-alt)] transition-colors cursor-pointer"
          >
            <LogOut className="w-4.5 h-4.5 shrink-0" />
            {!collapsed && <span className="truncate">{t('signOut')}</span>}
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar (compact <=56px on mobile, clean single row on desktop) */}
        <header className="no-print sticky top-0 z-30 h-14 lg:h-16 bg-[var(--bg-surface)]/95 border-b border-[var(--border-subtle)] px-4 lg:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileDrawer(true)}
              className="lg:hidden min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-[var(--text-primary)] hover:bg-[var(--bg-surface-alt)] cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="lg:hidden">
              <FinoraLogo size={28} compact />
            </div>
            <span className="text-sm font-semibold text-[var(--text-primary)] truncate">
              {currentNav ? t(currentNav.labelKey) : 'FINOVITA'}
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Honest Authoritative Save Status Indicator */}
            {saveStatus !== 'idle' && (
              <button
                onClick={() => navigate('systemHealth')}
                title={lastSaveError || (lastSavedAt ? `Last verified save: ${new Date(lastSavedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST` : '')}
                className={`hidden sm:inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer min-h-[34px] ${
                  saveStatus === 'failed' || saveStatus === 'conflict'
                    ? 'border-red-500/40 bg-red-500/10 text-[var(--color-out)]'
                    : saveStatus === 'offline'
                      ? 'border-amber-500/40 bg-amber-500/10 text-[var(--color-warn)]'
                      : saveStatus === 'saving' || saveStatus === 'syncing'
                        ? 'border-[var(--color-primary)]/40 bg-[var(--color-primary-soft)] text-[var(--color-primary)]'
                        : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {(saveStatus === 'saving' || saveStatus === 'syncing') && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
                {saveStatus === 'saved' && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                {(saveStatus === 'failed' || saveStatus === 'conflict') && <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
                {saveStatus === 'offline' && <WifiOff className="w-3.5 h-3.5 shrink-0" />}
                <span>
                  {t(`saveStatus.${saveStatus}`)}
                  {saveStatus === 'saved' && lastSavedAt
                    ? ` · ${new Date(lastSavedAt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })}`
                    : ''}
                </span>
              </button>
            )}

            <button
              onClick={() => setSearchOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 sm:px-3 py-2 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer min-h-[38px]"
              aria-label={t('search')}
            >
              <Search className="w-4 h-4 shrink-0" />
              <span className="hidden md:inline whitespace-nowrap">{t('search')}...</span>
            </button>

            <button
              onClick={() => void toggleLang()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface-alt)] transition-colors cursor-pointer min-h-[38px] whitespace-nowrap"
              aria-label="Toggle language"
            >
              <Globe className="w-3.5 h-3.5 shrink-0" />
              <span>{i18n.language === 'ta' ? 'EN' : 'த'}</span>
            </button>

            <button
              onClick={() => void toggleAppearance()}
              className="inline-flex items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 text-[var(--text-primary)] hover:bg-[var(--bg-surface-alt)] transition-colors cursor-pointer min-h-[38px] min-w-[38px]"
              aria-label="Toggle appearance"
            >
              {resolvedAppearance === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              onClick={() => setNotifOpen(true)}
              className="relative inline-flex items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 text-[var(--text-primary)] hover:bg-[var(--bg-surface-alt)] transition-colors cursor-pointer min-h-[38px] min-w-[38px]"
              aria-label={t('notifications')}
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="ml-0.5 text-[10px] font-bold font-num text-[var(--color-out)]">{unreadCount}</span>
              )}
            </button>

            {user?.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.displayName || 'User'}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-full object-cover border border-[var(--border-subtle)] hidden sm:block shrink-0"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-[var(--color-primary-soft)] text-[var(--color-primary)] hidden sm:flex items-center justify-center text-xs font-bold shrink-0">
                {(user?.displayName || user?.email || 'U').slice(0, 1).toUpperCase()}
              </div>
            )}
          </div>
        </header>

        {/* Page Content */}
        <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 lg:px-7 py-5 lg:py-7 pb-24 lg:pb-10 min-w-0">
          {children}
        </main>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileDrawer && (
        <div className="fixed inset-0 z-50 lg:hidden flex bg-black/55" onClick={() => setMobileDrawer(false)}>
          <div
            className="w-[290px] max-w-[85vw] h-full bg-[var(--bg-sidebar)] border-r border-[var(--border-subtle)] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-16 px-4 flex items-center justify-between border-b border-[var(--border-subtle)]">
              <FinoraLogo size={30} />
              <button
                onClick={() => setMobileDrawer(false)}
                className="p-2 rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface-alt)]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-0.5">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = page === item.key;
                return (
                  <button
                    key={item.key}
                    onClick={() => {
                      navigate(item.key);
                      setMobileDrawer(false);
                    }}
                    className={`w-full flex items-center gap-3 rounded-lg px-3 py-3 text-sm font-medium min-h-[44px] ${
                      active
                        ? 'text-[var(--color-primary)] bg-[var(--color-primary-soft)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-alt)]'
                    }`}
                  >
                    <Icon className="w-5 h-5 shrink-0" />
                    <span className="truncate">{t(item.labelKey)}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-3 border-t border-[var(--border-subtle)] space-y-2">
              <PWAInstallButton fullWidth showInstalledBadge />
              <button
                onClick={() => void logOut()}
                className="w-full flex items-center gap-3 rounded-lg px-3 py-3 text-sm font-medium text-[var(--color-out)] min-h-[44px]"
              >
                <LogOut className="w-5 h-5 shrink-0" />
                <span>{t('signOut')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Tab Bar */}
      <nav className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-30 h-16 bg-[var(--bg-surface)]/95 border-t border-[var(--border-subtle)] grid grid-cols-5 items-center px-1">
        {(
          [
            { key: 'dashboard', label: t('nav.home'), icon: LayoutDashboard },
            { key: 'finance', label: t('nav.finance'), icon: Wallet },
            { key: 'lending', label: t('nav.lending'), icon: HandCoins },
            { key: 'analytics', label: t('nav.analytics'), icon: BarChart3 },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = page === tab.key;
          return (
            <button
              key={tab.key}
              onClick={() => navigate(tab.key)}
              className={`flex flex-col items-center justify-center gap-1 min-h-[48px] text-[10px] font-medium ${
                active ? 'text-[var(--color-primary)]' : 'text-[var(--text-muted)]'
              }`}
            >
              <Icon className="w-5 h-5 shrink-0" />
              <span className="truncate max-w-[68px]">{tab.label}</span>
            </button>
          );
        })}
        <button
          onClick={() => setMobileDrawer(true)}
          className="flex flex-col items-center justify-center gap-1 min-h-[48px] text-[10px] font-medium text-[var(--text-muted)]"
        >
          <Menu className="w-5 h-5 shrink-0" />
          <span>{t('nav.more')}</span>
        </button>
      </nav>

      {/* Floating Quick Actions FAB */}
      <div className="no-print fixed bottom-20 lg:bottom-6 right-4 lg:right-6 z-40">
        {quickOpen && (
          <div className="mb-3 w-56 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xl p-2 space-y-0.5">
            <p className="px-3 py-1.5 text-xs font-semibold text-[var(--text-muted)]">{t('quickActions.title')}</p>
            {quickActions.map((qa) => (
              <button
                key={qa.label}
                onClick={() => {
                  navigate(qa.target, qa.openModal ? { openNew: Date.now() } : {});
                  setQuickOpen(false);
                }}
                className="w-full text-left px-3 py-2 rounded-lg text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--color-primary-soft)] hover:text-[var(--color-primary)] transition-colors cursor-pointer"
              >
                {qa.label}
              </button>
            ))}
          </div>
        )}
        <button
          onClick={() => setQuickOpen((o) => !o)}
          className="w-12 h-12 rounded-full text-white shadow-lg flex items-center justify-center cursor-pointer transition-transform hover:scale-105 ml-auto"
          style={{ backgroundColor: 'var(--color-primary)' }}
          aria-label={t('quickActions.title')}
        >
          {quickOpen ? <X className="w-5 h-5" /> : <Plus className="w-5 h-5" />}
        </button>
      </div>

      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed top-16 right-4 z-50 rounded-lg border px-4 py-3 text-sm font-medium shadow-lg max-w-sm ${
            toast.tone === 'error'
              ? 'bg-red-600 text-white border-red-500'
              : toast.tone === 'info'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] border-[var(--border-strong)]'
                : 'bg-emerald-600 text-white border-emerald-500'
          }`}
        >
          {toast.text}
        </div>
      )}

      <GlobalSearchModal open={searchOpen} onClose={() => setSearchOpen(false)} />
      <NotificationsDrawer open={notifOpen} onClose={() => setNotifOpen(false)} />
      <OfflineIndicator />
    </div>
  );
};
