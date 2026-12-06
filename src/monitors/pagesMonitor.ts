import { CanvasApiError, CanvasClient } from '../canvas/client';
import {
  StateDatabase,
  StoredCourse,
  StoredPage,
  StoredQuiz,
} from '../db/database';
import { PageChangeEvent, QuizChangeEvent } from '../discord/embeds';
import { logger } from '../utils/logger';

export interface PagesAndQuizzesResult {
  pageEvents: PageChangeEvent[];
  quizEvents: QuizChangeEvent[];
}

export async function syncCoursePagesAndQuizzes(
  client: CanvasClient,
  db: StateDatabase,
  course: StoredCourse,
  isSeeded: boolean
): Promise<PagesAndQuizzesResult> {
  const pageEvents: PageChangeEvent[] = [];
  const quizEvents: QuizChangeEvent[] = [];

  // 1. Sync Course Pages (Wiki)
  if (!course.pages_restricted) {
    try {
      const pages = await client.getCoursePages(course.id);
      const getPageStmt = db.db.prepare('SELECT * FROM pages WHERE page_id = ?');
      const upsertPageStmt = db.db.prepare(`
        INSERT INTO pages (page_id, course_id, url_slug, title, updated_at, html_url)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(page_id) DO UPDATE SET
          url_slug = excluded.url_slug,
          title = excluded.title,
          updated_at = excluded.updated_at,
          html_url = excluded.html_url
      `);

      const pagesTx = db.db.transaction(() => {
        for (const p of pages) {
          const pageKey = `${course.id}:${p.page_id || p.url}`;
          const htmlUrl =
            p.html_url || `${client.baseUrl}/courses/${course.id}/pages/${p.url}`;
          const updatedAt = p.updated_at || p.created_at || new Date().toISOString();

          const existing = getPageStmt.get(pageKey) as StoredPage | undefined;
          if (!existing) {
            if (isSeeded) {
              pageEvents.push({
                pageId: pageKey,
                title: p.title,
                htmlUrl,
                isNew: true,
              });
            }
          } else if (
            existing.updated_at !== updatedAt &&
            Date.parse(updatedAt) > Date.parse(existing.updated_at)
          ) {
            if (isSeeded) {
              pageEvents.push({
                pageId: pageKey,
                title: p.title,
                htmlUrl,
                isNew: false,
              });
            }
          }

          upsertPageStmt.run(
            pageKey,
            course.id,
            p.url,
            p.title,
            updatedAt,
            htmlUrl
          );
        }
      });

      pagesTx();
    } catch (err) {
      if (err instanceof CanvasApiError && err.isAccessRestricted) {
        logger.debug(
          { courseId: course.id, shortName: course.short_name },
          'Course /pages tab is restricted by instructor'
        );
        db.setCourseRestriction(course.id, 'pages_restricted', true);
      } else {
        logger.warn({ err, courseId: course.id }, 'Error syncing course pages');
      }
    }
  }

  // 2. Sync Course Quizzes
  if (!course.quizzes_restricted) {
    try {
      const quizzes = await client.getCourseQuizzes(course.id);
      const getQuizStmt = db.db.prepare('SELECT * FROM quizzes WHERE id = ?');
      const upsertQuizStmt = db.db.prepare(`
        INSERT INTO quizzes (id, course_id, title, due_at, points_possible, html_url, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title = excluded.title,
          due_at = excluded.due_at,
          points_possible = excluded.points_possible,
          html_url = excluded.html_url,
          updated_at = excluded.updated_at
      `);

      const quizzesTx = db.db.transaction(() => {
        for (const q of quizzes) {
          const htmlUrl =
            q.html_url || `${client.baseUrl}/courses/${course.id}/quizzes/${q.id}`;
          const updatedAt = q.updated_at || new Date().toISOString();
          const existing = getQuizStmt.get(q.id) as StoredQuiz | undefined;

          if (!existing) {
            if (isSeeded) {
              quizEvents.push({
                id: q.id,
                title: q.title,
                dueAt: q.due_at,
                pointsPossible: q.points_possible,
                htmlUrl,
                isNew: true,
              });
            }
          } else if (existing.due_at !== q.due_at) {
            if (isSeeded) {
              quizEvents.push({
                id: q.id,
                title: q.title,
                dueAt: q.due_at,
                oldDueAt: existing.due_at,
                pointsPossible: q.points_possible,
                htmlUrl,
                isNew: false,
              });
            }
          }

          upsertQuizStmt.run(
            q.id,
            course.id,
            q.title,
            q.due_at ?? null,
            q.points_possible ?? null,
            htmlUrl,
            updatedAt
          );
        }
      });

      quizzesTx();
    } catch (err) {
      if (err instanceof CanvasApiError && err.isAccessRestricted) {
        logger.debug(
          { courseId: course.id, shortName: course.short_name },
          'Course /quizzes tab is restricted by instructor'
        );
        db.setCourseRestriction(course.id, 'quizzes_restricted', true);
      } else {
        logger.warn({ err, courseId: course.id }, 'Error syncing course quizzes');
      }
    }
  }

  return { pageEvents, quizEvents };
}
