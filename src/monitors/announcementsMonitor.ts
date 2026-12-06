import { CanvasClient } from '../canvas/client';
import { StateDatabase, StoredAnnouncement, StoredCourse } from '../db/database';
import { AnnouncementEvent } from '../discord/embeds';
import { logger } from '../utils/logger';

export async function syncAnnouncements(
  client: CanvasClient,
  db: StateDatabase,
  courses: StoredCourse[],
  seededCourseIds: Set<number>
): Promise<Map<number, AnnouncementEvent[]>> {
  const eventsByCourse = new Map<number, AnnouncementEvent[]>();
  if (courses.length === 0) return eventsByCourse;

  try {
    const courseIds = courses.map((c) => c.id);
    const announcements = await client.getAnnouncements(courseIds);

    const getExistingStmt = db.db.prepare(
      'SELECT * FROM announcements WHERE id = ?'
    );
    const insertStmt = db.db.prepare(`
      INSERT INTO announcements (id, course_id, title, posted_at, html_url)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        posted_at = excluded.posted_at,
        html_url = excluded.html_url
    `);

    // Process oldest to newest so notifications appear in chronological order
    const sorted = [...announcements].sort(
      (a, b) => Date.parse(a.posted_at || '') - Date.parse(b.posted_at || '')
    );

    const syncTx = db.db.transaction(() => {
      for (const ann of sorted) {
        const match = ann.context_code?.match(/^course_(\d+)$/);
        if (!match) continue;
        const courseId = Number(match[1]);

        const existing = getExistingStmt.get(ann.id) as
          | StoredAnnouncement
          | undefined;
        const postedAt =
          ann.posted_at || ann.created_at || new Date().toISOString();

        if (!existing && seededCourseIds.has(courseId)) {
          const list = eventsByCourse.get(courseId) || [];
          list.push({
            id: ann.id,
            title: ann.title,
            messageHtml: ann.message,
            authorName: ann.author?.display_name || ann.user_name,
            postedAt,
            htmlUrl: ann.html_url,
            attachments: ann.attachments,
          });
          eventsByCourse.set(courseId, list);
        }

        insertStmt.run(ann.id, courseId, ann.title, postedAt, ann.html_url);
      }
    });

    syncTx();
  } catch (err) {
    logger.warn({ err }, 'Failed to fetch Canvas announcements batch');
  }

  return eventsByCourse;
}
