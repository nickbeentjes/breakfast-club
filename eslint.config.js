import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["build/", "node_modules/", "chatbot-worker/", "remember-bot/"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["src/**/*.ts", "scripts/**/*.ts"],
    rules: {
      // The MCP server talks JSON-RPC over stdout, so anything else written to
      // stdout corrupts the protocol stream. All logging goes to stderr.
      "no-console": ["error", { allow: ["error"] }],
    },
  }
);
