import { EmbedBuilder } from 'discord.js';
import { CanvasClient } from '../canvas/client';
import { StateDatabase, StoredCourse } from '../db/database';
import {
  buildAnnouncementEmbed,
  buildAssignmentEmbed,
  buildDeadlineReminderEmbed,
  buildFilesEmbed,
  buildGradeEmbed,
  buildModuleItemsEmbed,
  buildPagesEmbed,
  buildQuizEmbed,
} from '../discord/embeds';
import { formatCourseName } from '../utils/formatters';
import { logger } from '../utils/logger';
import { syncAnnouncements } from './announcementsMonitor';
import { syncCourseAssignments } from './assignmentsMonitor';
import { syncCourseFiles } from './filesMonitor';
import { syncCourseModules } from './modulesMonitor';
import { syncCoursePagesAndQuizzes } from './pagesMonitor';

export interface PollCycleOutput {
  courseEmbeds: EmbedBuilder[];
  gradeEmbeds: EmbedBuilder[];
  seededCourses: string[];
  polledCourseCount: number;
}

export class CanvasPoller {
  private readonly client: CanvasClient;
  private readonly db: StateDatabase;
  private readonly reminderHours: number[];
  private readonly ignoreRegex: RegExp | null;
  public lastPollAt: Date | null = null;
  public isPolling = false;

  constructor(
    client: CanvasClient,
    db: StateDatabase,
    reminderHours: number[],
    courseIgnoreRegex?: string
  ) {
    this.client = client;
    this.db = db;
    this.reminderHours = reminderHours;
    this.ignoreRegex =
      courseIgnoreRegex && courseIgnoreRegex.trim()
        ? new RegExp(courseIgnoreRegex, 'i')
        : null;
  }

  public async runPollCycle(): Promise<PollCycleOutput> {
    if (this.isPolling) {
      logger.debug('Poll cycle already in progress; skipping overlapping trigger');
      return {
        courseEmbeds: [],
        gradeEmbeds: [],
        seededCourses: [],
        polledCourseCount: 0,
      };
    }

    this.isPolling = true;
    const courseEmbeds: EmbedBuilder[] = [];
    const gradeEmbeds: EmbedBuilder[] = [];
    const seededCourses: string[] = [];

    try {
      const apiCourses = await this.client.getActiveCourses();
      const activeStoredCourses: StoredCourse[] = [];
      const seededCourseIds = new Set<number>();

      for (const c of apiCourses) {
        const rawName = c.name || c.course_code || `Course ${c.id}`;
        const rawCode = c.course_code || rawName;
        const shortName = formatCourseName(rawName, rawCode);

        const existing = this.db.getCourse(c.id);
        const shouldAutoMute =
          !existing &&
          this.ignoreRegex !== null &&
          (this.ignoreRegex.test(rawName) || this.ignoreRegex.test(shortName));

        const stored = this.db.upsertCourse({
          id: c.id,
          name: rawName,
          course_code: rawCode,
          short_name: shortName,
          muted: shouldAutoMute ? 1 : existing?.muted ?? 0,
        });

        if (stored.muted) {
          continue;
        }

        activeStoredCourses.push(stored);
        if (stored.seeded_at) {
          seededCourseIds.add(stored.id);
        }
      }

      // 1. Poll Announcements in batch across active courses
      const announcementMap = await syncAnnouncements(
        this.client,
        this.db,
        activeStoredCourses,
        seededCourseIds
      );

      for (const course of activeStoredCourses) {
        const isSeeded = Boolean(course.seeded_at);

        try {
          // 2. Sync Files
          const { newFiles, updatedFiles } = await syncCourseFiles(
            this.client,
            this.db,
            course,
            isSeeded
          );

          // 3. Sync Modules (plus fallback file discovery if /files is 403)
          const { newModuleItems, fallbackNewFiles } = await syncCourseModules(
            this.client,
            this.db,
            course,
            isSeeded
          );

          // Merge direct new files + fallback module files (deduplicated by file ID)
          const combinedNewFilesMap = new Map<number, (typeof newFiles)[0]>();
          for (const f of [...newFiles, ...fallbackNewFiles]) {
            combinedNewFilesMap.set(f.id, f);
          }
          const combinedNewFiles = Array.from(combinedNewFilesMap.values());

          if (combinedNewFiles.length > 0) {
            courseEmbeds.push(
              buildFilesEmbed(course, this.client.baseUrl, combinedNewFiles, 'new')
            );
          }
          if (updatedFiles.length > 0) {
            courseEmbeds.push(
              buildFilesEmbed(course, this.client.baseUrl, updatedFiles, 'updated')
            );
          }

          // Filter out module items that are already reported in combinedNewFiles
          const reportedFileIds = new Set(combinedNewFiles.map((f) => f.id));
          const nonRedundantModuleItems = newModuleItems.filter(
            (item) => !(item.type === 'File' && combinedNewFiles.length > 0)
          );
          void reportedFileIds;

          if (nonRedundantModuleItems.length > 0) {
            courseEmbeds.push(
              buildModuleItemsEmbed(
                course,
                this.client.baseUrl,
                nonRedundantModuleItems
              )
            );
          }

          // 4. Sync Assignments, Deadlines, and Grades
          const { assignmentEvents, deadlineReminders, gradeEvents } =
            await syncCourseAssignments(
              this.client,
              this.db,
              course,
              isSeeded,
              this.reminderHours
            );

          for (const ev of assignmentEvents) {
            courseEmbeds.push(buildAssignmentEmbed(course, ev));
          }
          for (const rem of deadlineReminders) {
            courseEmbeds.push(buildDeadlineReminderEmbed(course, rem));
          }
          for (const gr of gradeEvents) {
            gradeEmbeds.push(buildGradeEmbed(course, gr));
          }

          // 5. Add Announcements for this course
          const courseAnnouncements = announcementMap.get(course.id) || [];
          for (const ann of courseAnnouncements) {
            courseEmbeds.push(buildAnnouncementEmbed(course, ann));
          }

          // 6. Sync Pages & Quizzes
          const { pageEvents, quizEvents } = await syncCoursePagesAndQuizzes(
            this.client,
            this.db,
            course,
            isSeeded
          );

          if (pageEvents.length > 0) {
            courseEmbeds.push(
              buildPagesEmbed(course, this.client.baseUrl, pageEvents)
            );
          }
          for (const qz of quizEvents) {
            courseEmbeds.push(buildQuizEmbed(course, qz));
          }

          if (!isSeeded) {
            this.db.markCourseSeeded(course.id);
            seededCourses.push(course.short_name);
            logger.info(
              { courseId: course.id, course: course.short_name },
              'Initial baseline seeded for course (no historical spam sent)'
            );
          }
        } catch (courseErr) {
          logger.error(
            { err: courseErr, courseId: course.id, course: course.short_name },
            'Error polling course'
          );
        }
      }

      this.lastPollAt = new Date();
      return {
        courseEmbeds,
        gradeEmbeds,
        seededCourses,
        polledCourseCount: activeStoredCourses.length,
      };
    } finally {
      this.isPolling = false;
    }
  }
}
