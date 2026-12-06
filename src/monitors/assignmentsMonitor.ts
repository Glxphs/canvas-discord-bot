import { CanvasApiError, CanvasClient } from '../canvas/client';
import {
  StateDatabase,
  StoredAssignment,
  StoredCourse,
  StoredSubmission,
} from '../db/database';
import {
  AssignmentChangeEvent,
  DeadlineReminderEvent,
  GradeChangeEvent,
} from '../discord/embeds';
import { sha256 } from '../utils/formatters';
import { logger } from '../utils/logger';

export interface AssignmentsMonitorResult {
  assignmentEvents: AssignmentChangeEvent[];
  deadlineReminders: DeadlineReminderEvent[];
  gradeEvents: GradeChangeEvent[];
}

export async function syncCourseAssignments(
  client: CanvasClient,
  db: StateDatabase,
  course: StoredCourse,
  isSeeded: boolean,
  reminderHoursList: number[]
): Promise<AssignmentsMonitorResult> {
  const assignmentEvents: AssignmentChangeEvent[] = [];
  const deadlineReminders: DeadlineReminderEvent[] = [];
  const gradeEvents: GradeChangeEvent[] = [];

  try {
    const assignments = await client.getCourseAssignments(course.id);

    const getAssignmentStmt = db.db.prepare(
      'SELECT * FROM assignments WHERE id = ?'
    );
    const upsertAssignmentStmt = db.db.prepare(`
      INSERT INTO assignments (id, course_id, name, due_at, points_possible, description_hash, html_url, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        due_at = excluded.due_at,
        points_possible = excluded.points_possible,
        description_hash = excluded.description_hash,
        html_url = excluded.html_url,
        updated_at = excluded.updated_at
    `);

    const getSubmissionStmt = db.db.prepare(
      'SELECT * FROM submissions WHERE assignment_id = ?'
    );
    const upsertSubmissionStmt = db.db.prepare(`
      INSERT INTO submissions (assignment_id, course_id, score, grade, graded_at, workflow_state, comment_count, latest_comment_id, stats_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(assignment_id) DO UPDATE SET
        score = excluded.score,
        grade = excluded.grade,
        graded_at = excluded.graded_at,
        workflow_state = excluded.workflow_state,
        comment_count = excluded.comment_count,
        latest_comment_id = excluded.latest_comment_id,
        stats_json = excluded.stats_json
    `);

    const checkReminderStmt = db.db.prepare(`
      SELECT 1 FROM deadline_reminders
      WHERE assignment_id = ? AND reminder_hours = ? AND due_at = ?
    `);
    const insertReminderStmt = db.db.prepare(`
      INSERT OR IGNORE INTO deadline_reminders (assignment_id, reminder_hours, due_at, sent_at)
      VALUES (?, ?, ?, ?)
    `);

    const nowMs = Date.now();

    const syncTx = db.db.transaction(() => {
      for (const a of assignments) {
        const descHash = sha256(a.description);
        const htmlUrl =
          a.html_url || `${client.baseUrl}/courses/${course.id}/assignments/${a.id}`;
        const updatedAt = a.updated_at || a.created_at || new Date().toISOString();

        const existing = getAssignmentStmt.get(a.id) as
          | StoredAssignment
          | undefined;

        if (!existing) {
          if (isSeeded) {
            assignmentEvents.push({
              type: 'created',
              id: a.id,
              name: a.name,
              dueAt: a.due_at,
              pointsPossible: a.points_possible,
              descriptionHtml: a.description,
              htmlUrl,
            });
          }
        } else if (existing.due_at !== a.due_at) {
          if (isSeeded) {
            assignmentEvents.push({
              type: 'due_changed',
              id: a.id,
              name: a.name,
              dueAt: a.due_at,
              oldDueAt: existing.due_at,
              pointsPossible: a.points_possible,
              htmlUrl,
            });
          }
        } else if (
          existing.description_hash !== descHash ||
          existing.points_possible !== a.points_possible
        ) {
          if (isSeeded) {
            assignmentEvents.push({
              type: 'updated',
              id: a.id,
              name: a.name,
              dueAt: a.due_at,
              pointsPossible: a.points_possible,
              descriptionHtml: a.description,
              htmlUrl,
            });
          }
        }

        upsertAssignmentStmt.run(
          a.id,
          course.id,
          a.name,
          a.due_at ?? null,
          a.points_possible ?? null,
          descHash,
          htmlUrl,
          updatedAt
        );

        // Check upcoming deadline reminders
        if (isSeeded && a.due_at) {
          const dueMs = Date.parse(a.due_at);
          const hoursUntilDue = (dueMs - nowMs) / (1000 * 60 * 60);
          const isSubmitted =
            a.submission?.workflow_state === 'submitted' ||
            a.submission?.workflow_state === 'graded' ||
            Boolean(a.submission?.submitted_at);

          if (!isSubmitted && hoursUntilDue > 0) {
            for (const remHours of reminderHoursList) {
              // Trigger if within [0, remHours] and not yet sent
              if (hoursUntilDue <= remHours) {
                const alreadySent = checkReminderStmt.get(
                  a.id,
                  remHours,
                  a.due_at
                );
                if (!alreadySent) {
                  insertReminderStmt.run(
                    a.id,
                    remHours,
                    a.due_at,
                    new Date().toISOString()
                  );
                  deadlineReminders.push({
                    assignmentId: a.id,
                    name: a.name,
                    dueAt: a.due_at,
                    reminderHours: remHours,
                    pointsPossible: a.points_possible,
                    htmlUrl,
                  });
                  // Only send one reminder threshold per cycle for the same assignment
                  break;
                }
              }
            }
          }
        }

        // Check Submission / Grade / TA Comments
        if (a.submission) {
          const sub = a.submission;
          const comments = sub.submission_comments || [];
          const commentCount = comments.length;
          const latestCommentId =
            comments.length > 0 ? comments[comments.length - 1].id : null;
          const statsJson = a.score_statistics
            ? JSON.stringify(a.score_statistics)
            : null;

          const existingSub = getSubmissionStmt.get(a.id) as
            | StoredSubmission
            | undefined;

          const scoreChanged =
            sub.score !== null &&
            sub.score !== undefined &&
            (!existingSub || existingSub.score !== sub.score);
          const gradeChanged =
            sub.grade !== null &&
            sub.grade !== undefined &&
            (!existingSub || existingSub.grade !== sub.grade);
          const hasNewComments =
            commentCount > (existingSub?.comment_count ?? 0);

          if (isSeeded && (scoreChanged || gradeChanged || hasNewComments)) {
            const prevCount = existingSub?.comment_count ?? 0;
            const newComments = hasNewComments
              ? comments.slice(prevCount).map((c) => ({
                  authorName: c.author_name || 'Instructor/TA',
                  comment: c.comment,
                  createdAt: c.created_at,
                }))
              : [];

            gradeEvents.push({
              assignmentId: a.id,
              assignmentName: a.name,
              htmlUrl,
              score: sub.score ?? null,
              oldScore: existingSub?.score ?? null,
              grade: sub.grade ?? null,
              oldGrade: existingSub?.grade ?? null,
              pointsPossible: a.points_possible,
              statistics: a.score_statistics,
              newComments,
            });
          }

          upsertSubmissionStmt.run(
            a.id,
            course.id,
            sub.score ?? null,
            sub.grade ?? null,
            sub.graded_at ?? null,
            sub.workflow_state ?? null,
            commentCount,
            latestCommentId,
            statsJson
          );
        }
      }
    });

    syncTx();
  } catch (err) {
    if (err instanceof CanvasApiError && err.isAccessRestricted) {
      logger.debug(
        { courseId: course.id, shortName: course.short_name },
        'Course /assignments endpoint is restricted'
      );
      return { assignmentEvents, deadlineReminders, gradeEvents };
    }
    throw err;
  }

  return { assignmentEvents, deadlineReminders, gradeEvents };
}
