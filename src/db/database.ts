import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';

export interface StoredCourse {
  id: number;
  name: string;
  course_code: string;
  short_name: string;
  muted: number;
  seeded_at: string | null;
  files_restricted: number;
  pages_restricted: number;
  quizzes_restricted: number;
  updated_at: string;
}

export interface StoredFile {
  id: number;
  course_id: number;
  folder_id: number | null;
  display_name: string;
  full_path: string;
  size: number;
  updated_at: string;
  url: string;
}

export interface StoredModule {
  id: number;
  course_id: number;
  name: string;
  updated_at: string;
}

export interface StoredModuleItem {
  id: number;
  course_id: number;
  module_id: number;
  title: string;
  type: string;
  content_id: number | null;
  html_url: string;
  updated_at: string;
}

export interface StoredAssignment {
  id: number;
  course_id: number;
  name: string;
  due_at: string | null;
  points_possible: number | null;
  description_hash: string;
  html_url: string;
  updated_at: string;
}

export interface StoredSubmission {
  assignment_id: number;
  course_id: number;
  score: number | null;
  grade: string | null;
  graded_at: string | null;
  workflow_state: string | null;
  comment_count: number;
  latest_comment_id: number | null;
  stats_json: string | null;
}

export interface StoredAnnouncement {
  id: number;
  course_id: number;
  title: string;
  posted_at: string;
  html_url: string;
}

export interface StoredPage {
  page_id: string;
  course_id: number;
  url_slug: string;
  title: string;
  updated_at: string;
  html_url: string;
}

export interface StoredQuiz {
  id: number;
  course_id: number;
  title: string;
  due_at: string | null;
  points_possible: number | null;
  html_url: string;
  updated_at: string;
}

export class StateDatabase {
  public readonly db: Database.Database;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      const dir = path.dirname(dbPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.initializeSchema();
  }

  private initializeSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS courses (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        course_code TEXT NOT NULL,
        short_name TEXT NOT NULL,
        muted INTEGER NOT NULL DEFAULT 0,
        seeded_at TEXT,
        files_restricted INTEGER NOT NULL DEFAULT 0,
        pages_restricted INTEGER NOT NULL DEFAULT 0,
        quizzes_restricted INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS folders (
        id INTEGER PRIMARY KEY,
        course_id INTEGER NOT NULL,
        full_name TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_folders_course ON folders(course_id);

      CREATE TABLE IF NOT EXISTS files (
        id INTEGER PRIMARY KEY,
        course_id INTEGER NOT NULL,
        folder_id INTEGER,
        display_name TEXT NOT NULL,
        full_path TEXT NOT NULL,
        size INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        url TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_files_course ON files(course_id);

      CREATE TABLE IF NOT EXISTS modules (
        id INTEGER PRIMARY KEY,
        course_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS module_items (
        id INTEGER PRIMARY KEY,
        course_id INTEGER NOT NULL,
        module_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        type TEXT NOT NULL,
        content_id INTEGER,
        html_url TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_module_items_course ON module_items(course_id);

      CREATE TABLE IF NOT EXISTS assignments (
        id INTEGER PRIMARY KEY,
        course_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        due_at TEXT,
        points_possible REAL,
        description_hash TEXT NOT NULL,
        html_url TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_assignments_course ON assignments(course_id);

      CREATE TABLE IF NOT EXISTS submissions (
        assignment_id INTEGER PRIMARY KEY,
        course_id INTEGER NOT NULL,
        score REAL,
        grade TEXT,
        graded_at TEXT,
        workflow_state TEXT,
        comment_count INTEGER NOT NULL DEFAULT 0,
        latest_comment_id INTEGER,
        stats_json TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_submissions_course ON submissions(course_id);

      CREATE TABLE IF NOT EXISTS announcements (
        id INTEGER PRIMARY KEY,
        course_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        posted_at TEXT NOT NULL,
        html_url TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_announcements_course ON announcements(course_id);

      CREATE TABLE IF NOT EXISTS pages (
        page_id TEXT PRIMARY KEY,
        course_id INTEGER NOT NULL,
        url_slug TEXT NOT NULL,
        title TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        html_url TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_pages_course ON pages(course_id);

      CREATE TABLE IF NOT EXISTS quizzes (
        id INTEGER PRIMARY KEY,
        course_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        due_at TEXT,
        points_possible REAL,
        html_url TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_quizzes_course ON quizzes(course_id);

      CREATE TABLE IF NOT EXISTS deadline_reminders (
        assignment_id INTEGER NOT NULL,
        reminder_hours INTEGER NOT NULL,
        due_at TEXT NOT NULL,
        sent_at TEXT NOT NULL,
        PRIMARY KEY (assignment_id, reminder_hours, due_at)
      );

      CREATE TABLE IF NOT EXISTS course_grades (
        course_id INTEGER PRIMARY KEY,
        current_score REAL,
        current_grade TEXT,
        final_score REAL,
        final_grade TEXT,
        updated_at TEXT NOT NULL
      );
    `);
  }

  public getCourse(courseId: number): StoredCourse | undefined {
    return this.db
      .prepare('SELECT * FROM courses WHERE id = ?')
      .get(courseId) as StoredCourse | undefined;
  }

  public getAllCourses(): StoredCourse[] {
    return this.db
      .prepare('SELECT * FROM courses ORDER BY short_name ASC')
      .all() as StoredCourse[];
  }

  public upsertCourse(course: {
    id: number;
    name: string;
    course_code: string;
    short_name: string;
    muted?: number;
  }): StoredCourse {
    const existing = this.getCourse(course.id);
    const now = new Date().toISOString();
    if (!existing) {
      this.db
        .prepare(
          `INSERT INTO courses (id, name, course_code, short_name, muted, seeded_at, updated_at)
           VALUES (?, ?, ?, ?, ?, NULL, ?)`
        )
        .run(
          course.id,
          course.name,
          course.course_code,
          course.short_name,
          course.muted ?? 0,
          now
        );
    } else {
      this.db
        .prepare(
          `UPDATE courses
           SET name = ?, course_code = ?, short_name = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(course.name, course.course_code, course.short_name, now, course.id);
    }
    return this.getCourse(course.id)!;
  }

  public markCourseSeeded(courseId: number): void {
    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE courses SET seeded_at = ?, updated_at = ? WHERE id = ?')
      .run(now, now, courseId);
  }

  public setCourseMuted(courseId: number, muted: boolean): boolean {
    const res = this.db
      .prepare('UPDATE courses SET muted = ? WHERE id = ?')
      .run(muted ? 1 : 0, courseId);
    return res.changes > 0;
  }

  public setCourseRestriction(
    courseId: number,
    field: 'files_restricted' | 'pages_restricted' | 'quizzes_restricted',
    restricted: boolean
  ): void {
    this.db
      .prepare(`UPDATE courses SET ${field} = ? WHERE id = ?`)
      .run(restricted ? 1 : 0, courseId);
  }

  public close(): void {
    this.db.close();
  }
}
