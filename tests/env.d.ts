// Declares minimal types for built-in node:test and node:assert/strict modules without external dependencies.
declare module 'node:test' {
  export function describe(name: string, fn: () => void | Promise<void>): void
  export function it(name: string, fn: () => void | Promise<void>): void
  export function test(name: string, fn: () => void | Promise<void>): void
}

declare module 'node:assert/strict' {
  export function ok(value: unknown, message?: string): asserts value
  export function equal<T>(actual: unknown, expected: T, message?: string): asserts actual is T
  export function deepEqual<T>(actual: unknown, expected: T, message?: string): void
  export function throws(fn: () => unknown, error?: RegExp | ((err: unknown) => boolean)): void
  export function rejects(fn: Promise<unknown> | (() => Promise<unknown>), error?: RegExp | ((err: unknown) => boolean)): Promise<void>
  export function match(value: string, regexp: RegExp, message?: string): void
}
