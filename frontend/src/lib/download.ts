/**
 * Hand a fetched file to the browser as a download. An object URL plus a transient
 * <a download> is the only way to save an authenticated (Bearer-token) response: a
 * plain link navigation would not carry the token.
 */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * The server's chosen name from `Content-Disposition: attachment; filename="..."`, so a
 * name stamped server-side (a backup's timestamp) is the one the user sees. Path
 * separators are stripped: the header is server-controlled, but a filename is no place
 * for a directory.
 */
export function filenameFromDisposition(header: unknown, fallback: string): string {
  if (typeof header !== 'string') return fallback;
  const match = /filename="([^"]+)"/.exec(header);
  const name = match?.[1].replace(/[/\\]/g, '');
  return name || fallback;
}

/**
 * A Blob's text via FileReader rather than `blob.text()`: same result in browsers, and
 * it also works under jsdom, whose Blob has no text().
 */
export function readBlobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}
