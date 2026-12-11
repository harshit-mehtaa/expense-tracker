/**
 * The Activity log's classification rules, in one place: the kind each audit row is filed
 * under (computed once, when the row is written, so a filter and a label can never
 * disagree), whose account or data a row concerns, and the short "From" details.
 */
import { describe, it, expect } from 'vitest';
import {
  ACTIVITY_KINDS, AUTH_ACTIONS, kindOf, subjectUserOf, deviceLabel, ipPrefix,
} from '../services/activityRules';

describe('kindOf', () => {
  const kind = (entityType: string, action: string, performedByUserId: string | null = 'u1') =>
    kindOf({ entityType, action, performedByUserId });

  it('files every sign-in event under Security, whoever performed it', () => {
    for (const action of AUTH_ACTIONS) {
      expect(kind('User', action)).toBe('SECURITY');
      expect(kind('User', action, null)).toBe('SECURITY');
    }
  });

  it('files the database backup under Backup, though its action is EXPORT', () => {
    expect(kind('DatabaseBackup', 'EXPORT')).toBe('BACKUP');
  });

  it('files other exports under Export', () => {
    expect(kind('Transaction', 'EXPORT')).toBe('EXPORT');
    expect(kind('ActivityLog', 'EXPORT')).toBe('EXPORT');
  });

  it('files statement imports and their undo under Import', () => {
    expect(kind('BankStatementImport', 'CREATE')).toBe('IMPORT');
    expect(kind('BankStatementImport', 'DELETE')).toBe('IMPORT');
  });

  it('files changes to people (invites, roles, password resets) under Access', () => {
    expect(kind('User', 'CREATE')).toBe('ACCESS');
    expect(kind('User', 'UPDATE')).toBe('ACCESS');
    expect(kind('User', 'RESET_PASSWORD')).toBe('ACCESS');
    expect(kind('User', 'DELETE')).toBe('ACCESS');
  });

  it('files what the app did on its own under Automatic', () => {
    expect(kind('Transaction', 'CREATE', null)).toBe('AUTOMATIC');
  });

  it('files everything else under Change, account reassignment included', () => {
    expect(kind('Transaction', 'UPDATE')).toBe('CHANGE');
    expect(kind('Budget', 'DELETE')).toBe('CHANGE');
    expect(kind('BankAccount', 'ASSIGN_TRANSACTIONS')).toBe('CHANGE');
    expect(kind('SomethingNew', 'WHATEVER')).toBe('CHANGE');
  });

  it('only ever returns a known kind', () => {
    expect(ACTIVITY_KINDS).toEqual(['CHANGE', 'IMPORT', 'EXPORT', 'ACCESS', 'SECURITY', 'BACKUP', 'AUTOMATIC']);
  });
});

describe('subjectUserOf', () => {
  it('is the user a User row is about, sign-in events included', () => {
    expect(subjectUserOf({ entityType: 'User', entityId: 'u9' })).toBe('u9');
  });

  it('is the owner named in the new snapshot, else the old one', () => {
    expect(subjectUserOf({ entityType: 'Loan', entityId: 'l1', newValue: { userId: 'u2' }, oldValue: { userId: 'u3' } })).toBe('u2');
    expect(subjectUserOf({ entityType: 'Loan', entityId: 'l1', oldValue: { userId: 'u3' } })).toBe('u3');
  });

  it('is nobody for family-wide rows, or snapshots without a string owner', () => {
    expect(subjectUserOf({ entityType: 'Category', entityId: 'c1', newValue: { name: 'Food' } })).toBeNull();
    expect(subjectUserOf({ entityType: 'Loan', entityId: 'l1', newValue: { userId: 42 } })).toBeNull();
    expect(subjectUserOf({ entityType: 'Loan', entityId: 'l1', newValue: null, oldValue: 'x' })).toBeNull();
    expect(subjectUserOf({ entityType: 'DatabaseBackup', entityId: 'b1' })).toBeNull();
  });

  it('is nobody for a failed sign-in to an address no account has', () => {
    // The auth service files those under the placeholder id "unknown"; it names no user.
    expect(subjectUserOf({ entityType: 'User', entityId: 'unknown' })).toBeNull();
  });
});

describe('deviceLabel', () => {
  it.each([
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'Chrome · Windows'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0', 'Edge · Windows'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1', 'Safari · iPhone'],
    ['Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/604.1', 'Safari · iPad'],
    ['Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36', 'Chrome · Android'],
    ['Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0', 'Firefox · Linux'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15', 'Safari · Mac'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 OPR/114.0', 'Opera · Mac'],
    ['curl/8.5.0', 'Other browser · Other device'],
  ])('%s → %s', (ua, label) => {
    expect(deviceLabel(ua)).toBe(label);
  });

  it('is nothing without a user agent', () => {
    expect(deviceLabel(undefined)).toBeNull();
    expect(deviceLabel('')).toBeNull();
  });
});

describe('ipPrefix', () => {
  it('keeps only the network part of an IPv4 address', () => {
    expect(ipPrefix('49.36.12.201')).toBe('49.36.12.•');
  });

  it('reads an IPv4 address carried in IPv6 form', () => {
    expect(ipPrefix('::ffff:49.36.12.201')).toBe('49.36.12.•');
  });

  it('keeps the first three groups of an IPv6 address', () => {
    expect(ipPrefix('2401:4900:1c2a:5d3e::1')).toBe('2401:4900:1c2a:•');
  });

  it('expands a compressed IPv6 address before cutting, so no host part slips through', () => {
    expect(ipPrefix('2a02::5')).toBe('2a02:0:0:•');
    expect(ipPrefix('2a02:6b8::feed:5')).toBe('2a02:6b8:0:•');
    expect(ipPrefix('::1')).toBe('0:0:0:•');
    expect(ipPrefix('fe80::1%eth0')).toBe('fe80:0:0:•');
  });

  it('writes IPv6 groups in one form, however the address spelt them', () => {
    expect(ipPrefix('2401:0DB8:00A0:0001::1')).toBe('2401:db8:a0:•');
    expect(ipPrefix('2401:4900:1c2a:5d3e:0:0:0:1')).toBe('2401:4900:1c2a:•');
  });

  it('counts an embedded IPv4 tail as the two groups it fills', () => {
    expect(ipPrefix('64:ff9b::1.2.3.4')).toBe('64:ff9b:0:•');
  });

  it('is nothing for no address, or one it cannot read', () => {
    expect(ipPrefix(undefined)).toBeNull();
    expect(ipPrefix('not-an-ip')).toBeNull();
  });
});
