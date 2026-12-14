/** The viewer-provided capability loader. Absent when the page is opened outside a viewer. */
interface Window {
  claude?: { use(name: string): Promise<unknown> };
}

/** Set by build.mjs: entries for a preview build, or null in the normal build. */
declare const __PREVIEW_ENTRIES__: unknown[] | null;
