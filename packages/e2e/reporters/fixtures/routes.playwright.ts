import { defineConfig } from "@playwright/test";

import base from "./fixture.playwright.js";

// The same reporter selection, over the route-list fixture.
export default defineConfig({ ...base, testMatch: /routes\.fixture\.ts$/ });
