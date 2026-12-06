import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  CANVAS_BASE_URL: z
    .string({ required_error: 'CANVAS_BASE_URL is required' })
    .url('CANVAS_BASE_URL must be a full URL, e.g. https://canvas.instructure.com')
    .transform((url) => url.replace(/\/+$/, '')),
  CANVAS_ACCESS_TOKEN: z.string().min(1, 'CANVAS_ACCESS_TOKEN is required'),
  DISCORD_BOT_TOKEN: z.string().min(1, 'DISCORD_BOT_TOKEN is required'),
  DISCORD_CLIENT_ID: z.string().min(1, 'DISCORD_CLIENT_ID is required'),
  DISCORD_GUILD_ID: z.string().optional().default(''),
  DISCORD_CHANNEL_ID: z.string().min(1, 'DISCORD_CHANNEL_ID is required'),
  DISCORD_GRADES_CHANNEL_ID: z.string().optional().default(''),
  DISCORD_GRADES_DM_USER_ID: z.string().optional().default(''),
  POLL_INTERVAL_SECONDS: z.coerce.number().int().min(30).default(180),
  DEADLINE_REMINDER_HOURS: z
    .string()
    .default('24,6')
    .transform((val) =>
      val
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => !Number.isNaN(n) && n > 0)
        .sort((a, b) => b - a)
    ),
  COURSE_IGNORE_REGEX: z.string().optional().default(''),
  DB_PATH: z.string().default('./data/canvas.db'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
});

export type AppConfig = z.infer<typeof envSchema>;

let cachedConfig: AppConfig | null = null;

export function getConfig(): AppConfig {
  if (!cachedConfig) {
    const parsed = envSchema.safeParse(process.env);
    if (!parsed.success) {
      const issues = parsed.error.issues
        .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
        .join('\n');
      throw new Error(`Invalid environment configuration:\n${issues}`);
    }
    cachedConfig = parsed.data;
  }
  return cachedConfig;
}
