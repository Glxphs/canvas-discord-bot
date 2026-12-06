import { EmbedBuilder } from 'discord.js';
import { CanvasAttachment, CanvasScoreStatistics } from '../canvas/types';
import { StoredCourse } from '../db/database';
import {
  formatBytes,
  formatDiscordTimestamp,
  htmlToDiscordMarkdown,
  truncateText,
} from '../utils/formatters';
import {
  analyzeScoreStatistics,
  formatSignedDiff,
} from '../utils/statistics';

export const CANVAS_COLORS = {
  RED: 0xe13f2b, // Official Canvas Instructure Red (matches reference screenshot)
  BLUE: 0x3498db, // Announcements / Info
  GREEN: 0x2ecc71, // Grades & Feedback
  ORANGE: 0xf39c12, // Deadline Reminders & Due Date Changes
  PURPLE: 0x9b59b6, // Pages & Quizzes
} as const;

export interface FileChangeItem {
  id: number;
  displayName: string;
  fullPath: string;
  size: number;
  url: string;
  isUpdated?: boolean;
}

export interface ModuleItemChange {
  id: number;
  moduleName: string;
  title: string;
  type: string;
  htmlUrl: string;
}

export interface AssignmentChangeEvent {
  type: 'created' | 'due_changed' | 'updated';
  id: number;
  name: string;
  dueAt: string | null;
  oldDueAt?: string | null;
  pointsPossible: number | null;
  descriptionHtml?: string | null;
  htmlUrl: string;
}

export interface DeadlineReminderEvent {
  assignmentId: number;
  name: string;
  dueAt: string;
  reminderHours: number;
  pointsPossible: number | null;
  htmlUrl: string;
}

export interface GradeChangeEvent {
  assignmentId: number;
  assignmentName: string;
  htmlUrl: string;
  score: number | null;
  oldScore: number | null;
  grade: string | null;
  oldGrade: string | null;
  pointsPossible: number | null;
  statistics?: CanvasScoreStatistics;
  newComments?: Array<{
    authorName: string;
    comment: string;
    createdAt: string;
  }>;
}

export interface CourseOverallGradeEvent {
  currentScore: number | null;
  oldScore: number | null;
  currentGrade: string | null;
}

export interface AnnouncementEvent {
  id: number;
  title: string;
  messageHtml: string | null;
  authorName?: string;
  postedAt: string;
  htmlUrl: string;
  attachments?: CanvasAttachment[];
}

export interface PageChangeEvent {
  pageId: string;
  title: string;
  htmlUrl: string;
  isNew: boolean;
}

export interface QuizChangeEvent {
  id: number;
  title: string;
  dueAt: string | null;
  oldDueAt?: string | null;
  pointsPossible: number | null;
  htmlUrl: string;
  isNew: boolean;
}

/**
 * Builds the exact embed layout shown in the user's reference screenshot:
 * Title: "ELEC3300 (L1) Files"
 * Description:
 * 3 new file(s)
 *
 * `course files/Lecture Notes/ELEC3300 - Self-Proposed Project.pdf`,
 * `course files/Lecture Notes/ELEC3300_08-ADC-Motor Interface.pdf`,
 * `course files/Lecture Notes/ELEC3300_07-Timer.pdf`
 */
export function buildFilesEmbed(
  course: StoredCourse,
  baseUrl: string,
  files: FileChangeItem[],
  changeLabel: 'new' | 'updated' = 'new'
): EmbedBuilder {
  const pathList = files.map((f) => `\`${f.fullPath}\``).join(',\n');
  const header = `${files.length} ${changeLabel} file(s)\n\n`;
  const description = truncateText(`${header}${pathList}`, 4000);

  return new EmbedBuilder()
    .setColor(CANVAS_COLORS.RED)
    .setTitle(`${course.short_name} Files`)
    .setURL(`${baseUrl}/courses/${course.id}/files`)
    .setDescription(description);
}

/**
 * Builds a batched embed when new Module Items or Modules are published in a course.
 */
export function buildModuleItemsEmbed(
  course: StoredCourse,
  baseUrl: string,
  items: ModuleItemChange[]
): EmbedBuilder {
  const lines = items
    .map((item) => {
      const itemLabel = `\`${item.moduleName} / ${item.title}\` (${item.type})`;
      return item.htmlUrl ? `${itemLabel} — [View](${item.htmlUrl})` : itemLabel;
    })
    .join(',\n');

  const description = truncateText(
    `${items.length} new module item(s)\n\n${lines}`,
    4000
  );

  return new EmbedBuilder()
    .setColor(CANVAS_COLORS.RED)
    .setTitle(`${course.short_name} Modules`)
    .setURL(`${baseUrl}/courses/${course.id}/modules`)
    .setDescription(description);
}

/**
 * Builds an embed for new or updated Assignments.
 */
export function buildAssignmentEmbed(
  course: StoredCourse,
  event: AssignmentChangeEvent
): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(
      event.type === 'due_changed' ? CANVAS_COLORS.ORANGE : CANVAS_COLORS.RED
    )
    .setTitle(`${course.short_name} Assignments`)
    .setURL(event.htmlUrl);

  const lines: string[] = [];
  if (event.type === 'created') {
    lines.push(`New assignment: **[${event.name}](${event.htmlUrl})**`);
  } else if (event.type === 'due_changed') {
    lines.push(`Due date updated: **[${event.name}](${event.htmlUrl})**`);
    lines.push(`**Previous Due**: ${formatDiscordTimestamp(event.oldDueAt)}`);
  } else {
    lines.push(`Assignment updated: **[${event.name}](${event.htmlUrl})**`);
  }

  lines.push(`**Due**: ${formatDiscordTimestamp(event.dueAt)}`);
  if (event.pointsPossible !== null && event.pointsPossible !== undefined) {
    lines.push(`**Points**: \`${event.pointsPossible}\``);
  }

  if (event.descriptionHtml && event.type === 'created') {
    const md = htmlToDiscordMarkdown(event.descriptionHtml, 900);
    if (md) {
      lines.push(`\n${md}`);
    }
  }

  embed.setDescription(truncateText(lines.join('\n'), 4000));
  return embed;
}

/**
 * Builds an embed for an upcoming assignment deadline reminder.
 */
export function buildDeadlineReminderEmbed(
  course: StoredCourse,
  event: DeadlineReminderEvent
): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(CANVAS_COLORS.ORANGE)
    .setTitle(`${course.short_name} Deadline Reminder`)
    .setURL(event.htmlUrl)
    .setDescription(
      [
        `⏰ **[${event.name}](${event.htmlUrl})** is due in less than **${event.reminderHours} hour(s)**!`,
        `**Due**: ${formatDiscordTimestamp(event.dueAt)}`,
        event.pointsPossible !== null ? `**Points**: \`${event.pointsPossible}\`` : '',
      ]
        .filter(Boolean)
        .join('\n')
    );
}

/**
 * Builds a private Grade / Submission Comment update embed.
 */
export function buildGradeEmbed(
  course: StoredCourse,
  event: GradeChangeEvent
): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(CANVAS_COLORS.GREEN)
    .setTitle(`${course.short_name} Grades`)
    .setURL(event.htmlUrl);

  const lines: string[] = [
    `**Assignment**: **[${event.assignmentName}](${event.htmlUrl})**`,
  ];

  if (event.score !== null && event.score !== event.oldScore) {
    const maxStr =
      event.pointsPossible !== null && event.pointsPossible > 0
        ? ` / ${event.pointsPossible} (${((event.score / event.pointsPossible) * 100).toFixed(1)}%)`
        : '';
    const prevStr =
      event.oldScore !== null ? ` *(was \`${event.oldScore}\`)*` : '';
    lines.push(`**Score**: \`${event.score}${maxStr}\`${prevStr}`);
  } else if (event.grade && event.grade !== event.oldGrade) {
    lines.push(`**Grade**: \`${event.grade}\``);
  }

  if (event.statistics) {
    const s = event.statistics;
    const statsParts = [
      `Mean: \`${s.mean.toFixed(2)}\``,
      s.median !== undefined ? `Median: \`${s.median.toFixed(2)}\`` : null,
      s.upper_q !== undefined ? `Upper Q (Q3): \`${s.upper_q}\`` : null,
      s.lower_q !== undefined ? `Lower Q (Q1): \`${s.lower_q}\`` : null,
      `High: \`${s.max}\``,
      `Low: \`${s.min}\``,
    ].filter(Boolean);
    lines.push(`**Class Statistics**: ${statsParts.join(' • ')}`);

    if (event.score !== null) {
      const analysis = analyzeScoreStatistics(
        event.score,
        event.pointsPossible,
        s
      );
      lines.push(
        `**Your Standing**: ${analysis.quartileBracket} (\`${formatSignedDiff(analysis.diffFromMean)}\` vs Mean, ~\`P${analysis.interpolatedPercentile.toFixed(0)}\`)`
      );
      lines.push(`\`${analysis.distributionBar}\``);
    }
  }

  if (event.newComments && event.newComments.length > 0) {
    lines.push('\n**New Instructor/TA Feedback**:');
    for (const c of event.newComments) {
      lines.push(`> **${c.authorName}**: ${truncateText(c.comment, 500)}`);
    }
  }

  embed.setDescription(truncateText(lines.join('\n'), 4000));
  return embed;
}

/**
 * Builds an embed for a new Course Announcement.
 */
export function buildAnnouncementEmbed(
  course: StoredCourse,
  event: AnnouncementEvent
): EmbedBuilder {
  const bodyMd = htmlToDiscordMarkdown(event.messageHtml, 2000);
  const lines: string[] = [`**[${event.title}](${event.htmlUrl})**`];

  if (event.authorName) {
    lines.push(`*Posted by ${event.authorName}*`);
  }

  if (bodyMd) {
    lines.push(`\n${bodyMd}`);
  }

  if (event.attachments && event.attachments.length > 0) {
    const attLinks = event.attachments
      .map(
        (a) =>
          `📎 [${a.display_name}](${a.url})${a.size ? ` (${formatBytes(a.size)})` : ''}`
      )
      .join('\n');
    lines.push(`\n**Attachments**:\n${attLinks}`);
  }

  return new EmbedBuilder()
    .setColor(CANVAS_COLORS.BLUE)
    .setTitle(`${course.short_name} Announcement`)
    .setURL(event.htmlUrl)
    .setDescription(truncateText(lines.join('\n'), 4000))
    .setTimestamp(new Date(event.postedAt));
}

/**
 * Builds a batched embed for new or edited Course Wiki Pages.
 */
export function buildPagesEmbed(
  course: StoredCourse,
  baseUrl: string,
  pages: PageChangeEvent[]
): EmbedBuilder {
  const newCount = pages.filter((p) => p.isNew).length;
  const updatedCount = pages.length - newCount;

  const headerParts: string[] = [];
  if (newCount > 0) headerParts.push(`${newCount} new page(s)`);
  if (updatedCount > 0) headerParts.push(`${updatedCount} updated page(s)`);

  const list = pages
    .map(
      (p) =>
        `\`${p.title}\` (${p.isNew ? 'new' : 'edited'}) — [Open](${p.htmlUrl})`
    )
    .join(',\n');

  return new EmbedBuilder()
    .setColor(CANVAS_COLORS.PURPLE)
    .setTitle(`${course.short_name} Pages`)
    .setURL(`${baseUrl}/courses/${course.id}/pages`)
    .setDescription(truncateText(`${headerParts.join(', ')}\n\n${list}`, 4000));
}

/**
 * Builds an embed for new or updated Course Quizzes.
 */
export function buildQuizEmbed(
  course: StoredCourse,
  event: QuizChangeEvent
): EmbedBuilder {
  const lines: string[] = [
    event.isNew
      ? `New quiz published: **[${event.title}](${event.htmlUrl})**`
      : `Quiz due date updated: **[${event.title}](${event.htmlUrl})**`,
    `**Due**: ${formatDiscordTimestamp(event.dueAt)}`,
  ];

  if (event.pointsPossible !== null && event.pointsPossible !== undefined) {
    lines.push(`**Points**: \`${event.pointsPossible}\``);
  }

  return new EmbedBuilder()
    .setColor(CANVAS_COLORS.PURPLE)
    .setTitle(`${course.short_name} Quizzes`)
    .setURL(event.htmlUrl)
    .setDescription(lines.join('\n'));
}

/**
 * Builds a comprehensive statistical breakdown embed for `/stat` on a specific graded item.
 */
export function buildDetailedStatEmbed(params: {
  courseShortName: string;
  assignmentName: string;
  htmlUrl: string;
  score: number;
  pointsPossible: number | null;
  stats: CanvasScoreStatistics;
}): EmbedBuilder {
  const {
    courseShortName,
    assignmentName,
    htmlUrl,
    score,
    pointsPossible,
    stats,
  } = params;

  const a = analyzeScoreStatistics(score, pointsPossible, stats);
  const maxStr =
    pointsPossible !== null && pointsPossible > 0
      ? ` / ${pointsPossible} (${a.percentage!.toFixed(2)}%)`
      : '';

  const lines: string[] = [
    `**Item**: **[${assignmentName}](${htmlUrl})**`,
    `**Your Score**: \`${score}${maxStr}\``,
    `**Standing**: ${a.quartileBracket}`,
    '',
    '📊 **Class Five-Number Summary & Mean**',
    `• **High (Max)**: \`${a.max}\` *(You: \`${formatSignedDiff(score - a.max)}\`)*`,
    `• **Upper Quartile (Q3 / 75%)**: \`${a.upperQ !== null ? a.upperQ : 'N/A'}\`${
      a.diffFromUpperQ !== null ? ` *(You: \`${formatSignedDiff(a.diffFromUpperQ)}\`)*` : ''
    }`,
    `• **Median (Q2 / 50%)**: \`${a.median !== null ? a.median.toFixed(2) : 'N/A'}\`${
      a.diffFromMedian !== null ? ` *(You: \`${formatSignedDiff(a.diffFromMedian)}\`)*` : ''
    }`,
    `• **Mean (Average)**: \`${a.mean.toFixed(2)}\` *(You: \`${formatSignedDiff(a.diffFromMean)}\`)*`,
    `• **Lower Quartile (Q1 / 25%)**: \`${a.lowerQ !== null ? a.lowerQ : 'N/A'}\`${
      a.diffFromLowerQ !== null ? ` *(You: \`${formatSignedDiff(a.diffFromLowerQ)}\`)*` : ''
    }`,
    `• **Low (Min)**: \`${a.min}\` *(You: \`${formatSignedDiff(score - a.min)}\`)*`,
    '',
    '📐 **Calculated Statistical Metrics**',
    `• **Interquartile Range (IQR = Q3 − Q1)**: \`${a.iqr !== null ? a.iqr.toFixed(2) : 'N/A'}\``,
    `• **Total Spread (Max − Min)**: \`${a.range.toFixed(2)}\``,
    `• **Estimated Std Dev (σ)**: \`${a.estimatedSd !== null ? a.estimatedSd.toFixed(2) : 'N/A'}\``,
    `• **Estimated Z-Score**: \`${
      a.estimatedZScore !== null ? `${formatSignedDiff(a.estimatedZScore)}σ` : 'N/A'
    }\``,
    `• **Estimated Percentile**: \`~${a.interpolatedPercentile.toFixed(1)}th percentile\``,
    '',
    '📈 **Distribution Boxplot (`★` = You, `|` = Median, `=` = IQR)**',
    `\`${a.distributionBar}\``,
  ];

  return new EmbedBuilder()
    .setColor(CANVAS_COLORS.GREEN)
    .setTitle(`${courseShortName} — Score Statistics`)
    .setURL(htmlUrl)
    .setDescription(lines.join('\n'));
}

