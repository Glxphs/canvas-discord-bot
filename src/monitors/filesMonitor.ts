import { CanvasApiError, CanvasClient } from '../canvas/client';
import { StateDatabase, StoredCourse, StoredFile } from '../db/database';
import { FileChangeItem } from '../discord/embeds';
import { buildCanvasFilePath } from '../utils/formatters';
import { logger } from '../utils/logger';

export interface FilesMonitorResult {
  newFiles: FileChangeItem[];
  updatedFiles: FileChangeItem[];
}

export async function syncCourseFiles(
  client: CanvasClient,
  db: StateDatabase,
  course: StoredCourse,
  isSeeded: boolean
): Promise<FilesMonitorResult> {
  const newFiles: FileChangeItem[] = [];
  const updatedFiles: FileChangeItem[] = [];

  try {
    // 1. Fetch folders to map folder_id -> full_name (e.g. "course files/Lecture Notes")
    const folderMap = new Map<number, string>();
    try {
      const folders = await client.getCourseFolders(course.id);
      const upsertFolderStmt = db.db.prepare(`
        INSERT INTO folders (id, course_id, full_name, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          full_name = excluded.full_name,
          updated_at = excluded.updated_at
      `);
      const saveFoldersTx = db.db.transaction(() => {
        for (const folder of folders) {
          folderMap.set(folder.id, folder.full_name);
          upsertFolderStmt.run(
            folder.id,
            course.id,
            folder.full_name,
            folder.updated_at || new Date().toISOString()
          );
        }
      });
      saveFoldersTx();
    } catch {
      // Load cached folders from SQLite if folder listing fails
      const cached = db.db
        .prepare('SELECT id, full_name FROM folders WHERE course_id = ?')
        .all(course.id) as Array<{ id: number; full_name: string }>;
      for (const f of cached) {
        folderMap.set(f.id, f.full_name);
      }
    }

    // 2. Fetch all files in the course
    const files = await client.getCourseFiles(course.id);
    if (course.files_restricted) {
      db.setCourseRestriction(course.id, 'files_restricted', false);
    }

    const getExistingStmt = db.db.prepare(
      'SELECT * FROM files WHERE id = ?'
    );
    const upsertFileStmt = db.db.prepare(`
      INSERT INTO files (id, course_id, folder_id, display_name, full_path, size, updated_at, url)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        folder_id = excluded.folder_id,
        display_name = excluded.display_name,
        full_path = excluded.full_path,
        size = excluded.size,
        updated_at = excluded.updated_at,
        url = excluded.url
    `);

    const syncTx = db.db.transaction(() => {
      for (const file of files) {
        const folderName = folderMap.get(file.folder_id) || 'course files';
        const fullPath = buildCanvasFilePath(folderName, file.display_name);
        const updatedAt = file.updated_at || file.created_at || new Date().toISOString();
        const fileUrl = `${client.baseUrl}/courses/${course.id}/files/${file.id}`;

        const existing = getExistingStmt.get(file.id) as StoredFile | undefined;

        if (!existing) {
          if (isSeeded) {
            newFiles.push({
              id: file.id,
              displayName: file.display_name,
              fullPath,
              size: file.size || 0,
              url: fileUrl,
            });
          }
        } else if (
          existing.updated_at !== updatedAt &&
          Date.parse(updatedAt) > Date.parse(existing.updated_at)
        ) {
          if (isSeeded) {
            updatedFiles.push({
              id: file.id,
              displayName: file.display_name,
              fullPath,
              size: file.size || 0,
              url: fileUrl,
              isUpdated: true,
            });
          }
        }

        upsertFileStmt.run(
          file.id,
          course.id,
          file.folder_id ?? null,
          file.display_name,
          fullPath,
          file.size || 0,
          updatedAt,
          fileUrl
        );
      }
    });

    syncTx();
  } catch (err) {
    if (err instanceof CanvasApiError && err.isAccessRestricted) {
      if (!course.files_restricted) {
        logger.debug(
          { courseId: course.id, shortName: course.short_name },
          'Course /files tab is restricted by instructor; falling back to module file discovery'
        );
        db.setCourseRestriction(course.id, 'files_restricted', true);
      }
      return { newFiles, updatedFiles };
    }
    throw err;
  }

  return { newFiles, updatedFiles };
}
