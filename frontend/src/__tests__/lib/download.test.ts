import { describe, it, expect, vi, afterEach } from 'vitest';
import { saveBlob, filenameFromDisposition, readBlobText } from '@/lib/download';

afterEach(() => vi.restoreAllMocks());

describe('saveBlob', () => {
  it('clicks a transient download link and releases the object URL', () => {
    const create = vi.fn(() => 'blob:x');
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe('a.csv');
      expect(this.href).toBe('blob:x');
      expect(document.body.contains(this)).toBe(true);
    });
    const blob = new Blob(['x']);
    saveBlob(blob, 'a.csv');
    expect(create).toHaveBeenCalledWith(blob);
    expect(click).toHaveBeenCalledTimes(1);
    expect(revoke).toHaveBeenCalledWith('blob:x');
    expect(document.querySelector('a[download]')).toBeNull();
  });
});

describe('filenameFromDisposition', () => {
  it('reads the quoted filename', () => {
    expect(filenameFromDisposition('attachment; filename="familyfinance-backup-20261210-0930.sql"', 'f'))
      .toBe('familyfinance-backup-20261210-0930.sql');
  });
  it('strips path separators', () => {
    expect(filenameFromDisposition('attachment; filename="../etc\\\\passwd"', 'f')).toBe('..etcpasswd');
  });
  it('falls back when the header is missing, unquoted or empty', () => {
    expect(filenameFromDisposition(undefined, 'f')).toBe('f');
    expect(filenameFromDisposition('attachment', 'f')).toBe('f');
    expect(filenameFromDisposition('attachment; filename="/"', 'f')).toBe('f');
  });
});

describe('readBlobText', () => {
  it('reads the text', async () => {
    await expect(readBlobText(new Blob(['héllo']))).resolves.toBe('héllo');
  });
  it('rejects with the reader error', async () => {
    vi.spyOn(FileReader.prototype, 'readAsText').mockImplementation(function (this: FileReader) {
      this.onerror?.(new ProgressEvent('error') as ProgressEvent<FileReader>);
    });
    await expect(readBlobText(new Blob(['x']))).rejects.toBeNull();
  });
});
