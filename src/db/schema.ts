import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  photoUrl: text('photo_url'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const userPreferences = pgTable('user_preferences', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  theme: text('theme').notNull().default('ocean'), // ocean | emerald | violet | sunset
  appearance: text('appearance').notNull().default('system'), // light | dark | system
  language: text('language').notNull().default('en'), // en | ta
  dateFormat: text('date_format').notNull().default('DD/MM/YYYY'), // DD/MM/YYYY | DD MMM YYYY | YYYY-MM-DD
  timezone: text('timezone').notNull().default('Asia/Kolkata'),
  currency: text('currency').notNull().default('INR'),
  currencySymbol: text('currency_symbol').notNull().default('₹'),
  dailyBudgetLimit: numeric('daily_budget_limit', { precision: 14, scale: 2 }),
  weeklyBudgetLimit: numeric('weekly_budget_limit', { precision: 14, scale: 2 }),
  monthlyBudgetLimit: numeric('monthly_budget_limit', { precision: 14, scale: 2 }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const categories = pgTable(
  'categories',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    nameTa: text('name_ta'),
    type: text('type').notNull().default('expense'), // expense | income | revenue
    color: text('color').notNull().default('#3B82F6'),
    isDefault: boolean('is_default').notNull().default(false),
    isArchived: boolean('is_archived').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('categories_user_idx').on(table.userId)]
);

export const budgets = pgTable(
  'budgets',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    categoryId: integer('category_id').references(() => categories.id, { onDelete: 'set null' }),
    period: text('period').notNull().default('monthly'), // daily | weekly | monthly | category
    label: text('label').notNull(),
    limitAmount: numeric('limit_amount', { precision: 14, scale: 2 }).notNull(),
    warningPercent: integer('warning_percent').notNull().default(80),
    recordVersion: integer('record_version').notNull().default(1),
    updatedBy: text('updated_by'),
    isArchived: boolean('is_archived').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('budgets_user_idx').on(table.userId)]
);

export const customers = pgTable(
  'customers',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    phone: text('phone'),
    address: text('address'),
    email: text('email'),
    notes: text('notes'),
    recordVersion: integer('record_version').notNull().default(1),
    updatedBy: text('updated_by'),
    isArchived: boolean('is_archived').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('customers_user_idx').on(table.userId)]
);

export const interestConfigurations = pgTable('interest_configurations', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  hasInterest: boolean('has_interest').notNull().default(true),
  method: text('method').notNull().default('simple'), // none | fixed_total_return | fixed | percentage | simple | compound | flat | reducing_balance
  rate: numeric('rate', { precision: 8, scale: 4 }).notNull().default('0'),
  ratePeriod: text('rate_period').notNull().default('monthly'), // daily | weekly | monthly | annual | total
  compoundingFrequency: text('compounding_frequency').default('monthly'), // daily | weekly | monthly | quarterly | annual
  calculationBasis: text('calculation_basis').notNull().default('30_360'), // 30_360 | actual_365 | exact_periods
  fixedInterestAmount: numeric('fixed_interest_amount', { precision: 14, scale: 2 }),
  targetTotalRepayment: numeric('target_total_repayment', { precision: 14, scale: 2 }),
  durationPeriods: integer('duration_periods').notNull().default(12),
  durationUnit: text('duration_unit').notNull().default('months'), // days | weeks | months | years
  penaltyConfigNote: text('penalty_config_note'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const lendingAccounts = pgTable(
  'lending_accounts',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    customerId: integer('customer_id')
      .references(() => customers.id, { onDelete: 'restrict' })
      .notNull(),
    interestConfigId: integer('interest_config_id')
      .references(() => interestConfigurations.id, { onDelete: 'restrict' })
      .notNull(),
    accountCode: text('account_code').notNull(),
    principalAmount: numeric('principal_amount', { precision: 14, scale: 2 }).notNull(),
    totalInterestTarget: numeric('total_interest_target', { precision: 14, scale: 2 }).notNull().default('0'),
    totalRepaymentTarget: numeric('total_repayment_target', { precision: 14, scale: 2 }).notNull(),
    principalRepaid: numeric('principal_repaid', { precision: 14, scale: 2 }).notNull().default('0'),
    interestCollected: numeric('interest_collected', { precision: 14, scale: 2 }).notNull().default('0'),
    totalReceived: numeric('total_received', { precision: 14, scale: 2 }).notNull().default('0'),
    outstandingPrincipal: numeric('outstanding_principal', { precision: 14, scale: 2 }).notNull(),
    outstandingInterest: numeric('outstanding_interest', { precision: 14, scale: 2 }).notNull().default('0'),
    lendingDate: text('lending_date').notNull(), // YYYY-MM-DD
    repaymentMethod: text('repayment_method').notNull().default('installment'), // installment | lump_sum | interest_only
    collectionFrequency: text('collection_frequency').notNull().default('monthly'), // daily | weekly | monthly | custom
    customIntervalDays: integer('custom_interval_days'),
    repaymentStartDate: text('repayment_start_date').notNull(),
    expectedCompletionDate: text('expected_completion_date'),
    installmentAmount: numeric('installment_amount', { precision: 14, scale: 2 }).notNull(),
    installmentCount: integer('installment_count').notNull().default(12),
    durationPeriods: integer('duration_periods').notNull().default(12),
    durationUnit: text('duration_unit').notNull().default('months'), // days | weeks | months | years
    hasInterest: boolean('has_interest').notNull().default(true),
    isActive: boolean('is_active').notNull().default(true),
    advanceCredit: numeric('advance_credit', { precision: 14, scale: 2 }).notNull().default('0'),
    requestedAmount: numeric('requested_amount', { precision: 14, scale: 2 }),
    status: text('status').notNull().default('active'), // active | inactive | partially_repaid | completed | overdue | cancelled | archived | defaulted
    notes: text('notes'),
    recordVersion: integer('record_version').notNull().default(1),
    updatedBy: text('updated_by'),
    isArchived: boolean('is_archived').notNull().default(false),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    archivedReason: text('archived_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('lending_user_idx').on(table.userId),
    index('lending_customer_idx').on(table.customerId),
  ]
);

export const borrowingAccounts = pgTable(
  'borrowing_accounts',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    interestConfigId: integer('interest_config_id')
      .references(() => interestConfigurations.id, { onDelete: 'restrict' })
      .notNull(),
    accountCode: text('account_code').notNull(),
    lenderName: text('lender_name').notNull(),
    lenderPhone: text('lender_phone'),
    borrowedAmount: numeric('borrowed_amount', { precision: 14, scale: 2 }).notNull(),
    totalInterestPayable: numeric('total_interest_payable', { precision: 14, scale: 2 }).notNull().default('0'),
    totalPayableTarget: numeric('total_payable_target', { precision: 14, scale: 2 }).notNull(),
    principalRepaid: numeric('principal_repaid', { precision: 14, scale: 2 }).notNull().default('0'),
    interestPaid: numeric('interest_paid', { precision: 14, scale: 2 }).notNull().default('0'),
    totalRepaid: numeric('total_repaid', { precision: 14, scale: 2 }).notNull().default('0'),
    outstandingPrincipal: numeric('outstanding_principal', { precision: 14, scale: 2 }).notNull(),
    outstandingInterest: numeric('outstanding_interest', { precision: 14, scale: 2 }).notNull().default('0'),
    borrowingDate: text('borrowing_date').notNull(), // YYYY-MM-DD
    paymentFrequency: text('payment_frequency').notNull().default('monthly'), // daily | weekly | monthly | custom
    nextDueDate: text('next_due_date'),
    expectedCompletionDate: text('expected_completion_date'),
    installmentAmount: numeric('installment_amount', { precision: 14, scale: 2 }).notNull().default('0'),
    status: text('status').notNull().default('active'), // active | completed | overdue
    notes: text('notes'),
    recordVersion: integer('record_version').notNull().default(1),
    updatedBy: text('updated_by'),
    isArchived: boolean('is_archived').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('borrowing_user_idx').on(table.userId)]
);

export const paymentSchedules = pgTable(
  'payment_schedules',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    lendingAccountId: integer('lending_account_id').references(() => lendingAccounts.id, { onDelete: 'cascade' }),
    borrowingAccountId: integer('borrowing_account_id').references(() => borrowingAccounts.id, { onDelete: 'cascade' }),
    customerId: integer('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    installmentNumber: integer('installment_number').notNull(),
    scheduledDate: text('scheduled_date').notNull(), // YYYY-MM-DD
    scheduledPrincipal: numeric('scheduled_principal', { precision: 14, scale: 2 }).notNull().default('0'),
    scheduledInterest: numeric('scheduled_interest', { precision: 14, scale: 2 }).notNull().default('0'),
    scheduledAmount: numeric('scheduled_amount', { precision: 14, scale: 2 }).notNull(),
    actualPaidAmount: numeric('actual_paid_amount', { precision: 14, scale: 2 }).notNull().default('0'),
    actualPaymentDate: text('actual_payment_date'),
    status: text('status').notNull().default('pending'), // paid | partial | pending | overdue | skipped | rescheduled | waived
    carryoverAmount: numeric('carryover_amount', { precision: 14, scale: 2 }).notNull().default('0'),
    notes: text('notes'),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('schedules_user_date_idx').on(table.userId, table.scheduledDate),
    index('schedules_lending_idx').on(table.lendingAccountId),
  ]
);

export const payments = pgTable(
  'payments',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    direction: text('direction').notNull().default('received'), // received (lending) | paid (borrowing)
    lendingAccountId: integer('lending_account_id').references(() => lendingAccounts.id, { onDelete: 'restrict' }),
    borrowingAccountId: integer('borrowing_account_id').references(() => borrowingAccounts.id, { onDelete: 'restrict' }),
    customerId: integer('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    principalAllocation: numeric('principal_allocation', { precision: 14, scale: 2 }).notNull().default('0'),
    interestAllocation: numeric('interest_allocation', { precision: 14, scale: 2 }).notNull().default('0'),
    advanceAllocation: numeric('advance_allocation', { precision: 14, scale: 2 }).notNull().default('0'),
    scheduleId: integer('schedule_id'),
    paymentDate: text('payment_date').notNull(), // YYYY-MM-DD
    paymentMethod: text('payment_method').notNull().default('cash'), // cash | upi | bank_transfer | card | cheque | other
    reference: text('reference'),
    notes: text('notes'),
    isReversed: boolean('is_reversed').notNull().default(false),
    reversalOfPaymentId: integer('reversal_of_payment_id'),
    idempotencyKey: text('idempotency_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('payments_user_date_idx').on(table.userId, table.paymentDate),
    index('payments_lending_idx').on(table.lendingAccountId),
    uniqueIndex('payments_idempotency_user_idx').on(table.userId, table.idempotencyKey),
  ]
);

export const paymentAllocations = pgTable('payment_allocations', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  paymentId: integer('payment_id')
    .references(() => payments.id, { onDelete: 'cascade' })
    .notNull(),
  scheduleId: integer('schedule_id').references(() => paymentSchedules.id, { onDelete: 'set null' }),
  principalAmount: numeric('principal_amount', { precision: 14, scale: 2 }).notNull().default('0'),
  interestAmount: numeric('interest_amount', { precision: 14, scale: 2 }).notNull().default('0'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const expenses = pgTable(
  'expenses',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    categoryId: integer('category_id').references(() => categories.id, { onDelete: 'set null' }),
    accountId: integer('account_id'),
    title: text('title').notNull(),
    categoryName: text('category_name').notNull().default('Other'),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    expenseDate: text('expense_date').notNull(), // YYYY-MM-DD
    expenseTime: text('expense_time'), // HH:mm
    paymentMethod: text('payment_method').notNull().default('upi'),
    description: text('description'),
    notes: text('notes'),
    receiptName: text('receipt_name'),
    receiptDataUrl: text('receipt_data_url'),
    recordVersion: integer('record_version').notNull().default(1),
    updatedBy: text('updated_by'),
    isArchived: boolean('is_archived').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('expenses_user_date_idx').on(table.userId, table.expenseDate)]
);

export const incomeRecords = pgTable(
  'income_records',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    recordKind: text('record_kind').notNull().default('income'), // income | revenue
    accountId: integer('account_id'),
    source: text('source').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    incomeDate: text('income_date').notNull(), // YYYY-MM-DD
    paymentMethod: text('payment_method').notNull().default('bank_transfer'),
    status: text('status').notNull().default('received'), // received | expected
    description: text('description'),
    notes: text('notes'),
    recordVersion: integer('record_version').notNull().default(1),
    updatedBy: text('updated_by'),
    isArchived: boolean('is_archived').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('income_user_date_idx').on(table.userId, table.incomeDate)]
);

export const salaryRecords = pgTable(
  'salary_records',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    employeeName: text('employee_name').notNull(),
    accountId: integer('account_id'),
    salaryAmount: numeric('salary_amount', { precision: 14, scale: 2 }).notNull(),
    bonus: numeric('bonus', { precision: 14, scale: 2 }).notNull().default('0'),
    deduction: numeric('deduction', { precision: 14, scale: 2 }).notNull().default('0'),
    netSalary: numeric('net_salary', { precision: 14, scale: 2 }).notNull(),
    salaryPeriod: text('salary_period').notNull(), // e.g., 2026-12
    paymentDate: text('payment_date').notNull(), // YYYY-MM-DD
    paymentMethod: text('payment_method').notNull().default('bank_transfer'),
    status: text('status').notNull().default('paid'), // paid | pending
    notes: text('notes'),
    recordVersion: integer('record_version').notNull().default(1),
    updatedBy: text('updated_by'),
    isArchived: boolean('is_archived').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('salary_user_date_idx').on(table.userId, table.paymentDate)]
);

export const transactions = pgTable(
  'transactions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    txnCode: text('txn_code').notNull(),
    txnDate: text('txn_date').notNull(), // YYYY-MM-DD
    txnTime: text('txn_time').notNull().default('00:00'),
    txnType: text('txn_type').notNull(), // income | expense | revenue | salary | lending_disbursement | loan_repayment | borrowing_received | borrowing_repayment | interest_received | interest_paid | transfer | adjustment | reversal
    direction: text('direction').notNull(), // in | out
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    category: text('category').notNull(),
    counterparty: text('counterparty'),
    description: text('description').notNull(),
    paymentMethod: text('payment_method').notNull().default('cash'),
    reference: text('reference'),
    sourceTable: text('source_table'),
    sourceId: integer('source_id'),
    status: text('status').notNull().default('completed'), // completed | pending | reversed
    isReversal: boolean('is_reversal').notNull().default(false),
    reversalOfTxnId: integer('reversal_of_txn_id'),
    recordVersion: integer('record_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('transactions_user_date_idx').on(table.userId, table.txnDate),
    index('transactions_user_type_idx').on(table.userId, table.txnType),
  ]
);

export const transactionEntries = pgTable('transaction_entries', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  transactionId: integer('transaction_id')
    .references(() => transactions.id, { onDelete: 'cascade' })
    .notNull(),
  account: text('account').notNull(), // cash | receivable | payable | expense | income | revenue | salary | interest_income | interest_expense
  entryType: text('entry_type').notNull(), // debit | credit
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    dedupKey: text('dedup_key'),
    type: text('type').notNull(), // upcoming_collection | upcoming_payment | missed_payment | overdue_payment | new_transaction | budget_warning | backup_status | system
    title: text('title').notNull(),
    message: text('message').notNull(),
    titleTa: text('title_ta'),
    messageTa: text('message_ta'),
    isRead: boolean('is_read').notNull().default(false),
    relatedDate: text('related_date'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('notifications_user_idx').on(table.userId),
    uniqueIndex('notifications_dedup_idx').on(table.userId, table.dedupKey),
  ]
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: integer('entity_id'),
    summary: text('summary').notNull(),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('audit_user_idx').on(table.userId)]
);

export const backupMetadata = pgTable(
  'backup_metadata',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    backupCode: text('backup_code').notNull(),
    status: text('status').notNull().default('verified'), // verified | restored | failed
    recordCount: integer('record_count').notNull().default(0),
    sizeBytes: integer('size_bytes').notNull().default(0),
    checksum: text('checksum').notNull(),
    snapshot: jsonb('snapshot').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('backup_user_idx').on(table.userId)]
);

export const idempotencyRecords = pgTable(
  'idempotency_records',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    key: text('key').notNull(),
    endpoint: text('endpoint').notNull(),
    responseStatus: integer('response_status').notNull(),
    responseBody: jsonb('response_body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('idempotency_user_key_idx').on(table.userId, table.key)]
);

// --- FINOVITA Phase 2/3 Extensions (Non-Destructive Additive Tables) ---

export const financialAccounts = pgTable(
  'financial_accounts',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    accountType: text('account_type').notNull().default('bank'), // cash | bank | upi | savings | wallet | credit | other
    institution: text('institution'),
    accountMask: text('account_mask'), // last 4 digits only, never full account numbers
    openingBalance: numeric('opening_balance', { precision: 14, scale: 2 }).notNull().default('0'),
    currentBalance: numeric('current_balance', { precision: 14, scale: 2 }).notNull().default('0'),
    currency: text('currency').notNull().default('INR'),
    notes: text('notes'),
    recordVersion: integer('record_version').notNull().default(1),
    updatedBy: text('updated_by'),
    isArchived: boolean('is_archived').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('fin_accounts_user_idx').on(table.userId)]
);

export const accountTransfers = pgTable(
  'account_transfers',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    fromAccountId: integer('from_account_id')
      .references(() => financialAccounts.id, { onDelete: 'restrict' })
      .notNull(),
    toAccountId: integer('to_account_id')
      .references(() => financialAccounts.id, { onDelete: 'restrict' })
      .notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    transferDate: text('transfer_date').notNull(), // YYYY-MM-DD
    reference: text('reference'),
    notes: text('notes'),
    ledgerTxnId: integer('ledger_txn_id').references(() => transactions.id, { onDelete: 'set null' }),
    isReversed: boolean('is_reversed').notNull().default(false),
    idempotencyKey: text('idempotency_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('transfers_user_date_idx').on(table.userId, table.transferDate),
    uniqueIndex('transfers_idempotency_user_idx').on(table.userId, table.idempotencyKey),
  ]
);

export const financialGoals = pgTable(
  'financial_goals',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    title: text('title').notNull(),
    category: text('category').notNull().default('savings'), // savings | emergency | investment | debt_payoff | purchase | education | other
    targetAmount: numeric('target_amount', { precision: 14, scale: 2 }).notNull(),
    currentAmount: numeric('current_amount', { precision: 14, scale: 2 }).notNull().default('0'),
    targetDate: text('target_date'), // YYYY-MM-DD
    status: text('status').notNull().default('active'), // active | completed | paused
    notes: text('notes'),
    recordVersion: integer('record_version').notNull().default(1),
    updatedBy: text('updated_by'),
    isArchived: boolean('is_archived').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('goals_user_idx').on(table.userId)]
);

export const goalContributions = pgTable(
  'goal_contributions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    goalId: integer('goal_id')
      .references(() => financialGoals.id, { onDelete: 'cascade' })
      .notNull(),
    accountId: integer('account_id').references(() => financialAccounts.id, { onDelete: 'set null' }),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    contributionDate: text('contribution_date').notNull(), // YYYY-MM-DD
    notes: text('notes'),
    idempotencyKey: text('idempotency_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('goal_contrib_goal_idx').on(table.goalId),
    uniqueIndex('goal_contrib_idem_idx').on(table.userId, table.idempotencyKey),
  ]
);

export const recordVersions = pgTable(
  'record_versions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    entityType: text('entity_type').notNull(), // expense | income | revenue | salary | lending | borrowing | customer | account | transfer | goal | transaction
    entityId: integer('entity_id').notNull(),
    versionNumber: integer('version_number').notNull().default(1),
    actionType: text('action_type').notNull(), // CREATE | UPDATE | ARCHIVE | RESTORE | REVERSE | PAYMENT_RECEIVED | PAYMENT_MADE | TRANSFER
    previousValues: jsonb('previous_values'),
    newValues: jsonb('new_values'),
    changedFields: jsonb('changed_fields'), // string[]
    transactionDate: text('transaction_date'), // YYYY-MM-DD original business date
    requestId: text('request_id'),
    reason: text('reason'),
    actorEmail: text('actor_email'),
    relatedTxnId: integer('related_txn_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('record_versions_entity_idx').on(table.userId, table.entityType, table.entityId),
    index('record_versions_created_idx').on(table.userId, table.createdAt),
    index('record_versions_txndate_idx').on(table.userId, table.transactionDate),
  ]
);

export const dailyBalanceSnapshots = pgTable(
  'daily_balance_snapshots',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    snapshotDate: text('snapshot_date').notNull(), // YYYY-MM-DD
    openingBalance: numeric('opening_balance', { precision: 14, scale: 2 }).notNull().default('0'),
    totalIn: numeric('total_in', { precision: 14, scale: 2 }).notNull().default('0'),
    totalOut: numeric('total_out', { precision: 14, scale: 2 }).notNull().default('0'),
    netMovement: numeric('net_movement', { precision: 14, scale: 2 }).notNull().default('0'),
    closingBalance: numeric('closing_balance', { precision: 14, scale: 2 }).notNull().default('0'),
    txnCount: integer('txn_count').notNull().default(0),
    verifiedAt: timestamp('verified_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('daily_snapshot_user_date_idx').on(table.userId, table.snapshotDate)]
);

