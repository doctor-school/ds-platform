#!/usr/bin/env node
// Both compilers publish a binary called tsc. Load the private alias's CLI
// under a distinct name so builds keep resolving the workspace's tsc.
await import(
  new URL("./bin/tsc", import.meta.resolve("@typescript/native/package.json"))
    .href
);
