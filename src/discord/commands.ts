import {
  AutocompleteInteraction,
  ChatInputCommandInteraction,
  EmbedBuilder,
  MessageFlags,
  REST,
  Routes,
  SlashCommandBuilder,
} from 'discord.js';
import { CanvasClient } from '../canvas/client';
import { CanvasScoreStatistics } from '../canvas/types';
import { AppConfig } from '../config';
import {
  StateDatabase,
  StoredAnnouncement,
  StoredAssignment,
  StoredFile,
  StoredSubmission,
} from '../db/database';
import { CanvasPoller } from '../monitors';
import { formatDiscordTimestamp, truncateText } from '../utils/formatters';
import { logger } from '../utils/logger';
import { buildDetailedStatEmbed, CANVAS_COLORS } from './embeds';

export const slashCommandsData = [
  new SlashCommandBuilder()
    .setName('status')
    .setDescription('View bot uptime, polling status, and API rate quota'),

  new SlashCommandBuilder()
    .setName('check')
    .setDescription('Force an immediate poll of courses right now'),

  new SlashCommandBuilder()
    .setName('courses')
    .setDescription('List all discovered courses and their monitoring status'),

  new SlashCommandBuilder()
    .setName('deadlines')
    .setDescription('Show upcoming assignment and quiz deadlines')
    .addIntegerOption((opt) =>
      opt
        .setName('days')
        .setDescription('Lookahead window in days (default: 14)')
        .setRequired(false)
        .setMinValue(1)
        .setMaxValue(90)
    ),

  new SlashCommandBuilder()
    .setName('grades')
    .setDescription('Privately view your recorded assignment grades and class statistics')
    .addStringOption((opt) =>
      opt
        .setName('course')
        .setDescription('Filter by course code (e.g. ELEC3300)')
        .setRequired(false)
    ),

  new SlashCommandBuilder()
    .setName('stat')
    .setDescription(
      'Check Upper/Lower Quartile, Median, Mean, High, Low & calculate statistics for your score'
    )
    .addStringOption((opt) =>
      opt
        .setName('item')
        .setDescription('Assignment name or ID (select from autocomplete or type keywords)')
        .setRequired(true)
        .setAutocomplete(true)
    )
    .addNumberOption((opt) =>
      opt
        .setName('custom_score')
        .setDescription('Optional: test a hypothetical score instead of your recorded score')
        .setRequired(false)
    ),

  new SlashCommandBuilder()
    .setName('recent')
    .setDescription('Show recently uploaded files and announcements')
    .addStringOption((opt) =>
      opt
        .setName('course')
        .setDescription('Filter by course code (e.g. ELEC3300)')
        .setRequired(false)
    ),

  new SlashCommandBuilder()
    .setName('mute')
    .setDescription('Mute or unmute notifications for a specific course')
    .addStringOption((opt) =>
      opt
        .setName('course')
        .setDescription('Course code or ID (e.g. ELEC3300)')
        .setRequired(true)
    )
    .addBooleanOption((opt) =>
      opt
        .setName('muted')
        .setDescription('True to mute, False to unmute (default: true)')
        .setRequired(false)
    ),
].map((cmd) => cmd.toJSON());

export async function registerSlashCommands(config: AppConfig): Promise<void> {
  const rest = new REST({ version: '10' }).setToken(config.DISCORD_BOT_TOKEN);
  try {
    if (config.DISCORD_GUILD_ID) {
      await rest.put(
        Routes.applicationGuildCommands(
          config.DISCORD_CLIENT_ID,
          config.DISCORD_GUILD_ID
        ),
        { body: slashCommandsData }
      );
      logger.info(
        { guildId: config.DISCORD_GUILD_ID },
        'Registered Discord guild slash commands'
      );
    } else {
      await rest.put(Routes.applicationCommands(config.DISCORD_CLIENT_ID), {
        body: slashCommandsData,
      });
      logger.info('Registered global Discord slash commands');
    }
  } catch (err) {
    logger.error({ err }, 'Failed to register Discord slash commands');
  }
}

export async function handleAutocomplete(
  interaction: AutocompleteInteraction,
  db: StateDatabase
): Promise<void> {
  if (interaction.commandName !== 'stat') return;

  const focused = interaction.options.getFocused().trim();
  const rows = db.db
    .prepare(
      `SELECT a.id, a.name, a.points_possible, c.short_name, s.score
       FROM assignments a
       JOIN courses c ON c.id = a.course_id
       LEFT JOIN submissions s ON s.assignment_id = a.id
       WHERE (? = '' OR a.name LIKE ? OR c.short_name LIKE ?)
       ORDER BY (s.score IS NOT NULL) DESC, a.updated_at DESC
       LIMIT 25`
    )
    .all(focused, `%${focused}%`, `%${focused}%`) as Array<{
    id: number;
    name: string;
    points_possible: number | null;
    short_name: string;
    score: number | null;
  }>;

  const choices = rows.map((r) => {
    const scoreTag =
      r.score !== null
        ? ` [${r.score}${r.points_possible ? `/${r.points_possible}` : ''}]`
        : '';
    const label = truncateText(`${r.short_name} — ${r.name}${scoreTag}`, 100);
    return {
      name: label,
      value: String(r.id),
    };
  });

  await interaction.respond(choices);
}

export async function handleSlashCommand(
  interaction: ChatInputCommandInteraction,
  deps: {
    config: AppConfig;
    db: StateDatabase;
    client: CanvasClient;
    poller: CanvasPoller;
    dispatchPollResults: () => Promise<{ sentCourse: number; sentGrade: number }>;
  }
): Promise<void> {
  const { config, db, client, poller, dispatchPollResults } = deps;
  const { commandName } = interaction;

  if (commandName === 'status') {
    const courses = db.getAllCourses();
    const activeCount = courses.filter((c) => !c.muted).length;
    const mutedCount = courses.length - activeCount;
    const uptimeSec = Math.floor(process.uptime());
    const hours = Math.floor(uptimeSec / 3600);
    const mins = Math.floor((uptimeSec % 3600) / 60);

    const lastPollStr = poller.lastPollAt
      ? formatDiscordTimestamp(poller.lastPollAt.toISOString())
      : 'Running initial sync...';

    const rateStr =
      client.lastRateLimitRemaining !== null
        ? `${client.lastRateLimitRemaining.toFixed(1)} remaining`
        : 'N/A';

    const embed = new EmbedBuilder()
      .setColor(CANVAS_COLORS.BLUE)
      .setTitle('Canvas Bot Status')
      .setDescription(
        [
          `**Canvas Instance**: \`${config.CANVAS_BASE_URL}\``,
          `**Active Courses**: \`${activeCount}\` (${mutedCount} muted)`,
          `**Poll Interval**: Every \`${config.POLL_INTERVAL_SECONDS}s\``,
          `**Last Poll**: ${lastPollStr}`,
          `**API Quota**: \`${rateStr}\``,
          `**Bot Uptime**: \`${hours}h ${mins}m\``,
        ].join('\n')
      );

    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    return;
  }

  if (commandName === 'check') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const { sentCourse, sentGrade } = await dispatchPollResults();
    await interaction.editReply(
      `✅ Poll complete! Dispatched **${sentCourse}** course embed(s) and **${sentGrade}** grade update(s).`
    );
    return;
  }

  if (commandName === 'courses') {
    const courses = db.getAllCourses();
    if (courses.length === 0) {
      await interaction.reply({
        content: 'No courses discovered yet. Run `/check` to trigger a sync.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const lines = courses.map((c) => {
      const status = c.muted ? '🔇 Muted' : '🟢 Active';
      const flags: string[] = [];
      if (c.files_restricted) flags.push('files-via-modules');
      if (c.pages_restricted) flags.push('no-pages');
      const flagStr = flags.length > 0 ? ` *(${flags.join(', ')})*` : '';
      return `• **${c.short_name}** (\`${c.id}\`) — ${status}${flagStr}\n  *${truncateText(c.name, 75)}*`;
    });

    const embed = new EmbedBuilder()
      .setColor(CANVAS_COLORS.RED)
      .setTitle('Monitored Courses')
      .setDescription(truncateText(lines.join('\n\n'), 4000));

    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    return;
  }

  if (commandName === 'deadlines') {
    const days = interaction.options.getInteger('days') ?? 14;
    const nowIso = new Date().toISOString();
    const maxIso = new Date(Date.now() + days * 86400 * 1000).toISOString();

    const rows = db.db
      .prepare(
        `SELECT a.*, c.short_name, s.workflow_state, s.score
         FROM assignments a
         JOIN courses c ON c.id = a.course_id
         LEFT JOIN submissions s ON s.assignment_id = a.id
         WHERE c.muted = 0
           AND a.due_at IS NOT NULL
           AND a.due_at >= ?
           AND a.due_at <= ?
         ORDER BY a.due_at ASC
         LIMIT 25`
      )
      .all(nowIso, maxIso) as Array<
      StoredAssignment & {
        short_name: string;
        workflow_state: string | null;
        score: number | null;
      }
    >;

    if (rows.length === 0) {
      await interaction.reply({
        content: `🎉 No upcoming deadlines in the next **${days}** days!`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const lines = rows.map((r) => {
      const subBadge =
        r.workflow_state === 'submitted' || r.workflow_state === 'graded'
          ? '✅ Submitted'
          : '⏳ Pending';
      return `• **${r.short_name}** — **[${r.name}](${r.html_url})**\n  Due: ${formatDiscordTimestamp(r.due_at)} • ${subBadge}`;
    });

    const embed = new EmbedBuilder()
      .setColor(CANVAS_COLORS.ORANGE)
      .setTitle(`Upcoming Deadlines (Next ${days} Days)`)
      .setDescription(truncateText(lines.join('\n\n'), 4000));

    await interaction.reply({ embeds: [embed] });
    return;
  }

  if (commandName === 'grades') {
    const courseQuery = (interaction.options.getString('course') || '').trim();
    const rows = db.db
      .prepare(
        `SELECT s.*, a.name AS assignment_name, a.points_possible, a.html_url, c.short_name
         FROM submissions s
         JOIN assignments a ON a.id = s.assignment_id
         JOIN courses c ON c.id = s.course_id
         WHERE (s.score IS NOT NULL OR s.grade IS NOT NULL)
           AND (? = '' OR c.short_name LIKE ? OR c.name LIKE ?)
         ORDER BY s.graded_at DESC, a.updated_at DESC
         LIMIT 20`
      )
      .all(courseQuery, `%${courseQuery}%`, `%${courseQuery}%`) as Array<
      StoredSubmission & {
        assignment_name: string;
        points_possible: number | null;
        html_url: string;
        short_name: string;
      }
    >;

    if (rows.length === 0) {
      await interaction.reply({
        content: courseQuery
          ? `No graded assignments found matching \`${courseQuery}\`.`
          : 'No graded assignments recorded yet.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const lines = rows.map((r) => {
      const pts =
        r.score !== null && r.points_possible
          ? `${r.score} / ${r.points_possible}`
          : r.score ?? r.grade ?? 'N/A';
      let statsLine = '';
      if (r.stats_json) {
        try {
          const st = JSON.parse(r.stats_json) as CanvasScoreStatistics;
          const qStr =
            st.lower_q !== undefined && st.upper_q !== undefined
              ? `, Q1: ${st.lower_q}, Q3: ${st.upper_q}`
              : '';
          statsLine = ` *(Mean: ${st.mean.toFixed(1)}${qStr}, High: ${st.max}, Low: ${st.min})*`;
        } catch {
          // ignore
        }
      }
      return `• **${r.short_name}** — [${r.assignment_name}](${r.html_url}): \`${pts}\`${statsLine}`;
    });

    const embed = new EmbedBuilder()
      .setColor(CANVAS_COLORS.GREEN)
      .setTitle(
        courseQuery ? `Grades — ${courseQuery.toUpperCase()}` : 'Recent Graded Assignments'
      )
      .setDescription(truncateText(lines.join('\n'), 4000));

    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    return;
  }

  if (commandName === 'stat') {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const itemQuery = interaction.options.getString('item', true).trim();
    const customScore = interaction.options.getNumber('custom_score');

    const row = db.db
      .prepare(
        `SELECT a.id AS assignment_id, a.course_id, a.name AS assignment_name,
                a.points_possible, a.html_url, c.short_name,
                s.score, s.stats_json
         FROM assignments a
         JOIN courses c ON c.id = a.course_id
         LEFT JOIN submissions s ON s.assignment_id = a.id
         WHERE CAST(a.id AS TEXT) = ?
            OR LOWER(a.name) LIKE LOWER(?)
            OR LOWER(c.short_name || ' ' || a.name) LIKE LOWER(?)
         ORDER BY (s.score IS NOT NULL) DESC, a.updated_at DESC
         LIMIT 1`
      )
      .get(itemQuery, `%${itemQuery}%`, `%${itemQuery}%`) as
      | {
          assignment_id: number;
          course_id: number;
          assignment_name: string;
          points_possible: number | null;
          html_url: string;
          short_name: string;
          score: number | null;
          stats_json: string | null;
        }
      | undefined;

    if (!row) {
      await interaction.editReply(
        `Could not find an assignment matching \`${itemQuery}\`. Try selecting from the autocomplete list.`
      );
      return;
    }

    let score = customScore ?? row.score;
    let pointsPossible = row.points_possible;
    let stats: CanvasScoreStatistics | undefined = row.stats_json
      ? (JSON.parse(row.stats_json) as CanvasScoreStatistics)
      : undefined;

    // Fetch live from Canvas API to ensure we have the latest score & quartile statistics
    try {
      const liveAssignment = await client.getCourseAssignmentById(
        row.course_id,
        row.assignment_id
      );
      if (liveAssignment.points_possible !== undefined) {
        pointsPossible = liveAssignment.points_possible;
      }
      if (
        customScore === null &&
        liveAssignment.submission?.score !== undefined &&
        liveAssignment.submission?.score !== null
      ) {
        score = liveAssignment.submission.score;
      }
      if (liveAssignment.score_statistics) {
        stats = liveAssignment.score_statistics;
        db.db
          .prepare('UPDATE submissions SET stats_json = ? WHERE assignment_id = ?')
          .run(JSON.stringify(stats), row.assignment_id);
      }
    } catch {
      // Fallback to cached SQLite values if offline or restricted
    }

    if (score === null || score === undefined) {
      await interaction.editReply(
        `No score recorded yet for **${row.short_name} — ${row.assignment_name}**. (Tip: You can pass \`custom_score\` to simulate a score if class statistics are published.)`
      );
      return;
    }

    if (!stats) {
      await interaction.editReply(
        `Your score on **${row.short_name} — ${row.assignment_name}** is \`${score}${
          pointsPossible ? ` / ${pointsPossible}` : ''
        }\`, but the instructor has not enabled/released class score statistics (\`score_statistics\`) on Canvas for this item.`
      );
      return;
    }

    const embed = buildDetailedStatEmbed({
      courseShortName: row.short_name,
      assignmentName: row.assignment_name,
      htmlUrl: row.html_url,
      score,
      pointsPossible,
      stats,
    });

    await interaction.editReply({ embeds: [embed] });
    return;
  }

  if (commandName === 'recent') {
    const courseQuery = (interaction.options.getString('course') || '').trim();
    const files = db.db
      .prepare(
        `SELECT f.*, c.short_name
         FROM files f
         JOIN courses c ON c.id = f.course_id
         WHERE (? = '' OR c.short_name LIKE ? OR c.name LIKE ?)
         ORDER BY f.updated_at DESC
         LIMIT 10`
      )
      .all(courseQuery, `%${courseQuery}%`, `%${courseQuery}%`) as Array<
      StoredFile & { short_name: string }
    >;

    const announcements = db.db
      .prepare(
        `SELECT an.*, c.short_name
         FROM announcements an
         JOIN courses c ON c.id = an.course_id
         WHERE (? = '' OR c.short_name LIKE ? OR c.name LIKE ?)
         ORDER BY an.posted_at DESC
         LIMIT 5`
      )
      .all(courseQuery, `%${courseQuery}%`, `%${courseQuery}%`) as Array<
      StoredAnnouncement & { short_name: string }
    >;

    const sections: string[] = [];
    if (files.length > 0) {
      sections.push(
        '**Recent Files**:\n' +
          files
            .map(
              (f) =>
                `• **${f.short_name}**: [\`${f.full_path}\`](${f.url})`
            )
            .join('\n')
      );
    }
    if (announcements.length > 0) {
      sections.push(
        '**Recent Announcements**:\n' +
          announcements
            .map(
              (a) =>
                `• **${a.short_name}**: [${a.title}](${a.html_url}) (${formatDiscordTimestamp(a.posted_at)})`
            )
            .join('\n')
      );
    }

    const embed = new EmbedBuilder()
      .setColor(CANVAS_COLORS.RED)
      .setTitle('Recent Course Activity')
      .setDescription(
        sections.length > 0
          ? truncateText(sections.join('\n\n'), 4000)
          : 'No recent files or announcements found.'
      );

    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    return;
  }

  if (commandName === 'mute') {
    const query = interaction.options.getString('course', true).trim();
    const muted = interaction.options.getBoolean('muted') ?? true;

    const course = db.db
      .prepare(
        `SELECT * FROM courses
         WHERE CAST(id AS TEXT) = ?
            OR LOWER(short_name) LIKE LOWER(?)
            OR LOWER(name) LIKE LOWER(?)
         LIMIT 1`
      )
      .get(query, `%${query}%`, `%${query}%`) as
      | { id: number; short_name: string; name: string }
      | undefined;

    if (!course) {
      await interaction.reply({
        content: `Could not find a course matching \`${query}\`. Use \`/courses\` to see all courses.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    db.setCourseMuted(course.id, muted);
    await interaction.reply({
      content: muted
        ? `🔇 Muted notifications for **${course.short_name}** (*${course.name}*).`
        : `🔔 Unmuted notifications for **${course.short_name}** (*${course.name}*).`,
      flags: MessageFlags.Ephemeral,
    });
  }
}
