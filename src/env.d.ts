/** The viewer-provided capability loader. Absent when the page is opened outside a viewer. */
interface Window {
  claude?: { use(name: string): Promise<unknown> };
}
