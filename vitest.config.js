import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Impede que a suíte rode contra um banco que não seja de teste.
    globalSetup: "./tests/support/global-setup.js",
  },
});
