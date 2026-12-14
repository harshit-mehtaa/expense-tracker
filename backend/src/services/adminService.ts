import bcrypt from 'bcryptjs';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/AppError';
import { ensureCashAccount } from './accountService';
import { isDemoEmail } from '../config/demo';

const DEMO_ADDRESS_RESERVED = 'That email is reserved for the demo account';

// PII/credential allow-list for the audit trail — excludes passwordHash so it never
// lands in auditLog.oldValueJson, which getAuditLog() below serves back to any ADMIN.
const safeUserSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  isActive: true,
  colorTag: true,
  panNumberMasked: true,
  mustChangePassword: true,
  createdAt: true,
  updatedAt: true,
  deletedAt: true,
} as const;

export async function getAllUsers() {
  return prisma.user.findMany({
    where: { deletedAt: null },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      isActive: true,
      avatarUrl: true,
      colorTag: true,
      panNumberMasked: true,
      lastLoginAt: true,
      createdAt: true,
      _count: { select: { accounts: true, transactions: true } },
    },
    orderBy: { createdAt: 'asc' },
  });
}

export async function createUser(data: {
  name: string;
  email: string;
  password: string;
  role: 'ADMIN' | 'MEMBER';
  panNumberMasked?: string;
  colorTag?: string;
}) {
  if (isDemoEmail(data.email)) throw AppError.conflict(DEMO_ADDRESS_RESERVED);
  const exists = await prisma.user.findUnique({ where: { email: data.email } });
  if (exists) throw AppError.conflict('Email already in use');

  const passwordHash = await bcrypt.hash(data.password, 12);
  return prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        name: data.name,
        email: data.email,
        passwordHash,
        role: data.role,
        panNumberMasked: data.panNumberMasked,
        colorTag: data.colorTag,
        mustChangePassword: true,
      },
      select: { id: true, name: true, email: true, role: true, isActive: true, createdAt: true },
    });
    await ensureCashAccount(tx, user.id);
    return user;
  });
}

export async function updateUser(id: string, requesterId: string, data: {
  name?: string;
  email?: string;
  role?: 'ADMIN' | 'MEMBER';
  isActive?: boolean;
  colorTag?: string;
  panNumberMasked?: string;
}) {
  const user = await prisma.user.findFirst({ where: { id, deletedAt: null } });
  if (!user) throw AppError.notFound('User');
  if (id === requesterId && data.role !== undefined && data.role !== user.role) {
    throw AppError.badRequest('Cannot change your own role');
  }
  // The read-only guard keys on the demo's fixed address (config/demo.ts): moving the
  // demo off it would make its public password open a writable account, and making it an
  // admin would show the family's data to anyone. Giving the address to someone else
  // would lock that person into read-only.
  if (isDemoEmail(user.email) && (
    // Exactly as stored: even a change of case would hide it from the checks that match it.
    (data.email !== undefined && data.email !== user.email)
    || (data.role !== undefined && data.role !== user.role)
  )) {
    throw AppError.badRequest('The demo account’s email and role cannot be changed');
  }
  if (data.email && !isDemoEmail(user.email) && isDemoEmail(data.email)) {
    throw AppError.conflict(DEMO_ADDRESS_RESERVED);
  }
  if (data.email && data.email !== user.email) {
    const conflict = await prisma.user.findUnique({ where: { email: data.email } });
    if (conflict) throw AppError.conflict('Email already in use');
  }
  const updated = await prisma.user.update({
    where: { id },
    data,
    select: { id: true, name: true, email: true, role: true, isActive: true, updatedAt: true },
  });
  // The role rides in the session's tokens: end their sessions so a new role (above all
  // a demotion) takes effect at the next sign-in, not when an old refresh token runs out.
  if (data.role !== undefined && data.role !== user.role) {
    await prisma.refreshToken.deleteMany({ where: { userId: id } });
  }
  return updated;
}

export async function deleteUser(id: string, requestorId: string) {
  if (id === requestorId) throw AppError.badRequest('Cannot delete your own account');
  const user = await prisma.user.findFirst({ where: { id, deletedAt: null } });
  if (!user) throw AppError.notFound('User');
  // Revoke all active sessions so the deleted user is immediately locked out
  await prisma.refreshToken.deleteMany({ where: { userId: id } });
  // Soft delete
  return prisma.user.update({ where: { id }, data: { deletedAt: new Date(), isActive: false } });
}

export async function resetUserPassword(id: string, newPassword: string) {
  const user = await prisma.user.findFirst({ where: { id, deletedAt: null } });
  if (!user) throw AppError.notFound('User');
  const passwordHash = await bcrypt.hash(newPassword, 12);
  const updated = await prisma.user.update({ where: { id }, data: { passwordHash, mustChangePassword: true } });
  // A reset is often done because the account may be compromised: end its sessions too,
  // so an existing refresh token cannot keep it signed in with the old password.
  await prisma.refreshToken.deleteMany({ where: { userId: id } });
  return updated;
}

/** Snapshot fetch for audit logging — see loanService.getLoanForAudit for the rationale. */
export async function getUserForAudit(id: string) {
  return prisma.user.findFirst({ where: { id, deletedAt: null }, select: safeUserSelect });
}

export async function getAuditLog(page = 1, limit = 50) {
  const skip = (page - 1) * limit;
  const [logs, total] = await Promise.all([
    prisma.auditLog.findMany({
      skip,
      take: limit,
      orderBy: { createdAt: 'desc' },
      include: { performedBy: { select: { id: true, name: true, email: true } } },
    }),
    prisma.auditLog.count(),
  ]);
  return { logs, total, page, limit };
}
