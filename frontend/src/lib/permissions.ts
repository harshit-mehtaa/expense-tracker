/**
 * WHO CAN DO WHAT. Static, so every line is checked against the server's guards rather
 * than the design's wish list:
 *  - another member's data: every report and list scopes a MEMBER to their own userId
 *    (resolveTargetUserId); only an ADMIN may name someone else.
 *  - categories: routes/categories.ts has requireAuth and no admin check, so any
 *    signed-in member may add, rename, recolour, merge or delete them.
 *  - rules and budgets: owned per person (resolveWriteUserId); an ADMIN may also write
 *    them for another member.
 *  - members, backups, exchange rates: requireAdmin (routes/admin.ts, the
 *    exchange-rates PUT in routes/investments.ts).
 * Change a guard, change this table.
 */
/** `brief`: the four the Add member dialog lists under the role being given. */
export const PERMISSIONS: ReadonlyArray<{ what: string; admin: boolean; member: boolean; brief?: true }> = [
  { what: 'See every member’s accounts and transactions', admin: true, member: false, brief: true },
  { what: 'Add and edit their own transactions, accounts and budgets', admin: true, member: true, brief: true },
  { what: 'Set budgets and auto-categorise rules for other members', admin: true, member: false },
  { what: 'Add, rename, recolour, merge or delete categories', admin: true, member: true, brief: true },
  { what: 'Export their transactions as CSV', admin: true, member: true },
  { what: 'Add members, change roles and reset passwords', admin: true, member: false, brief: true },
  { what: 'Download a full backup', admin: true, member: false },
  { what: 'Change exchange rates', admin: true, member: false },
];
