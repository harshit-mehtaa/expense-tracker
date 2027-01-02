import { useState, useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search, X, Plus, CornerDownLeft } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import api from '@/lib/api';
import { formatDate } from '@/lib/dateFormat';
import { useDebounced } from '@/hooks/useDebounced';
import { INRDisplay } from './INRDisplay';
import { parseQuickAdd, quickAddHref } from '@/lib/quickAdd';
import { unmasked } from '@/lib/indianFormat';
import { ModalScope } from '@/hooks/useModal';

interface Props {
  open: boolean;
  onClose: () => void;
}

interface TxResult {
  id: string;
  description: string;
  amount: number;
  type: 'INCOME' | 'EXPENSE' | 'TRANSFER';
  date: string;
  categoryName?: string;
}

export function CommandPalette({ open, onClose }: Props) {
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebounced(query, 300);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (open) {
      setQuery('');
      // autoFocus on the input covers the first open; this covers a re-open.
      inputRef.current?.focus();
    }
  }, [open]);

  const { data: results = [], isFetching } = useQuery({
    queryKey: ['cmd-search', debouncedQuery],
    queryFn: async () => {
      if (!debouncedQuery.trim()) return [];
      const res = await api.get<{ data: TxResult[] }>('/transactions', {
        params: { search: debouncedQuery, limit: 8 },
      });
      return res.data.data;
    },
    enabled: debouncedQuery.trim().length > 0,
  });

  // Parsed on every keystroke (not debounced): the Add row must match what Enter does now.
  const draft = parseQuickAdd(query);
  function addDraft() {
    if (!draft) return;
    navigate(quickAddHref(draft));
    onClose();
  }

  if (!open) return null;

  return (
    <ModalScope onClose={onClose}>
      <div
        className="fixed inset-0 z-50 flex animate-fade items-start justify-center bg-overlay/35 px-4 pt-20 backdrop-blur-[5px]"
        onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      >
        <div role="dialog" aria-modal="true" aria-label="Search and quick add" className="w-full max-w-lg animate-pop overflow-hidden rounded-[18px] border border-border bg-card shadow-dialog">
          {/* Search input */}
          <div className="flex items-center gap-3 px-4 py-3 border-b border-border">
            <Search className="h-4 w-4 text-muted-foreground shrink-0" />
            <input
              ref={inputRef}
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && draft) { e.preventDefault(); addDraft(); } }}
              aria-label="Search or quick add"
              placeholder='Search transactions or type "450 swiggy dinner"'
              className="flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
            {query ? (
              <button onClick={() => setQuery('')} className="text-muted-foreground hover:text-foreground">
                <X className="h-4 w-4" />
              </button>
            ) : (
              <kbd className="text-xs text-muted-foreground border border-border rounded px-1.5 py-0.5">Esc</kbd>
            )}
          </div>

          {/* Quick add: offered first whenever the text reads as an entry. */}
          {draft && (
            <button
              type="button"
              onClick={addDraft}
              className="w-full flex items-center gap-3 px-4 py-3 border-b border-border bg-primary/5 text-left hover:bg-primary/10 transition-colors"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                <Plus className="h-4 w-4" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold truncate">
                  Add {draft.type === 'INCOME' ? 'income' : 'expense'} · {unmasked.formatINR(Number(draft.amount))}
                </span>
                <span className="block text-xs text-muted-foreground truncate">{draft.description} · select account and category next</span>
              </span>
              <CornerDownLeft className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </button>
          )}

          {/* Results */}
          <div className="max-h-72 overflow-y-auto">
            {isFetching && (
              <p className="px-4 py-3 text-sm text-muted-foreground">Searching…</p>
            )}
            {!isFetching && debouncedQuery && results.length === 0 && (
              <p className="px-4 py-3 text-sm text-muted-foreground">No results for "{debouncedQuery}"</p>
            )}
            {!debouncedQuery && (
              <p className="px-4 py-8 text-sm text-center text-muted-foreground">
                Search transactions, or quick-add (e.g. "450 swiggy dinner", "+45000 freelance")
              </p>
            )}
            {results.map((r) => (
              <button
                key={r.id}
                className="w-full flex items-center justify-between px-4 py-2.5 hover:bg-muted/50 text-left transition-colors border-b border-border last:border-0"
                onClick={() => {
                  navigate('/transactions');
                  onClose();
                }}
              >
                <div className="min-w-0 mr-4">
                  <p className="text-sm font-medium truncate">{r.description}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatDate(r.date)}
                    {r.categoryName ? ` · ${r.categoryName}` : ''}
                  </p>
                </div>
                <INRDisplay
                  amount={r.type === 'EXPENSE' ? -r.amount : r.amount}
                  colorCode
                  className="text-sm font-medium shrink-0"
                />
              </button>
            ))}
          </div>
        </div>
      </div>
    </ModalScope>
  );
}
