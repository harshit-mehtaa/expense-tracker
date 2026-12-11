import { createContext, useContext } from 'react';

/**
 * Lets a page open the ⌘K palette that AppShell owns. Null outside the shell (login,
 * isolated tests), where there is no palette to open.
 */
export const CommandPaletteContext = createContext<{ open: () => void } | null>(null);

export function useCommandPalette() {
  return useContext(CommandPaletteContext);
}
