export interface CanvasEnrollment {
  type: string;
  role: string;
  enrollment_state: string;
  computed_current_score?: number | null;
  computed_current_grade?: string | null;
  computed_final_score?: number | null;
  computed_final_grade?: string | null;
  grades?: {
    html_url?: string;
    current_score?: number | null;
    current_grade?: string | null;
    final_score?: number | null;
    final_grade?: string | null;
  };
}

export interface CanvasCourse {
  id: number;
  name?: string;
  course_code?: string;
  workflow_state?: string;
  access_restricted_by_date?: boolean;
  enrollments?: CanvasEnrollment[];
  start_at?: string | null;
  end_at?: string | null;
}

export interface CanvasFolder {
  id: number;
  name: string;
  full_name: string;
  context_id: number;
  context_type: string;
  parent_folder_id: number | null;
  created_at: string;
  updated_at: string;
  locked?: boolean;
  hidden?: boolean;
}

export interface CanvasFile {
  id: number;
  uuid?: string;
  folder_id: number;
  display_name: string;
  filename: string;
  content_type?: string;
  url: string;
  size: number;
  created_at: string;
  updated_at: string;
  modified_at?: string;
  locked?: boolean;
  hidden?: boolean;
}

export interface CanvasModuleItem {
  id: number;
  module_id: number;
  position?: number;
  title: string;
  indent?: number;
  type:
    | 'File'
    | 'Page'
    | 'Discussion'
    | 'Assignment'
    | 'Quiz'
    | 'SubHeader'
    | 'ExternalUrl'
    | 'ExternalTool';
  content_id?: number;
  html_url?: string;
  url?: string;
  page_url?: string;
  external_url?: string;
  updated_at?: string;
}

export interface CanvasModule {
  id: number;
  name: string;
  position?: number;
  unlock_at?: string | null;
  state?: string;
  items_count?: number;
  items_url?: string;
  items?: CanvasModuleItem[];
  updated_at?: string;
}

export interface CanvasSubmissionComment {
  id: number;
  author_id: number;
  author_name: string;
  comment: string;
  created_at: string;
}

export interface CanvasScoreStatistics {
  min: number;
  max: number;
  mean: number;
  upper_q?: number;
  median?: number;
  lower_q?: number;
}

export interface CanvasSubmission {
  id: number;
  assignment_id: number;
  user_id?: number;
  score: number | null;
  grade: string | null;
  submitted_at: string | null;
  graded_at: string | null;
  workflow_state: 'submitted' | 'unsubmitted' | 'graded' | 'pending_review';
  late?: boolean;
  missing?: boolean;
  excused?: boolean;
  submission_comments?: CanvasSubmissionComment[];
}

export interface CanvasAssignment {
  id: number;
  course_id: number;
  name: string;
  description: string | null;
  created_at: string;
  updated_at: string;
  due_at: string | null;
  lock_at: string | null;
  unlock_at: string | null;
  points_possible: number | null;
  html_url: string;
  published?: boolean;
  submission?: CanvasSubmission;
  score_statistics?: CanvasScoreStatistics;
}

export interface CanvasAttachment {
  id: number;
  display_name: string;
  filename: string;
  url: string;
  size?: number;
}

export interface CanvasAnnouncement {
  id: number;
  title: string;
  message: string | null;
  posted_at: string;
  created_at?: string;
  html_url: string;
  context_code: string;
  user_name?: string;
  author?: {
    id?: number;
    display_name?: string;
  };
  attachments?: CanvasAttachment[];
}

export interface CanvasPage {
  page_id: string | number;
  url: string;
  title: string;
  created_at: string;
  updated_at: string;
  html_url: string;
  body?: string | null;
  front_page?: boolean;
  published?: boolean;
}

export interface CanvasQuiz {
  id: number;
  title: string;
  html_url: string;
  description?: string | null;
  quiz_type?: string;
  points_possible: number | null;
  due_at: string | null;
  lock_at?: string | null;
  unlock_at?: string | null;
  updated_at?: string;
}
