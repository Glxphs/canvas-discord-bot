import { CanvasClient } from './canvas/client';
import { getConfig } from './config';
import { StateDatabase } from './db/database';
import { CanvasDiscordBot } from './discord/bot';
import { CanvasPoller } from './monitors';
import { logger } from './utils/logger';

async function main(): Promise<void> {
  const config = getConfig();
  logger.info(
    {
      canvasBaseUrl: config.CANVAS_BASE_URL,
      pollIntervalSeconds: config.POLL_INTERVAL_SECONDS,
      dbPath: config.DB_PATH,
    },
    'Starting Canvas Discord Bot'
  );

  const db = new StateDatabase(config.DB_PATH);
  const canvasClient = new CanvasClient(
    config.CANVAS_BASE_URL,
    config.CANVAS_ACCESS_TOKEN
  );
  const poller = new CanvasPoller(
    canvasClient,
    db,
    config.DEADLINE_REMINDER_HOURS,
    config.COURSE_IGNORE_REGEX
  );
  const bot = new CanvasDiscordBot(config, db, canvasClient, poller);

  await bot.start();

  // Run initial baseline sync immediately upon startup
  await bot.pollAndDispatch();

  // Schedule recurring 24/7 polling loop
  const intervalMs = config.POLL_INTERVAL_SECONDS * 1000;
  const timer = setInterval(() => {
    bot.pollAndDispatch().catch((err) => {
      logger.error({ err }, 'Unhandled error in scheduled poll loop');
    });
  }, intervalMs);

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down gracefully...');
    clearInterval(timer);
    await bot.stop();
    db.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.fatal({ err }, 'Fatal error during startup');
  process.exit(1);
});
