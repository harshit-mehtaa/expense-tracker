import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Check, CheckCircle, ChevronDown, FileText, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { UndoImportButton } from '@/components/imports/UndoImportButton';
import { ImportDateRangeNote } from '@/components/imports/ImportDateRangeNote';
import { BalanceFromStatement } from '@/components/accounts/BalanceFromStatement';
import { CategoryRulesManager, useCategoryRules } from '@/components/categories/CategoryRulesManager';
import type { UndoImportResult } from '@/api/imports';
import api from '@/lib/api';
import { cn } from '@/lib/utils';
import { MAX_STATEMENT_BYTES, fileTooLargeMessage } from '@/lib/uploadLimits';
import { getISTDateKey } from '@/lib/financialYear';
import { invalidateTransactionMutationCaches } from '@/lib/queryInvalidation';
import { useCategories, useAccounts } from '@/hooks/useTransactionFormOptions';

/**
 * The Import tab of Transactions: upload a statement, see what it will do, import it.
 *
 * The backend imports in one call (no dry run), so "Review" is checking the file and
 * the account it lands in, and "What we found" fills in from the import's own result.
 * "Close" (the page header's Cancel, or Done) means back to the list.
 */
// ─── Import auto-detect helpers ───────────────────────────────────────────────

const AUTO_DETECT = '__auto__';

interface AutoDetectResult { account: any | null; ambiguous: boolean }

const BANK_FILENAME_KEYWORDS: Record<string, string> = {
  hdfc: 'HDFC', sbi: 'SBI', icici: 'ICICI', axis: 'AXIS', kotak: 'KOTAK',
};

// Account bankName search patterns per bank key.
// Handles full official names (e.g. "State Bank of India" doesn't contain "sbi").
const BANK_ACCOUNT_PATTERNS: Record<string, string[]> = {
  HDFC: ['hdfc'],
  SBI: ['sbi', 'state bank'],
  ICICI: ['icici'],
  AXIS: ['axis'],
  KOTAK: ['kotak'],
};

function detectBankFromFilename(filename: string): string | null {
  const lower = filename.toLowerCase();
  for (const [kw, bank] of Object.entries(BANK_FILENAME_KEYWORDS)) {
    if (lower.includes(kw)) return bank;
  }
  return null;
}

function resolveAccountForBank(bankKey: string | null, accounts: any[]): AutoDetectResult {
  if (!bankKey || accounts.length === 0) return { account: null, ambiguous: false };
  const patterns = BANK_ACCOUNT_PATTERNS[bankKey.toUpperCase()] ?? [bankKey.toLowerCase()];
  const matches = accounts.filter((a: any) => {
    const name = a.bankName?.toLowerCase() ?? '';
    return patterns.some((p) => name.includes(p));
  });
  if (matches.length === 0) return { account: null, ambiguous: false };
  if (matches.length === 1) return { account: matches[0], ambiguous: false };
  return { account: null, ambiguous: true };
}

// Reverse-maps an account's bankName to the canonical bank hint key used by the backend parser.
// Uses the same BANK_ACCOUNT_PATTERNS as resolveAccountForBank so matching is symmetric.
// Returns null for unrecognized bank names (backend will auto-detect from file content).
function deriveBankHintFromBankName(bankName: string | null | undefined): string | null {
  if (!bankName) return null;
  const lower = bankName.toLowerCase();
  for (const [key, patterns] of Object.entries(BANK_ACCOUNT_PATTERNS)) {
    if (patterns.some((p) => lower.includes(p))) return key;
  }
  return null;
}

// The Import tab's body. It used to be a modal over the list; the reskin makes Import a
// tab of Transactions, so it renders in the page and "close" means back to the list.
export const STATEMENT_IMPORT_KEY = ['statement-import'] as const;

export function ImportPanel({ onClose, targetUserId }: { onClose: () => void; targetUserId?: string }) {
  const qc = useQueryClient();
  const { data: accounts = [] } = useAccounts(targetUserId);
  const { data: categories = [] } = useCategories();
  const { data: rules = [] } = useCategoryRules(targetUserId);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [bankAccountId, setBankAccountId] = useState(AUTO_DETECT);
  const [autoDetectResult, setAutoDetectResult] = useState<AutoDetectResult>({ account: null, ambiguous: false });
  const [manualBankHint, setManualBankHint] = useState('');
  const [pdfPassword, setPdfPassword] = useState('');
  const [result, setResult] = useState<any>(null);
  const [undone, setUndone] = useState<UndoImportResult | null>(null);
  const [showRules, setShowRules] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const isPDF = file?.name.toLowerCase().endsWith('.pdf') ?? false;

  // Derived: resolves AUTO_DETECT sentinel to a real account ID (or '') before any API call.
  // Computed at render time so the closure in mutationFn always captures the correct value.
  const resolvedAccountId = bankAccountId === AUTO_DETECT
    ? (autoDetectResult.ambiguous ? '' : autoDetectResult.account?.id ?? '')
    : bankAccountId;
  const linkedAccount = resolvedAccountId ? accounts.find((a: any) => a.id === resolvedAccountId) : undefined;

  // Pure filename-based bank detection — stabilised with useMemo so it's safe in effect deps.
  const filenameBankHint = useMemo(
    () => (file ? detectBankFromFilename(file.name) : null),
    [file],
  );

  // Bank hint sent to backend parser. Priority:
  //   1. Specific account selected → derive from account's bankName
  //   2. Filename detection hit → use filenameBankHint
  //   3. "Don't link" + no filename match → manualBankHint (user-selected fallback)
  //   4. AUTO_DETECT → null (backend auto-detects from file content)
  let resolvedBankHint: string | null = null;
  if (bankAccountId !== AUTO_DETECT && bankAccountId !== '') {
    const acc = accounts.find((a: any) => a.id === bankAccountId);
    resolvedBankHint = deriveBankHintFromBankName(acc?.bankName);
  } else if (filenameBankHint) {
    resolvedBankHint = filenameBankHint;
  } else if (bankAccountId === '') {
    resolvedBankHint = manualBankHint || null;
  }

  // Re-run auto-detection when account mode, accounts list, or filename bank hint changes.
  // file changes are handled eagerly by handleFileSelected — file itself is intentionally omitted.
  useEffect(() => {
    if (bankAccountId === AUTO_DETECT && file) {
      setAutoDetectResult(resolveAccountForBank(filenameBankHint, accounts));
    }
  }, [bankAccountId, accounts, filenameBankHint]); // eslint-disable-line react-hooks/exhaustive-deps -- file intentionally omitted (handled eagerly in handleFileSelected)

  // Shared handler for file selection (click + drag-drop).
  function handleFileSelected(f: File | null | undefined) {
    const tooLarge = f ? fileTooLargeMessage(f, MAX_STATEMENT_BYTES) : null;
    setFileError(tooLarge);
    // Clear the input so it doesn't show a file that won't upload, and so re-picking
    // the same file (e.g. after compressing it) fires onChange again.
    if (tooLarge && fileRef.current) fileRef.current.value = '';
    const selected = tooLarge ? null : f ?? null;
    setFile(selected);
    setPdfPassword('');
    // A failed import's error belonged to the file it was about, not to this one.
    importMutation.reset();
    if (selected && bankAccountId === AUTO_DETECT) {
      const hint = detectBankFromFilename(selected.name);
      setAutoDetectResult(resolveAccountForBank(hint, accounts));
    }
  }

  const importMutation = useMutation({
    // The page header reads this key to keep Cancel from closing the panel mid-import,
    // which would hide the result (and its Undo) of an import the server still finishes.
    mutationKey: STATEMENT_IMPORT_KEY,
    mutationFn: async () => {
      if (!file) throw new Error('No file selected');
      const formData = new FormData();
      formData.append('file', file);
      // resolvedAccountId is derived at render time — never sends the '__auto__' sentinel to the API
      if (resolvedAccountId) formData.append('bankAccountId', resolvedAccountId);
      if (resolvedBankHint) formData.append('bank', resolvedBankHint);
      if (isPDF && pdfPassword) formData.append('pdfPassword', pdfPassword);
      return api.post<{ data: any }>('/transactions/import', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        params: targetUserId ? { targetUserId } : {},
      });
    },
    onSuccess: (res) => {
      setResult(res.data.data);
      invalidateTransactionMutationCaches(qc);
    },
  });

  const step: 1 | 2 | 3 = result ? 3 : file ? 2 : 1;
  const formatName = resolvedBankHint ? (BANK_LABELS[resolvedBankHint] ?? resolvedBankHint) : null;
  const sorted = result ? (result.categorized ?? 0) + (result.rememberedCategories ?? 0) : 0;
  const needCategory = result ? Math.max(0, result.imported - sorted) : 0;
  const sortedShare = result && result.imported > 0 ? (sorted / result.imported) * 100 : 0;
  const needShare = result && result.imported > 0 ? (needCategory / result.imported) * 100 : 0;

  const fileInput = (
    <input
      ref={fileRef}
      type="file"
      accept=".csv,.pdf"
      className="hidden"
      onChange={(e) => handleFileSelected(e.target.files?.[0])}
    />
  );

  return (
    <section aria-label="Import a bank statement" className="space-y-5 pb-24">
      <ImportSteps step={step} />

      <div className="grid gap-5 lg:grid-cols-2">
        {/* ── Your file ───────────────────────────────────────────────────── */}
        <div data-card="" className="space-y-5 rounded-2xl border border-border bg-card p-5 sm:p-7">
          <h3 className="eyebrow">Your file</h3>
          {fileInput}

          {!file ? (
            <div
              className={cn(
                'cursor-pointer rounded-xl border-2 border-dashed p-6 text-center transition-colors hover:bg-muted/50',
                isDragging && 'border-primary bg-primary/5',
              )}
              onClick={() => fileRef.current?.click()}
              onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
              onDragEnter={(e) => { e.preventDefault(); setIsDragging(true); }}
              onDragLeave={(e) => {
                // Only clear the drag state when leaving the drop zone itself, not a child element
                if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                  setIsDragging(false);
                }
              }}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                handleFileSelected(e.dataTransfer.files[0]);
              }}
            >
              <Upload className="mx-auto mb-2 h-8 w-8 text-muted-foreground" aria-hidden="true" />
              <p className="text-sm font-medium">Drop CSV or PDF here, or click to browse</p>
              <p className="mt-1 text-xs text-muted-foreground">PDF must be a digital statement — scanned images are not supported</p>
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/[0.08] text-primary-text">
                <FileText className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{file.name}</p>
                <p className="text-xs text-muted-foreground">
                  {isPDF ? 'PDF' : 'CSV'} · {fileSizeLabel(file.size)}{result ? ' · imported' : ' · ready to import'}
                </p>
              </div>
              {!result && (
                <Button variant="outline" size="sm" className="h-10 px-4" onClick={() => fileRef.current?.click()}>
                  Replace
                </Button>
              )}
            </div>
          )}
          {fileError && <p role="alert" className="text-sm text-destructive">{fileError}</p>}

          {/* What the file will be read as, and which account it lands in. */}
          {file && !result && bankAccountId === AUTO_DETECT && (
            <div className={cn(
              'rounded-xl p-4 text-sm',
              autoDetectResult.ambiguous ? 'bg-caution/[0.10] text-caution-ink' : formatName ? 'bg-success/[0.08]' : 'bg-muted',
            )}>
              {formatName && !autoDetectResult.ambiguous && (
                <p className="flex items-center gap-2 font-semibold text-success-ink">
                  <Check className="h-4 w-4" aria-hidden="true" /> {formatName} format detected
                </p>
              )}
              <p className={cn('text-xs', formatName && !autoDetectResult.ambiguous && 'mt-1 text-muted-foreground')}>
                {autoDetectResult.ambiguous
                  ? `Multiple ${filenameBankHint} accounts found — please select one manually`
                  : autoDetectResult.account
                    ? `→ will link to ${autoDetectResult.account.bankName} ····${autoDetectResult.account.accountNumberLast4 ?? ''}`
                    : filenameBankHint
                      ? `No ${filenameBankHint} account found — will import unlinked`
                      : 'Could not detect bank from filename — will import unlinked'}
              </p>
            </div>
          )}

          {!result && (
            <div className="space-y-1.5">
              <Label htmlFor="import-account">Import into</Label>
              <select
                id="import-account"
                value={bankAccountId}
                onChange={(e) => {
                  const val = e.target.value;
                  setBankAccountId(val);
                  // Clear auto-detect result when user manually picks an account or "Don't link"
                  if (val !== AUTO_DETECT) setAutoDetectResult({ account: null, ambiguous: false });
                  // Clear manual bank hint when switching away from "Don't link"
                  if (val !== '') setManualBankHint('');
                }}
                className="h-11 w-full rounded-xl border border-border bg-card px-3.5 text-sm"
              >
                <option value={AUTO_DETECT}>Auto-detect (match by bank name)</option>
                <option value="">— Don't link to account —</option>
                {accounts.map((a: any) => (
                  <option key={a.id} value={a.id}>{a.bankName} ····{a.accountNumberLast4 ?? ''}</option>
                ))}
              </select>
              {/* Bank format fallback — shown only when "Don't link" is selected and filename detection fails */}
              {bankAccountId === '' && !filenameBankHint && (
                <div className="mt-2 space-y-1">
                  <Label htmlFor="import-bank-format" className="text-xs text-muted-foreground">Bank format (optional)</Label>
                  <select
                    id="import-bank-format"
                    value={manualBankHint}
                    onChange={(e) => setManualBankHint(e.target.value)}
                    className="h-11 w-full rounded-xl border border-border bg-card px-3.5 text-sm"
                  >
                    <option value="">Auto-detect from file</option>
                    <option value="HDFC">HDFC Bank</option>
                    <option value="SBI">SBI</option>
                    <option value="ICICI">ICICI Bank</option>
                    <option value="AXIS">Axis Bank</option>
                    <option value="KOTAK">Kotak Bank</option>
                  </select>
                </div>
              )}
            </div>
          )}

          {isPDF && !result && (
            <div className="space-y-1.5">
              <Label htmlFor="import-pdf-password">PDF Password (if protected)</Label>
              <Input
                id="import-pdf-password"
                type="password"
                placeholder="Leave blank if not password-protected"
                value={pdfPassword}
                onChange={(e) => setPdfPassword(e.target.value)}
                autoComplete="off"
              />
            </div>
          )}

          {/* Statement balance — only when an account was actually linked (resolvedAccountId is a real ID).
              Records an opening balance rather than overwriting the figure, so the next row
              doesn't drift it away from the bank's. */}
          {result && resolvedAccountId && !undone && linkedAccount && (
            <BalanceFromStatement
              account={linkedAccount}
              defaultAsOf={result.statementEnd ? getISTDateKey(result.statementEnd) : undefined}
            />
          )}

          {!result && (
            <div>
              <p className="text-sm font-semibold">Supported</p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {['HDFC Bank', 'SBI', 'ICICI Bank', 'Axis Bank', 'Kotak', 'PDF statements'].map((b) => (
                  <li key={b} className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground">{b}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Categorization rules */}
          <div className="overflow-hidden rounded-xl border border-border">
            <button
              type="button"
              className="flex w-full items-center justify-between bg-muted/50 px-3 py-2 text-sm font-medium transition-colors hover:bg-muted/80"
              onClick={() => setShowRules((v) => !v)}
              aria-expanded={showRules}
            >
              <span>Auto-categorization rules {rules.length > 0 && `(${rules.length})`}</span>
              <ChevronDown className={cn('h-4 w-4 text-muted-foreground transition-transform', showRules && 'rotate-180')} aria-hidden="true" />
            </button>
            {showRules && (
              <div className="p-3">
                <CategoryRulesManager categories={categories} targetUserId={targetUserId} />
              </div>
            )}
          </div>
        </div>

        {/* ── What we found ───────────────────────────────────────────────── */}
        <div data-card="" className="space-y-5 rounded-2xl border border-border bg-card p-5 sm:p-7">
          <h3 className="eyebrow">What we found</h3>
          {!result ? (
            <>
              <p className="text-sm text-muted-foreground">
                {file
                  ? 'Import the file to see how many rows are new, already here, or still need a category.'
                  : 'Choose a statement to start. Rows you have already imported are skipped.'}
              </p>
              {importMutation.error && (
                <p role="alert" className="text-sm text-destructive">{(importMutation.error as any)?.response?.data?.message ?? 'Import failed'}</p>
              )}
            </>
          ) : (
            <>
              <p role="status" className="flex items-center gap-2 font-semibold text-success-ink">
                <CheckCircle className="h-5 w-5" aria-hidden="true" /> Import complete
              </p>
              <div className="grid grid-cols-3 gap-3">
                <FoundTile value={result.imported} label="new transactions" tone="bg-primary/[0.08] text-primary-text" />
                <FoundTile value={result.duplicatesSkipped ?? 0} label="already imported" tone="bg-cyan/[0.12] text-cyan-ink" />
                <FoundTile value={needCategory} label="need a category" tone="bg-warning/[0.13] text-warning-ink" />
              </div>
              {result.imported > 0 && (
                <div>
                  <div className="flex h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                    <div className="bg-success" style={{ width: `${sortedShare}%` }} />
                    <div className="bg-warning" style={{ width: `${needShare}%` }} />
                  </div>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {sorted} of {result.imported} sorted using your past categories and rules
                  </p>
                </div>
              )}
              <div className="space-y-1 text-sm">
                <p>{result.total} rows read · {result.bank} format</p>
                <p>Categorized by rules: <span className="font-medium">{result.categorized ?? 0}</span></p>
                {/* Older servers omit the field; it is only shown once there is something to say. */}
                {(result.rememberedCategories ?? 0) > 0 && (
                  <p>Sorted using your past categories: <span className="font-medium">{result.rememberedCategories}</span></p>
                )}
                {(result.rememberedTags ?? 0) > 0 && (
                  <p>Tagged from your past habits: <span className="font-medium">{result.rememberedTags}</span></p>
                )}
                {(result.categorized ?? 0) === 0 && (result.rememberedCategories ?? 0) === 0 && (
                  <p className="text-xs text-muted-foreground">No saved category rules matched this import.</p>
                )}
                <p className="text-xs text-muted-foreground">
                  Merchants you have categorized before are sorted the same way next time.{' '}
                  <Link to="/settings?tab=categories#learned" className="text-primary-text underline-offset-4 hover:underline">
                    See what has been learned
                  </Link>
                </p>
                {result.errors?.length > 0 && <p className="text-warning-ink">Errors: {result.errors.length}</p>}
              </div>
              {result.warnings?.length > 0 && (
                // A PDF can produce many warnings: list them one per line in their own
                // scroll box, so the counts above and the buttons below stay in view.
                <div className="text-xs text-warning-ink">
                  <p className="flex items-center gap-2 font-medium">
                    <AlertCircle className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
                    {result.warnings.length === 1 ? '1 warning' : `${result.warnings.length} warnings`}
                  </p>
                  <ul
                    aria-label="Import warnings"
                    tabIndex={0}
                    className="mt-1 max-h-32 list-disc space-y-1 overflow-y-auto break-words pl-6"
                  >
                    {result.warnings.map((w: string, i: number) => <li key={i}>{w}</li>)}
                  </ul>
                </div>
              )}
              <ImportDateRangeNote range={result.dateRange} onViewYear={onClose} />
              {/* Undo right here, while a wrong file or account is fresh in mind. Older servers
                  send no importId; nothing to undo then, and nothing imported means the same. */}
              {undone ? (
                <p role="status" className="text-sm">
                  Import undone: {undone.removed} transaction{undone.removed === 1 ? '' : 's'} removed
                  {undone.partnersRemoved > 0 ? `, plus ${undone.partnersRemoved} linked transfer leg${undone.partnersRemoved === 1 ? '' : 's'}` : ''}.
                </p>
              ) : (
                result.importId && result.imported > 0 && (
                  // linkedCount includes the synthetic cash legs undo also removes.
                  <UndoImportButton
                    importId={result.importId}
                    rowCount={result.linkedCount ?? result.imported}
                    onUndone={setUndone}
                  />
                )
              )}
            </>
          )}
          <p className="text-sm text-muted-foreground">
            Duplicates are matched on date, amount, description and account, so re-importing the same file is safe.
          </p>
        </div>
      </div>

      {/* The action bar stays in reach while the cards scroll. */}
      <div data-card="" className="sticky bottom-4 z-10 flex flex-wrap items-center justify-end gap-3 rounded-2xl border border-border bg-card p-3 shadow-card">
        {result ? (
          <Button className="h-11 px-6" onClick={onClose}>Done</Button>
        ) : (
          <>
            {file && (
              <Button variant="outline" className="h-11" onClick={() => {
                // Back to choosing a file; clear the input so picking the same file again fires onChange.
                if (fileRef.current) fileRef.current.value = '';
                handleFileSelected(null);
              }} disabled={importMutation.isPending}>
                Back
              </Button>
            )}
            <Button className="h-11 px-6" onClick={() => importMutation.mutate()} disabled={!file || importMutation.isPending}>
              {importMutation.isPending
                ? (isPDF ? 'Parsing PDF…' : 'Importing…')
                : 'Import'}
            </Button>
          </>
        )}
      </div>
    </section>
  );
}

const BANK_LABELS: Record<string, string> = {
  HDFC: 'HDFC Bank', SBI: 'SBI', ICICI: 'ICICI Bank', AXIS: 'Axis Bank', KOTAK: 'Kotak Bank',
};

function fileSizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function FoundTile({ value, label, tone }: { value: number; label: string; tone: string }) {
  return (
    <div className={cn('rounded-xl p-4', tone)}>
      <p className="font-display text-[28px] font-bold leading-none tabular-nums">{value}</p>
      <p className="mt-2 text-xs text-foreground/80">{label}</p>
    </div>
  );
}

const STEPS = ['Upload file', 'Review', 'Done'] as const;

/** Upload → review what will happen → done. */
function ImportSteps({ step }: { step: 1 | 2 | 3 }) {
  return (
    <ol aria-label="Import steps" className="flex flex-wrap items-center gap-3 text-sm">
      {STEPS.map((label, i) => {
        const n = i + 1;
        const done = n < step || step === 3;
        const current = n === step && step !== 3;
        return (
          <li key={label} className="flex items-center gap-3" aria-current={current ? 'step' : undefined}>
            {i > 0 && <span aria-hidden="true" className={cn('h-0.5 w-10 sm:w-20', n <= step ? 'bg-success' : 'bg-border')} />}
            <span
              aria-hidden="true"
              className={cn(
                'flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold',
                done ? 'bg-success text-white' : current ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
              )}
            >
              {done ? <Check className="h-4 w-4" /> : n}
            </span>
            <span className={cn(current || done ? 'font-semibold text-foreground' : 'text-muted-foreground')}>{label}</span>
          </li>
        );
      })}
    </ol>
  );
}
