import "dotenv/config";
import { z } from "zod";

const configSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  MCP_PATH: z.string().startsWith("/").default("/mcp"),
  PUBLIC_BASE_URL: z.string().url().optional(),
  CONNECTOR_BEARER_TOKEN: z.string().min(24).optional(),
  TAOBAO_PROVIDER: z.enum(["mock", "playwright"]).default("mock"),
  BROWSER_HEADLESS: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .default("true"),
  BROWSER_DATA_DIR: z.string().min(1).default("./playwright-data"),
  BROWSER_EXECUTABLE_PATH: z.string().min(1).optional(),
  BROWSER_SESSION_TTL_MINUTES: z.coerce.number().int().min(5).max(1440).default(60),
});

export type AppConfig = z.infer<typeof configSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const normalized = {
    ...env,
    PUBLIC_BASE_URL: env.PUBLIC_BASE_URL || undefined,
    CONNECTOR_BEARER_TOKEN: env.CONNECTOR_BEARER_TOKEN || undefined,
    BROWSER_EXECUTABLE_PATH: env.BROWSER_EXECUTABLE_PATH || undefined,
  };
  return configSchema.parse(normalized);
}
