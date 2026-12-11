import type { Prisma } from '@prisma/client';

/**
 * What a holding's audit snapshot carries of its nomination. Holdings are hard deleted and
 * their nomination cascades away with them, so the DELETE audit row (whose oldValue is
 * this snapshot) is the only record left of who was nominated.
 */
export const NOMINATION_FOR_AUDIT = {
  nomination: {
    select: {
      status: true,
      needsUpdateReason: true,
      nominatedOn: true,
      nominees: {
        select: { name: true, relation: true, sharePercent: true },
        orderBy: { position: 'asc' },
      },
    },
  },
} as const satisfies Prisma.InvestmentInclude;
