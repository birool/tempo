/**
 * Tiny fills for built-ins that older phone browsers lack (Samsung Internet before 16 and other Chromium before 92
 * have no Array.prototype.at, which made "Start" do nothing). Loaded first, and only fills what is missing.
 */
function define(proto: object, name: string, fn: unknown): void {
  if (!(name in proto)) Object.defineProperty(proto, name, { value: fn, configurable: true, writable: true });
}
const at = function (this: ArrayLike<unknown> | string, index: number): unknown {
  const n = Math.trunc(Number(index)) || 0;
  const i = n < 0 ? this.length + n : n;
  return i < 0 || i >= this.length ? undefined : this[i];
};
define(Array.prototype, 'at', at);
define(String.prototype, 'at', at);
define(Uint8Array.prototype, 'at', at);
define(Array.prototype, 'findLast', function (this: unknown[], f: (v: unknown, i: number, a: unknown[]) => unknown) {
  for (let i = this.length - 1; i >= 0; i--) if (f(this[i], i, this)) return this[i];
  return undefined;
});
define(Array.prototype, 'findLastIndex', function (this: unknown[], f: (v: unknown, i: number, a: unknown[]) => unknown) {
  for (let i = this.length - 1; i >= 0; i--) if (f(this[i], i, this)) return i;
  return -1;
});
if (typeof (Object as unknown as Record<string, unknown>).hasOwn !== 'function') Object.defineProperty(Object, 'hasOwn', { value: (o: object, k: PropertyKey) => Object.prototype.hasOwnProperty.call(o, k), configurable: true, writable: true });
define(String.prototype, 'replaceAll', function (this: string, a: string | RegExp, b: string) {
  return typeof a === 'string' ? this.split(a).join(b) : this.replace(new RegExp(a.source, a.flags.includes('g') ? a.flags : a.flags + 'g'), b);
});
