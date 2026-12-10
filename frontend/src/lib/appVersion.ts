/** Which build of the app is running, for the sidebar footer. Values are fixed at build time. */
export interface BuildInfo {
  version: string;
  /** Short git commit, or '' when the build did not know it. */
  commit: string;
  /** ISO time the build (or dev server) started. */
  builtAt: string;
}

export const BUILD_INFO: BuildInfo = {
  version: __APP_VERSION__,
  commit: __APP_COMMIT__,
  builtAt: __APP_BUILT_AT__,
};

/** "v1.0.0 · 8448e49", or "v1.0.0 · development" when the commit is unknown. */
export function versionLabel({ version, commit }: BuildInfo): string {
  return `v${version} · ${commit || 'development'}`;
}

/** "Built 10 Dec 2026, 14:05", in the viewer's locale and time zone. */
export function builtAtLabel({ builtAt }: BuildInfo): string {
  const d = new Date(builtAt);
  if (Number.isNaN(d.getTime())) return 'Build time unknown';
  return `Built ${d.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}`;
}
