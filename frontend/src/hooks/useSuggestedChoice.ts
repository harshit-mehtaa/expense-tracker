import { useEffect, useRef, useState } from 'react';
import type { SuggestedLink } from '@/api/transactions';

/**
 * Selects the suggested option once, when the field is still empty and the option is in
 * the list (`nameOf` knows it). Never again after that, nor once the user has picked
 * anything (or `settledExternally` flips true, e.g. changing a secondary Kind picker),
 * so it cannot override a choice. Returns the note to show: why the suggestion was picked
 * while it is still selected; or, when the history was split between two options and
 * nothing was picked, those two, while the field is empty.
 */
export function useSuggestedChoice({
  suggestion,
  alternatives = [],
  value,
  setValue,
  nameOf,
  evidenceNote,
  settledExternally = false,
}: {
  suggestion: (SuggestedLink & { id: string }) | null | undefined;
  alternatives?: string[];
  value: string;
  setValue: (id: string) => void;
  /** The option's name if it is in the dialog's list, else undefined. */
  nameOf: (id: string) => string | undefined;
  /** Why an option the row itself points at was picked, in this dialog's terms. */
  evidenceNote: string;
  /** True once the user edits a related control before the suggestion arrives. */
  settledExternally?: boolean;
}): string | null {
  const settled = useRef(false);
  const [applied, setApplied] = useState<string | null>(null);
  const available = !!suggestion && nameOf(suggestion.id) !== undefined;
  useEffect(() => {
    if (settled.current) return;
    if (settledExternally || value) {
      settled.current = true;
      return;
    }
    if (!suggestion || !available) return;
    settled.current = true;
    setValue(suggestion.id);
    setApplied(suggestion.id);
  }, [suggestion, available, value, setValue, settledExternally]);
  if (suggestion && applied && value === applied) {
    if (suggestion.reason === 'evidence') return evidenceNote;
    if (suggestion.reason === 'recent') {
      return 'Suggested from your history: the last 3 times you linked this merchant, you picked this.';
    }
    return `Suggested from your history: picked for ${suggestion.count} of ${suggestion.total} earlier transactions from this merchant.`;
  }
  const names = alternatives.map(nameOf);
  if (!suggestion && !value && names.length === 2 && names.every(Boolean)) {
    return `This merchant usually goes to ${names[0]} or ${names[1]}.`;
  }
  return null;
}
