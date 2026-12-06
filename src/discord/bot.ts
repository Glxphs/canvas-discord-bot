import {
  Client,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  SendableChannels,
} from 'discord.js';
import { CanvasClient } from '../canvas/client';
import { AppConfig } from '../config';
import { StateDatabase } from '../db/database';
import { CanvasPoller } from '../monitors';
import { logger } from '../utils/logger';
import {
  handleAutocomplete,
  handleSlashCommand,
  registerSlashCommands,
} from './commands';

export class CanvasDiscordBot {
  public readonly client: Client;
  private readonly config: AppConfig;
  private readonly db: StateDatabase;
  private readonly canvasClient: CanvasClient;
  private readonly poller: CanvasPoller;

  constructor(
    config: AppConfig,
    db: StateDatabase,
    canvasClient: CanvasClient,
    poller: CanvasPoller
  ) {
    this.config = config;
    this.db = db;
    this.canvasClient = canvasClient;
    this.poller = poller;

    this.client = new Client({
      intents: [GatewayIntentBits.Guilds, GatewayIntentBits.DirectMessages],
    });

    this.setupListeners();
  }

  private setupListeners(): void {
    this.client.once(Events.ClientReady, (readyClient) => {
      logger.info(
        { user: readyClient.user.tag },
        'Discord Bot connected and ready'
      );
    });

    this.client.on(Events.InteractionCreate, async (interaction) => {
      if (interaction.isAutocomplete()) {
        try {
          await handleAutocomplete(interaction, this.db);
        } catch (err) {
          logger.error({ err }, 'Error handling autocomplete interaction');
        }
        return;
      }

      if (!interaction.isChatInputCommand()) return;
      try {
        await handleSlashCommand(interaction, {
          config: this.config,
          db: this.db,
          client: this.canvasClient,
          poller: this.poller,
          dispatchPollResults: () => this.pollAndDispatch(),
        });
      } catch (err) {
        logger.error(
          { err, command: interaction.commandName },
          'Error handling slash command'
        );
      }
    });
  }

  public async start(): Promise<void> {
    await registerSlashCommands(this.config);
    await this.client.login(this.config.DISCORD_BOT_TOKEN);
  }

  private async resolveChannel(channelId: string): Promise<SendableChannels | null> {
    try {
      const ch = await this.client.channels.fetch(channelId);
      if (ch && ch.isSendable()) {
        return ch;
      }
    } catch (err) {
      logger.error({ err, channelId }, 'Failed to fetch Discord channel');
    }
    return null;
  }

  public async sendCourseEmbeds(embeds: EmbedBuilder[]): Promise<number> {
    if (embeds.length === 0) return 0;
    const channel = await this.resolveChannel(this.config.DISCORD_CHANNEL_ID);
    if (!channel) return 0;

    let sent = 0;
    for (const embed of embeds) {
      try {
        await channel.send({ embeds: [embed] });
        sent++;
      } catch (err) {
        logger.error({ err }, 'Failed to send course update embed');
      }
    }
    return sent;
  }

  public async sendGradeEmbeds(embeds: EmbedBuilder[]): Promise<number> {
    if (embeds.length === 0) return 0;

    // Priority 1: Dedicated Private Grades Channel
    if (this.config.DISCORD_GRADES_CHANNEL_ID) {
      const ch = await this.resolveChannel(this.config.DISCORD_GRADES_CHANNEL_ID);
      if (ch) {
        let sent = 0;
        for (const embed of embeds) {
          await ch.send({ embeds: [embed] });
          sent++;
        }
        return sent;
      }
    }

    // Priority 2: Direct Message to User
    if (this.config.DISCORD_GRADES_DM_USER_ID) {
      try {
        const user = await this.client.users.fetch(
          this.config.DISCORD_GRADES_DM_USER_ID
        );
        let sent = 0;
        for (const embed of embeds) {
          await user.send({ embeds: [embed] });
          sent++;
        }
        return sent;
      } catch (err) {
        logger.error(
          { err, userId: this.config.DISCORD_GRADES_DM_USER_ID },
          'Failed to send grade DM; falling back to primary channel'
        );
      }
    }

    // Priority 3: Fallback to Primary Channel
    return this.sendCourseEmbeds(embeds);
  }

  public async pollAndDispatch(): Promise<{
    sentCourse: number;
    sentGrade: number;
  }> {
    const result = await this.poller.runPollCycle();
    const sentCourse = await this.sendCourseEmbeds(result.courseEmbeds);
    const sentGrade = await this.sendGradeEmbeds(result.gradeEmbeds);

    if (sentCourse > 0 || sentGrade > 0) {
      logger.info(
        { sentCourse, sentGrade, polledCourses: result.polledCourseCount },
        'Dispatched Canvas notifications to Discord'
      );
    } else {
      logger.debug(
        { polledCourses: result.polledCourseCount },
        'Poll cycle completed; no new changes'
      );
    }

    return { sentCourse, sentGrade };
  }

  public async stop(): Promise<void> {
    await this.client.destroy();
  }
}
