import React from 'react';
import { ThemeProvider } from './theme/ThemeProvider.tsx';
import { AppProvider, useApp } from './contexts/AppContext.tsx';
import { AuthGate } from './components/AuthGate.tsx';
import { AppShell } from './components/AppShell.tsx';
import { FinoraLogo } from './components/FinoraLogo.tsx';
import { StartupScreen } from './components/StartupScreen.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { ExpensesPage, IncomePage, MyFinancePage, SalaryPage } from './pages/FinancePages.tsx';
import { BorrowingPage, CustomersPage, LendingPage } from './pages/LendingPages.tsx';
import { CollectionsPage, ReceivablesPayablesPage } from './pages/CollectionsPages.tsx';
import { FinancialCalendarPage, TransactionsPage } from './pages/CalendarLedgerPages.tsx';
import { AnalyticsPage } from './pages/AnalyticsPage.tsx';
import { DataBackupPage, ReportsPage } from './pages/ReportsDataPages.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { AccountsPage, GoalsPage } from './pages/AccountsGoalsPages.tsx';
import { DateHistoryPage } from './pages/DateHistoryPage.tsx';
import { SystemHealthPage } from './pages/SystemHealthPage.tsx';

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { hasError: boolean }> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(err: unknown) {
    console.error('UI ErrorBoundary caught:', err);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex flex-col items-center justify-center p-6 bg-[var(--bg-canvas)] text-[var(--text-primary)] text-center gap-4">
          <FinoraLogo size={40} />
          <p className="text-sm text-[var(--text-secondary)]">Something went wrong rendering this screen.</p>
          <button
            onClick={() => {
              this.setState({ hasError: false });
              window.location.reload();
            }}
            className="rounded-lg px-4 py-2 text-sm font-semibold text-white bg-[var(--color-primary)] cursor-pointer"
          >
            Reload FINOVITA
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const FinoraWorkspace: React.FC = () => {
  const { user, authLoading, page } = useApp();
  const [startupDone, setStartupDone] = React.useState(false);

  const handleStartupComplete = React.useCallback(() => {
    setStartupDone(true);
  }, []);

  if (!startupDone) {
    return <StartupScreen authLoading={authLoading} onComplete={handleStartupComplete} />;
  }

  if (authLoading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[var(--bg-canvas)] gap-4">
        <FinoraLogo size={42} />
        <p className="text-xs text-[var(--text-muted)]">Verifying session…</p>
      </div>
    );
  }

  if (!user) {
    return <AuthGate />;
  }

  const renderPage = () => {
    switch (page) {
      case 'dashboard':
        return <DashboardPage />;
      case 'finance':
        return <MyFinancePage />;
      case 'accounts':
        return <AccountsPage />;
      case 'expenses':
        return <ExpensesPage />;
      case 'income':
        return <IncomePage />;
      case 'salary':
        return <SalaryPage />;
      case 'goals':
        return <GoalsPage />;
      case 'lending':
        return <LendingPage />;
      case 'borrowing':
        return <BorrowingPage />;
      case 'receivables':
        return <ReceivablesPayablesPage />;
      case 'customers':
        return <CustomersPage />;
      case 'collections':
        return <CollectionsPage />;
      case 'transactions':
        return <TransactionsPage />;
      case 'calendar':
        return <FinancialCalendarPage />;
      case 'dateHistory':
        return <DateHistoryPage />;
      case 'analytics':
        return <AnalyticsPage />;
      case 'reports':
        return <ReportsPage />;
      case 'data':
        return <DataBackupPage />;
      case 'systemHealth':
        return <SystemHealthPage />;
      case 'settings':
        return <SettingsPage />;
      default:
        return <DashboardPage />;
    }
  };

  return <AppShell>{renderPage()}</AppShell>;
};

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <AppProvider>
          <FinoraWorkspace />
        </AppProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
