import type {TestContext} from 'node:test';

let importCounter = 0;

export function importFresh<T>(specifier: string, baseUrl: string): Promise<T> {
  const url = new URL(specifier, baseUrl);
  url.searchParams.set('mock', String(importCounter++));
  return import(url.href) as Promise<T>;
}

const USE_EXPORTS_OPTION = Number(process.versions.node.split('.')[0]) >= 24;

export function mockModule(t: TestContext, specifier: string, namedExports: Record<string, unknown>) {
  // Node 24+ deprecated `namedExports` in favor of `exports`, while Node 22 only reads `namedExports`.
  t.mock.module(specifier, (USE_EXPORTS_OPTION ? {exports: namedExports} : {namedExports}) as any);
}
