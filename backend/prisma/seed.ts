import { CategoryType, PrismaClient, Role } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';
import { getDefaultCategoryStyle } from '../src/utils/categoryStyle';

const prisma = new PrismaClient();
const BCRYPT_ROUNDS = 12;

const ADMIN_EMAIL = 'harshit@mehta.local';

// The password every install used to share. It is public (it was in this file and the
// README), so it is kept only to find accounts still using it; nothing is created with it.
const LEGACY_DEFAULT_PASSWORD = 'Admin@1234';

const PASSWORD_RULES = /^(?=.*[A-Z])(?=.*[0-9]).{8,}$/;

/**
 * The first admin's password: ADMIN_INITIAL_PASSWORD when set (held to the same rules as
 * a password change), otherwise a random one that the seed prints once.
 */
function initialAdminPassword(env: NodeJS.ProcessEnv = process.env): { password: string; generated: boolean } {
  const fromEnv = env.ADMIN_INITIAL_PASSWORD?.trim();
  if (fromEnv) {
    if (!PASSWORD_RULES.test(fromEnv)) {
      throw new Error('ADMIN_INITIAL_PASSWORD needs at least 8 characters, an uppercase letter and a number');
    }
    if (fromEnv === LEGACY_DEFAULT_PASSWORD) {
      throw new Error('ADMIN_INITIAL_PASSWORD is the old public default; choose another');
    }
    return { password: fromEnv, generated: false };
  }
  // 18 random bytes, plus an uppercase letter and a digit so it meets the same rules.
  return { password: `${randomBytes(18).toString('base64url')}A7`, generated: true };
}

interface BootstrapCategory {
  name: string;
  type: CategoryType;
  icon: string;
  color: string;
  parentName?: string;
  replaceIcons?: string[];
  replaceColors?: string[];
}

const BOOTSTRAP_CATEGORIES: BootstrapCategory[] = [
  { name: 'Salary', type: CategoryType.INCOME, icon: '💼', color: '#22c55e' },
  { name: 'Dividend', type: CategoryType.INCOME, icon: '📈', color: '#8b5cf6' },
  { name: 'Medical Reimbursement', type: CategoryType.INCOME, icon: '🏥', color: '#14b8a6' },
  { name: 'Food and Beverages', type: CategoryType.EXPENSE, icon: '🍽️', color: '#ec4899' },
  { name: 'Fruits and Vegies', type: CategoryType.EXPENSE, icon: '🥦', color: '#10b981' },
  { name: 'Groceries', type: CategoryType.EXPENSE, icon: '🛒', color: '#3b82f6' },
  { name: 'Medical', type: CategoryType.EXPENSE, icon: '💊', color: '#14b8a6' },
  { name: 'Restaurants', type: CategoryType.EXPENSE, icon: '🍕', color: '#ef4444' },
  { name: 'Subscriptions', type: CategoryType.EXPENSE, icon: '📺', color: '#8b5cf6' },
  {
    name: 'Netflix',
    type: CategoryType.EXPENSE,
    icon: 'N',
    color: '#e50914',
    parentName: 'Subscriptions',
    replaceIcons: ['🎬'],
    replaceColors: ['#ef4444'],
  },
  {
    name: 'Amazon Prime',
    type: CategoryType.EXPENSE,
    icon: '▶️',
    color: '#00a8e1',
    parentName: 'Subscriptions',
    replaceIcons: ['📦'],
    replaceColors: ['#3b82f6'],
  },
  {
    name: 'Google',
    type: CategoryType.EXPENSE,
    icon: 'G',
    color: '#4285f4',
    parentName: 'Subscriptions',
    replaceColors: ['#22c55e'],
  },
];

async function main() {
  console.log('Seeding clean family bootstrap...');

  // Set only when this run creates the admin; an existing account's password is its own.
  // (A holder, not a `let`: TypeScript does not see an assignment inside the callback.)
  const created: { initial?: { password: string; generated: boolean } } = {};

  await prisma.$transaction(async (tx) => {
    await tx.family.upsert({
      where: { id: 'default-family' },
      // The seed bootstraps a family; it never rewrites one that exists.
      update: {},
      create: {
        id: 'default-family',
        name: 'Mehta Family',
        currency: 'INR',
        locale: 'en-IN',
        timezone: 'Asia/Kolkata',
        fyStartMonth: 4,
      },
    });

    // An existing account is never rewritten: restarting the stack used to reset its
    // password, role and profile to these values. The one exception is an account still
    // on the old built-in password, which is public: it must be changed at next sign-in.
    const existingUser = await tx.user.findUnique({ where: { email: ADMIN_EMAIL } });
    let user;
    if (existingUser) {
      user = existingUser;
      if (!existingUser.mustChangePassword && await bcrypt.compare(LEGACY_DEFAULT_PASSWORD, existingUser.passwordHash)) {
        user = await tx.user.update({ where: { id: existingUser.id }, data: { mustChangePassword: true } });
        console.log('The admin account still uses the old built-in password: it must be changed at next sign-in.');
      }
    } else {
      const initial = initialAdminPassword();
      created.initial = initial;
      const passwordHash = await bcrypt.hash(initial.password, BCRYPT_ROUNDS);
      user = await tx.user.create({
        data: {
          name: 'Harshit Mehta',
          email: ADMIN_EMAIL,
          passwordHash,
          role: Role.ADMIN,
          isActive: true,
          mustChangePassword: true,
          colorTag: '#6366f1',
        },
      });
    }

    // Every user gets a cash account (authService/adminService provision it on creation
    // going forward; the seed bypasses both, so it's provisioned here too, inline rather
    // than importing accountService — this file deliberately stays free of service
    // imports, its own separate PrismaClient instance).
    const existingCashAccount = await tx.bankAccount.findFirst({ where: { userId: user.id, isCashAccount: true } });
    if (!existingCashAccount) {
      await tx.bankAccount.create({
        data: {
          userId: user.id,
          bankName: 'Cash',
          accountType: 'CASH',
          isCashAccount: true,
          currentBalance: 0,
          currency: 'INR',
        },
      });
    }

    for (const category of BOOTSTRAP_CATEGORIES) {
      const parent = category.parentName
        ? await tx.category.findFirst({
          where: { name: category.parentName, type: category.type, userId: null },
          select: { id: true },
        })
        : null;
      const existing = await tx.category.findFirst({
        where: { name: category.name, type: category.type, userId: null },
      });

      if (existing) {
        const shouldUpdateIcon = !existing.icon?.trim()
          || category.replaceIcons?.includes(existing.icon ?? '');
        const shouldUpdateColor = !existing.color?.trim()
          || category.replaceColors?.includes(existing.color ?? '');
        await tx.category.update({
          where: { id: existing.id },
          data: {
            icon: shouldUpdateIcon ? category.icon : existing.icon,
            color: shouldUpdateColor ? category.color : existing.color,
            parentId: existing.parentId ?? parent?.id ?? null,
          },
        });
        continue;
      }

      await tx.category.create({
        data: {
          name: category.name,
          type: category.type,
          icon: category.icon,
          color: category.color,
          parentId: parent?.id ?? null,
          userId: null,
          isDefault: false,
        },
      });
    }

    const categoriesWithoutIcons = await tx.category.findMany({
      where: {
        userId: null,
        OR: [{ icon: null }, { icon: '' }],
      },
    });
    for (const category of categoriesWithoutIcons) {
      const style = getDefaultCategoryStyle(category.name, category.type);
      await tx.category.update({
        where: { id: category.id },
        data: {
          icon: style.icon,
          color: category.color?.trim() ? category.color : style.color,
        },
      });
    }
  });

  console.log('Clean family bootstrap ready.');
  // Printed only for the run that created the account: never for one that exists.
  const { initial } = created;
  if (initial) {
    console.log(`Admin account created: ${ADMIN_EMAIL}`);
    console.log(initial.generated
      ? `Initial password (generated; shown once, change it at first sign-in): ${initial.password}`
      : 'Initial password: the ADMIN_INITIAL_PASSWORD from .env (change it at first sign-in).');
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
