import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

import "@testing-library/jest-dom/vitest";

// React Testing Library does not auto-unmount under `globals: true` in every
// runner configuration; unmount explicitly, so a pending transition or a search
// timer never leaks into the next test.
afterEach(() => {
  cleanup();
});
