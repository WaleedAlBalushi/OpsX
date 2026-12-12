// The test globals that `npm test` provides: the server's vitest runs these tests, the web app has no test dependency.
// The production build type-checks the tests too, so a test file uses these and never imports vitest.
declare const describe: (name: string, fn: () => void) => void;
declare const it: {
  (name: string, fn: () => void | Promise<void>): void;
  // The rows of a table test have any shape.
  each: (rows: readonly unknown[]) => (name: string, fn: (...args: any[]) => void | Promise<void>) => void;
};
declare const expect: (value: unknown) => any;
