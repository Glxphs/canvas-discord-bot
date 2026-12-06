import { logger } from '../utils/logger';
import {
  CanvasAnnouncement,
  CanvasAssignment,
  CanvasCourse,
  CanvasFile,
  CanvasFolder,
  CanvasModule,
  CanvasModuleItem,
  CanvasPage,
  CanvasQuiz,
} from './types';

export class CanvasApiError extends Error {
  public readonly status: number;
  public readonly endpoint: string;

  constructor(status: number, endpoint: string, message: string) {
    super(`Canvas API Error (${status}) on ${endpoint}: ${message}`);
    this.name = 'CanvasApiError';
    this.status = status;
    this.endpoint = endpoint;
  }

  public get isAccessRestricted(): boolean {
    return this.status === 401 || this.status === 403 || this.status === 404;
  }
}

/**
 * Parses RFC 5988 `Link` header and extracts the URL for `rel="next"`.
 */
export function parseNextLinkHeader(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  const parts = linkHeader.split(',');
  for (const part of parts) {
    const match = part.match(/<([^>]+)>;\s*rel="next"/i);
    if (match && match[1]) {
      return match[1];
    }
  }
  return null;
}

export class CanvasClient {
  public readonly baseUrl: string;
  private readonly token: string;
  public lastRateLimitRemaining: number | null = null;
  public lastRequestCost: number | null = null;

  constructor(baseUrl: string, token: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.token = token;
  }

  private async requestRaw<T>(urlOrPath: string, retries = 2): Promise<{
    data: T;
    nextUrl: string | null;
  }> {
    const fullUrl = urlOrPath.startsWith('http')
      ? urlOrPath
      : `${this.baseUrl}${urlOrPath.startsWith('/') ? '' : '/'}${urlOrPath}`;

    for (let attempt = 0; attempt <= retries; attempt++) {
      const response = await fetch(fullUrl, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: 'application/json',
          'User-Agent': 'Canvas-Discord-Bot/1.0',
        },
      });

      const rateRem = response.headers.get('x-rate-limit-remaining');
      if (rateRem !== null) {
        this.lastRateLimitRemaining = parseFloat(rateRem);
      }
      const reqCost = response.headers.get('x-request-cost');
      if (reqCost !== null) {
        this.lastRequestCost = parseFloat(reqCost);
      }

      // Throttle slightly if rate limit remaining drops low
      if (this.lastRateLimitRemaining !== null && this.lastRateLimitRemaining < 50) {
        await new Promise((r) => setTimeout(r, 1500));
      }

      if (response.ok) {
        const data = (await response.json()) as T;
        const nextUrl = parseNextLinkHeader(response.headers.get('link'));
        return { data, nextUrl };
      }

      const bodyText = await response.text().catch(() => '');

      // Retry on 429 or 5xx or Canvas rate-limit 403
      const isRateLimited403 =
        response.status === 403 && bodyText.toLowerCase().includes('rate limit');
      if (
        attempt < retries &&
        (response.status === 429 || response.status >= 500 || isRateLimited403)
      ) {
        const delayMs = 1500 * Math.pow(2, attempt);
        logger.warn(
          { status: response.status, url: fullUrl, delayMs },
          'Canvas API transient error or rate limit; retrying'
        );
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }

      throw new CanvasApiError(
        response.status,
        urlOrPath,
        bodyText.slice(0, 300) || response.statusText
      );
    }

    throw new CanvasApiError(500, urlOrPath, 'Exhausted retries');
  }

  public async getSingle<T>(endpoint: string): Promise<T> {
    const { data } = await this.requestRaw<T>(endpoint);
    return data;
  }

  public async getPaginated<T>(endpoint: string, maxPages = 25): Promise<T[]> {
    const results: T[] = [];
    let currentUrl: string | null = endpoint;
    let page = 0;

    while (currentUrl && page < maxPages) {
      page++;
      const res: { data: T[]; nextUrl: string | null } =
        await this.requestRaw<T[]>(currentUrl);
      if (Array.isArray(res.data)) {
        results.push(...res.data);
      }
      currentUrl = res.nextUrl;
    }

    return results;
  }

  public async getActiveCourses(): Promise<CanvasCourse[]> {
    const courses = await this.getPaginated<CanvasCourse>(
      '/api/v1/courses?enrollment_state=active&include[]=total_scores&include[]=current_grading_period_scores&state[]=available&per_page=100'
    );
    return courses.filter(
      (c) => !c.access_restricted_by_date && Boolean(c.name || c.course_code)
    );
  }

  public async getCourseFolders(courseId: number): Promise<CanvasFolder[]> {
    return this.getPaginated<CanvasFolder>(
      `/api/v1/courses/${courseId}/folders?per_page=100`
    );
  }

  public async getCourseFiles(courseId: number): Promise<CanvasFile[]> {
    return this.getPaginated<CanvasFile>(
      `/api/v1/courses/${courseId}/files?per_page=100&sort=updated_at&order=desc`
    );
  }

  public async getCourseFileById(
    courseId: number,
    fileId: number
  ): Promise<CanvasFile> {
    return this.getSingle<CanvasFile>(
      `/api/v1/courses/${courseId}/files/${fileId}`
    );
  }

  public async getFolderById(folderId: number): Promise<CanvasFolder> {
    return this.getSingle<CanvasFolder>(`/api/v1/folders/${folderId}`);
  }

  public async getCourseModules(courseId: number): Promise<CanvasModule[]> {
    return this.getPaginated<CanvasModule>(
      `/api/v1/courses/${courseId}/modules?include[]=items&per_page=100`
    );
  }

  public async getModuleItems(
    courseId: number,
    moduleId: number
  ): Promise<CanvasModuleItem[]> {
    return this.getPaginated<CanvasModuleItem>(
      `/api/v1/courses/${courseId}/modules/${moduleId}/items?per_page=100`
    );
  }

  public async getCourseAssignments(courseId: number): Promise<CanvasAssignment[]> {
    return this.getPaginated<CanvasAssignment>(
      `/api/v1/courses/${courseId}/assignments?include[]=submission&include[]=score_statistics&include[]=submission_comments&per_page=100`
    );
  }

  public async getCourseAssignmentById(
    courseId: number,
    assignmentId: number
  ): Promise<CanvasAssignment> {
    return this.getSingle<CanvasAssignment>(
      `/api/v1/courses/${courseId}/assignments/${assignmentId}?include[]=submission&include[]=score_statistics`
    );
  }

  public async getAnnouncements(courseIds: number[]): Promise<CanvasAnnouncement[]> {
    if (courseIds.length === 0) return [];
    const allAnnouncements: CanvasAnnouncement[] = [];
    // Batch context_codes in groups of 15 to keep URL length safe
    const batchSize = 15;
    for (let i = 0; i < courseIds.length; i += batchSize) {
      const batch = courseIds.slice(i, i + batchSize);
      const contextQuery = batch
        .map((id) => `context_codes[]=course_${id}`)
        .join('&');
      const items = await this.getPaginated<CanvasAnnouncement>(
        `/api/v1/announcements?${contextQuery}&per_page=50`,
        3
      );
      allAnnouncements.push(...items);
    }
    return allAnnouncements;
  }

  public async getCoursePages(courseId: number): Promise<CanvasPage[]> {
    return this.getPaginated<CanvasPage>(
      `/api/v1/courses/${courseId}/pages?per_page=100&sort=updated_at&order=desc`
    );
  }

  public async getCourseQuizzes(courseId: number): Promise<CanvasQuiz[]> {
    return this.getPaginated<CanvasQuiz>(
      `/api/v1/courses/${courseId}/quizzes?per_page=100`
    );
  }
}
