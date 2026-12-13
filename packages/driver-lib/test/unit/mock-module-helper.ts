import type {TestContext} from 'node:test';

let importCounter = 0;

export function importFresh<T>(specifier: string, baseUrl: string): Promise<T> {
  const url = new URL(specifier, baseUrl);
  url.searchParams.set('mock', String(importCounter++));
  return import(url.href) as Promise<T>;
}

export function mockModule(t: TestContext, specifier: string, namedExports: Record<string, unknown>) {
  t.mock.module(specifier, {namedExports});
}
