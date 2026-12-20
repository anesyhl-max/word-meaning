import typescript from "@rollup/plugin-typescript";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const dir = dirname(fileURLToPath(import.meta.url));
export default {
  input: join(dir, "src", "index.ts"),
  output: { file: join(dir, "dist", "main.js"), format: "cjs", exports: "named" },
  plugins: [typescript({ tsconfig: join(dir, "tsconfig.json") })],
};
