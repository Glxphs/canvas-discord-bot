import { CanvasApiError, CanvasClient } from '../canvas/client';
import { StateDatabase, StoredCourse, StoredFile, StoredModuleItem } from '../db/database';
import { FileChangeItem, ModuleItemChange } from '../discord/embeds';
import { buildCanvasFilePath } from '../utils/formatters';
import { logger } from '../utils/logger';

export interface ModulesMonitorResult {
  newModuleItems: ModuleItemChange[];
  fallbackNewFiles: FileChangeItem[];
}

export async function syncCourseModules(
  client: CanvasClient,
  db: StateDatabase,
  course: StoredCourse,
  isSeeded: boolean
): Promise<ModulesMonitorResult> {
  const newModuleItems: ModuleItemChange[] = [];
  const fallbackNewFiles: FileChangeItem[] = [];

  try {
    const modules = await client.getCourseModules(course.id);

    const upsertModuleStmt = db.db.prepare(`
      INSERT INTO modules (id, course_id, name, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        updated_at = excluded.updated_at
    `);

    const getExistingItemStmt = db.db.prepare(
      'SELECT * FROM module_items WHERE id = ?'
    );
    const upsertItemStmt = db.db.prepare(`
      INSERT INTO module_items (id, course_id, module_id, title, type, content_id, html_url, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        type = excluded.type,
        content_id = excluded.content_id,
        html_url = excluded.html_url,
        updated_at = excluded.updated_at
    `);

    const getFileStmt = db.db.prepare('SELECT * FROM files WHERE id = ?');
    const upsertFileStmt = db.db.prepare(`
      INSERT INTO files (id, course_id, folder_id, display_name, full_path, size, updated_at, url)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        display_name = excluded.display_name,
        full_path = excluded.full_path,
        size = excluded.size,
        updated_at = excluded.updated_at,
        url = excluded.url
    `);

    for (const mod of modules) {
      const now = mod.updated_at || new Date().toISOString();
      upsertModuleStmt.run(mod.id, course.id, mod.name, now);

      const items =
        mod.items ??
        (mod.items_count && mod.items_count > 0
          ? await client.getModuleItems(course.id, mod.id)
          : []);

      for (const item of items) {
        if (item.type === 'SubHeader') continue;

        const existing = getExistingItemStmt.get(item.id) as
          | StoredModuleItem
          | undefined;
        const htmlUrl =
          item.html_url ||
          item.external_url ||
          `${client.baseUrl}/courses/${course.id}/modules/items/${item.id}`;
        const itemUpdatedAt = item.updated_at || now;

        if (!existing) {
          if (isSeeded) {
            newModuleItems.push({
              id: item.id,
              moduleName: mod.name,
              title: item.title,
              type: item.type,
              htmlUrl,
            });
          }

          // If direct /files endpoint is restricted for this course, resolve File items from modules
          const currentCourse = db.getCourse(course.id);
          if (
            currentCourse?.files_restricted &&
            item.type === 'File' &&
            item.content_id
          ) {
            const existingFile = getFileStmt.get(item.content_id) as
              | StoredFile
              | undefined;
            if (!existingFile) {
              try {
                const fileObj = await client.getCourseFileById(
                  course.id,
                  item.content_id
                );
                let folderFullName = `course files/${mod.name}`;
                if (fileObj.folder_id) {
                  try {
                    const folderObj = await client.getFolderById(fileObj.folder_id);
                    folderFullName = folderObj.full_name;
                  } catch {
                    // Use module name as folder path fallback
                  }
                }
                const fullPath = buildCanvasFilePath(
                  folderFullName,
                  fileObj.display_name || item.title
                );
                const fileUrl = `${client.baseUrl}/courses/${course.id}/files/${fileObj.id}`;
                upsertFileStmt.run(
                  fileObj.id,
                  course.id,
                  fileObj.folder_id ?? null,
                  fileObj.display_name || item.title,
                  fullPath,
                  fileObj.size || 0,
                  fileObj.updated_at || itemUpdatedAt,
                  fileUrl
                );
                if (isSeeded) {
                  fallbackNewFiles.push({
                    id: fileObj.id,
                    displayName: fileObj.display_name || item.title,
                    fullPath,
                    size: fileObj.size || 0,
                    url: fileUrl,
                  });
                }
              } catch {
                // Ignore if individual file lookup is also restricted
              }
            }
          }
        }

        upsertItemStmt.run(
          item.id,
          course.id,
          mod.id,
          item.title,
          item.type,
          item.content_id ?? null,
          htmlUrl,
          itemUpdatedAt
        );
      }
    }
  } catch (err) {
    if (err instanceof CanvasApiError && err.isAccessRestricted) {
      logger.debug(
        { courseId: course.id, shortName: course.short_name },
        'Course /modules tab is restricted'
      );
      return { newModuleItems, fallbackNewFiles };
    }
    throw err;
  }

  return { newModuleItems, fallbackNewFiles };
}
