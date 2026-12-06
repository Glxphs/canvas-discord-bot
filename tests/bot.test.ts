import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CanvasApiError, CanvasClient, parseNextLinkHeader } from '../src/canvas/client';
import { StateDatabase } from '../src/db/database';
import {
  buildDetailedStatEmbed,
  buildFilesEmbed,
  CANVAS_COLORS,
} from '../src/discord/embeds';
import { CanvasPoller } from '../src/monitors';
import {
  buildCanvasFilePath,
  formatCourseName,
  htmlToDiscordMarkdown,
} from '../src/utils/formatters';
import { analyzeScoreStatistics } from '../src/utils/statistics';

describe('Formatters & Helpers', () => {
  it('extracts concise course codes with section numbers', () => {
    assert.equal(
      formatCourseName(
        'ELEC3300 (L1) - Introduction to Embedded Systems [2026-27 Fall]'
      ),
      'ELEC3300 (L1)'
    );
    assert.equal(
      formatCourseName('COMP2012H (L1) Object-Oriented Programming'),
      'COMP2012H (L1)'
    );
    assert.equal(
      formatCourseName('MATH1014 (L05, L06) Calculus II'),
      'MATH1014 (L05, L06)'
    );
    assert.equal(formatCourseName('ELEC3300_L1'), 'ELEC3300 (L1)');
  });

  it('builds exact Canvas file paths matching reference screenshot', () => {
    assert.equal(
      buildCanvasFilePath(
        'course files/Lecture Notes',
        'ELEC3300 - Self-Proposed Project.pdf'
      ),
      'course files/Lecture Notes/ELEC3300 - Self-Proposed Project.pdf'
    );
  });

  it('converts Canvas HTML to clean Discord Markdown', () => {
    const html = '<p>Dear Students,</p><p>Please check <strong>Lab 3</strong>.</p>';
    const md = htmlToDiscordMarkdown(html);
    assert.match(md, /Dear Students,/);
    assert.match(md, /\*\*Lab 3\*\*/);
  });

  it('parses RFC 5988 Link header for pagination', () => {
    const header =
      '<https://canvas.ust.hk/api/v1/courses/123/files?page=1&per_page=100>; rel="current", <https://canvas.ust.hk/api/v1/courses/123/files?page=2&per_page=100>; rel="next"';
    assert.equal(
      parseNextLinkHeader(header),
      'https://canvas.ust.hk/api/v1/courses/123/files?page=2&per_page=100'
    );
    assert.equal(parseNextLinkHeader(null), null);
  });

  it('computes Upper/Lower Quartile, Mean, High, Low, IQR, Z-score & Percentile for /stat', () => {
    const analysis = analyzeScoreStatistics(92, 100, {
      min: 40,
      lower_q: 70,
      median: 80,
      upper_q: 88,
      max: 98,
      mean: 78.5,
    });

    assert.equal(analysis.percentage, 92);
    assert.equal(analysis.upperQ, 88);
    assert.equal(analysis.lowerQ, 70);
    assert.equal(analysis.iqr, 18);
    assert.equal(analysis.range, 58);
    assert.equal(analysis.diffFromMean, 13.5);
    assert.equal(analysis.diffFromUpperQ, 4);
    assert.equal(analysis.diffFromLowerQ, 22);
    assert.match(analysis.quartileBracket, /Top 25%/);
    assert.ok(analysis.interpolatedPercentile > 75 && analysis.interpolatedPercentile < 100);
    assert.ok(analysis.estimatedZScore !== null && analysis.estimatedZScore > 0.8);

    const embed = buildDetailedStatEmbed({
      courseShortName: 'ELEC3300 (L1)',
      assignmentName: 'Midterm Exam',
      htmlUrl: 'https://canvas.ust.hk/courses/3300/assignments/999',
      score: 92,
      pointsPossible: 100,
      stats: {
        min: 40,
        lower_q: 70,
        median: 80,
        upper_q: 88,
        max: 98,
        mean: 78.5,
      },
    }).toJSON();

    assert.equal(embed.title, 'ELEC3300 (L1) — Score Statistics');
    assert.match(embed.description || '', /Upper Quartile \(Q3 \/ 75%\)\*\*: `88`/);
    assert.match(embed.description || '', /Lower Quartile \(Q1 \/ 25%\)\*\*: `70`/);
    assert.match(embed.description || '', /Mean \(Average\)\*\*: `78\.50`/);
  });
});

describe('Discord Embed Builder (Reference Screenshot Verification)', () => {
  it('formats batched files embed identically to the reference screenshot', () => {
    const db = new StateDatabase(':memory:');
    const course = db.upsertCourse({
      id: 45678,
      name: 'ELEC3300 (L1) - Introduction to Embedded Systems',
      course_code: 'ELEC3300 (L1)',
      short_name: 'ELEC3300 (L1)',
    });

    const embed = buildFilesEmbed(course, 'https://canvas.ust.hk', [
      {
        id: 1,
        displayName: 'ELEC3300 - Self-Proposed Project.pdf',
        fullPath:
          'course files/Lecture Notes/ELEC3300 - Self-Proposed Project.pdf',
        size: 1024,
        url: 'https://canvas.ust.hk/courses/45678/files/1',
      },
      {
        id: 2,
        displayName: 'ELEC3300_08-ADC-Motor Interface.pdf',
        fullPath:
          'course files/Lecture Notes/ELEC3300_08-ADC-Motor Interface.pdf',
        size: 2048,
        url: 'https://canvas.ust.hk/courses/45678/files/2',
      },
      {
        id: 3,
        displayName: 'ELEC3300_07-Timer.pdf',
        fullPath: 'course files/Lecture Notes/ELEC3300_07-Timer.pdf',
        size: 3072,
        url: 'https://canvas.ust.hk/courses/45678/files/3',
      },
    ]);

    const json = embed.toJSON();
    assert.equal(json.title, 'ELEC3300 (L1) Files');
    assert.equal(json.color, CANVAS_COLORS.RED);
    assert.equal(json.url, 'https://canvas.ust.hk/courses/45678/files');
    assert.equal(
      json.description,
      [
        '3 new file(s)',
        '',
        '`course files/Lecture Notes/ELEC3300 - Self-Proposed Project.pdf`,',
        '`course files/Lecture Notes/ELEC3300_08-ADC-Motor Interface.pdf`,',
        '`course files/Lecture Notes/ELEC3300_07-Timer.pdf`',
      ].join('\n')
    );
    db.close();
  });
});

describe('CanvasPoller End-to-End Baseline Seeding & Diff Detection', () => {
  it('silently seeds on Cycle 1 and emits embeds only for new updates on Cycle 2', async () => {
    const db = new StateDatabase(':memory:');

    let currentFiles = [
      {
        id: 101,
        folder_id: 10,
        display_name: 'Syllabus.pdf',
        filename: 'Syllabus.pdf',
        url: 'https://canvas.ust.hk/files/101/download',
        size: 5000,
        created_at: '2026-09-01T08:00:00Z',
        updated_at: '2026-09-01T08:00:00Z',
      },
    ];

    let currentAssignments = [
      {
        id: 501,
        course_id: 3300,
        name: 'Lab 1: GPIO Control',
        description: '<p>Submit your C code.</p>',
        created_at: '2026-09-05T00:00:00Z',
        updated_at: '2026-09-05T00:00:00Z',
        due_at: '2026-12-01T15:59:00Z',
        lock_at: null,
        unlock_at: null,
        points_possible: 100,
        html_url: 'https://canvas.ust.hk/courses/3300/assignments/501',
        submission: {
          id: 9001,
          assignment_id: 501,
          score: null as number | null,
          grade: null as string | null,
          submitted_at: '2026-09-10T10:00:00Z',
          graded_at: null as string | null,
          workflow_state: 'submitted' as const,
          submission_comments: [],
        },
        score_statistics: undefined as
          | { min: number; max: number; mean: number; median?: number }
          | undefined,
      },
    ];

    const mockClient = {
      baseUrl: 'https://canvas.ust.hk',
      getActiveCourses: async () => [
        {
          id: 3300,
          name: 'ELEC3300 (L1) - Introduction to Embedded Systems [2026-27 Fall]',
          course_code: 'ELEC3300 (L1)',
        },
      ],
      getCourseFolders: async () => [
        {
          id: 10,
          name: 'Lecture Notes',
          full_name: 'course files/Lecture Notes',
          context_id: 3300,
          context_type: 'Course',
          parent_folder_id: null,
          created_at: '2026-09-01T00:00:00Z',
          updated_at: '2026-09-01T00:00:00Z',
        },
      ],
      getCourseFiles: async () => currentFiles,
      getCourseModules: async () => [],
      getCourseAssignments: async () => currentAssignments,
      getAnnouncements: async () => [],
      getCoursePages: async () => [],
      getCourseQuizzes: async () => [],
    } as unknown as CanvasClient;

    const poller = new CanvasPoller(mockClient, db, [24, 6]);

    // Cycle 1: Initial Baseline Seeding -> Must emit 0 notifications
    const cycle1 = await poller.runPollCycle();
    assert.equal(cycle1.seededCourses.length, 1);
    assert.equal(cycle1.seededCourses[0], 'ELEC3300 (L1)');
    assert.equal(cycle1.courseEmbeds.length, 0);
    assert.equal(cycle1.gradeEmbeds.length, 0);

    // Simulate professor uploading 2 new files & releasing Lab 1 grade with statistics
    currentFiles = [
      ...currentFiles,
      {
        id: 102,
        folder_id: 10,
        display_name: 'ELEC3300_07-Timer.pdf',
        filename: 'ELEC3300_07-Timer.pdf',
        url: 'https://canvas.ust.hk/files/102/download',
        size: 12000,
        created_at: '2026-11-04T10:00:00Z',
        updated_at: '2026-11-04T10:00:00Z',
      },
      {
        id: 103,
        folder_id: 10,
        display_name: 'ELEC3300_08-ADC-Motor Interface.pdf',
        filename: 'ELEC3300_08-ADC-Motor Interface.pdf',
        url: 'https://canvas.ust.hk/files/103/download',
        size: 15000,
        created_at: '2026-11-04T10:01:00Z',
        updated_at: '2026-11-04T10:01:00Z',
      },
    ];

    currentAssignments = [
      {
        ...currentAssignments[0],
        submission: {
          ...currentAssignments[0].submission,
          score: 95,
          grade: '95',
          graded_at: '2026-11-04T11:00:00Z',
          workflow_state: 'graded',
        },
        score_statistics: {
          mean: 84.5,
          median: 86.0,
          max: 100,
          min: 52,
        },
      },
    ];

    // Cycle 2: Should detect the 2 new files (batched into 1 embed) + 1 grade update
    const cycle2 = await poller.runPollCycle();
    assert.equal(cycle2.courseEmbeds.length, 1);
    assert.equal(cycle2.gradeEmbeds.length, 1);

    const fileEmbedJson = cycle2.courseEmbeds[0].toJSON();
    assert.equal(fileEmbedJson.title, 'ELEC3300 (L1) Files');
    assert.match(fileEmbedJson.description || '', /2 new file\(s\)/);
    assert.match(
      fileEmbedJson.description || '',
      /`course files\/Lecture Notes\/ELEC3300_07-Timer\.pdf`/
    );

    const gradeEmbedJson = cycle2.gradeEmbeds[0].toJSON();
    assert.equal(gradeEmbedJson.title, 'ELEC3300 (L1) Grades');
    assert.match(gradeEmbedJson.description || '', /95 \/ 100 \(95\.0%\)/);
    assert.match(gradeEmbedJson.description || '', /Mean: `84\.50`/);

    // Cycle 3: No changes -> 0 embeds
    const cycle3 = await poller.runPollCycle();
    assert.equal(cycle3.courseEmbeds.length, 0);
    assert.equal(cycle3.gradeEmbeds.length, 0);

    db.close();
  });

  it('gracefully falls back to module file discovery when /files returns 403 Forbidden', async () => {
    const db = new StateDatabase(':memory:');
    let moduleItems: Array<{
      id: number;
      module_id: number;
      title: string;
      type: 'File';
      content_id: number;
    }> = [];

    const mockClient = {
      baseUrl: 'https://canvas.ust.hk',
      getActiveCourses: async () => [
        {
          id: 2011,
          name: 'COMP2011 (L1) - Programming with C++',
          course_code: 'COMP2011 (L1)',
        },
      ],
      getCourseFolders: async () => {
        throw new CanvasApiError(403, '/folders', 'Forbidden');
      },
      getCourseFiles: async () => {
        throw new CanvasApiError(403, '/files', 'Forbidden');
      },
      getCourseModules: async () => [
        {
          id: 77,
          name: 'Week 1 Lecture',
          items: moduleItems,
        },
      ],
      getCourseFileById: async (_courseId: number, fileId: number) => ({
        id: fileId,
        folder_id: 99,
        display_name: 'Lecture01_Intro.pdf',
        filename: 'Lecture01_Intro.pdf',
        url: 'https://canvas.ust.hk/files/555',
        size: 4096,
        created_at: '2026-11-04T12:00:00Z',
        updated_at: '2026-11-04T12:00:00Z',
      }),
      getFolderById: async () => ({
        id: 99,
        name: 'Lectures',
        full_name: 'course files/Lectures',
        context_id: 2011,
        context_type: 'Course',
        parent_folder_id: null,
        created_at: '2026-09-01T00:00:00Z',
        updated_at: '2026-09-01T00:00:00Z',
      }),
      getCourseAssignments: async () => [],
      getAnnouncements: async () => [],
      getCoursePages: async () => [],
      getCourseQuizzes: async () => [],
    } as unknown as CanvasClient;

    const poller = new CanvasPoller(mockClient, db, [24, 6]);

    // Cycle 1: Seeds course and sets files_restricted = 1
    await poller.runPollCycle();
    assert.equal(db.getCourse(2011)?.files_restricted, 1);

    // Cycle 2: Instructor adds a File inside Week 1 Lecture module
    moduleItems = [
      {
        id: 888,
        module_id: 77,
        title: 'Lecture 1 Slides',
        type: 'File',
        content_id: 555,
      },
    ];

    const cycle2 = await poller.runPollCycle();
    assert.equal(cycle2.courseEmbeds.length, 1);
    const embedJson = cycle2.courseEmbeds[0].toJSON();
    assert.equal(embedJson.title, 'COMP2011 (L1) Files');
    assert.match(
      embedJson.description || '',
      /`course files\/Lectures\/Lecture01_Intro\.pdf`/
    );

    db.close();
  });
});
