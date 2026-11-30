import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
export default defineConfig([
  ...nextVitals, ...nextTs,
  { files: ["src/**/*.{ts,tsx}"], ignores: ["src/infrastructure/db/repositories/**"], rules: {
    "no-restricted-syntax": ["error", { selector: "CallExpression[callee.type='MemberExpression'][callee.property.name='collection']", message: "Raw collection access belongs in tenant-scoped or narrow bootstrap repositories." }],
  } },
  { files: ["src/**/domain/**/*.{ts,tsx}"], rules: { "no-restricted-imports": ["error", { patterns: ["mongodb", "next", "next/*", "react", "@clerk/*", "mcp-handler", "@modelcontextprotocol/*", "@/infrastructure/*"] }] } },
  globalIgnores([".next/**", "next-env.d.ts", "clerk-nextjs/**"]),
]);
