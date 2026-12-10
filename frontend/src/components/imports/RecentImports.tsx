import { useQuery } from '@tanstack/react-query';
import { fetchRecentImports, IMPORT_HISTORY_KEY, undoState, type RecentImport } from '@/api/imports';
import { formatDate } from '@/lib/dateFormat';
import { UndoImportButton } from './UndoImportButton';

function Status({ item }: { item: RecentImport }) {
  switch (undoState(item)) {
    case 'undone':
      return <p className="text-xs text-muted-foreground">Undone on {formatDate(item.undoneAt)}</p>;
    case 'nothing':
      return <p className="text-xs text-muted-foreground">Nothing was imported: every row was already there</p>;
    case 'legacy':
      return <p className="text-xs text-muted-foreground">Imported before undo was available</p>;
    case 'empty':
      return <p className="text-xs text-muted-foreground">No transactions left to remove</p>;
    default:
      return <UndoImportButton importId={item.id} rowCount={item.activeCount} />;
  }
}

/** The latest statement imports, each with an undo. Admins see the whole family's. */
export function RecentImports({ showMember }: { showMember: boolean }) {
  const { data, isLoading, isError } = useQuery({ queryKey: IMPORT_HISTORY_KEY, queryFn: fetchRecentImports });

  return (
    <div className="space-y-3">
      <div>
        <p className="text-sm font-medium">Recent imports</p>
        <p className="text-xs text-muted-foreground">
          Imported the wrong statement, or into the wrong account? Undo removes everything that import added.
        </p>
      </div>
      {isLoading && <p className="text-xs text-muted-foreground">Loading imports…</p>}
      {isError && <p className="text-xs text-destructive">Could not load recent imports.</p>}
      {data && data.length === 0 && <p className="text-xs text-muted-foreground">No statements imported yet.</p>}
      {data && data.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {data.map((item) => (
            <li key={item.id} className="flex flex-wrap items-start justify-between gap-3 p-3">
              <div className="min-w-0">
                <p className="text-sm font-medium break-all">{item.filename}</p>
                <p className="text-xs text-muted-foreground">
                  {item.bankName} · {formatDate(item.importedAt)} · {item.importedCount} imported
                  {showMember ? ` · ${item.memberName}` : ''}
                </p>
              </div>
              <Status item={item} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
