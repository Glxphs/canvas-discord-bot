import crypto from 'crypto';
import TurndownService from 'turndown';

const turndown = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
  bulletListMarker: '-',
});

/**
 * Extracts a concise course identifier from Canvas `name` or `course_code`.
 *
 * Tuned for "DEPT1234 (Section)" style course names. If your school names
 * courses differently, this is the function to change. Examples:
 * - "ELEC3300 (L1) - Introduction to Embedded Systems [2026-27 Fall]" -> "ELEC3300 (L1)"
 * - "COMP2012H (L1) Object-Oriented Programming and Data Structures" -> "COMP2012H (L1)"
 * - "MATH1014 (L05, L06) Calculus II" -> "MATH1014 (L05, L06)"
 * - "COMP 3511 (L1) - Operating Systems" -> "COMP3511 (L1)"
 * - "ELEC3300_L1" -> "ELEC3300 (L1)"
 */
export function formatCourseName(name: string, courseCode?: string): string {
  const source = (name || courseCode || '').trim();
  if (!source) return 'Unknown Course';

  // Pattern 1: DEPT 1234A (L1 / LA1 / T1)
  const bracketMatch = source.match(
    /\b([A-Z]{3,5})\s*(\d{4}[A-Z]?)\s*(\([A-Za-z0-9,\s/-]+\))/
  );
  if (bracketMatch) {
    const [, dept, num, section] = bracketMatch;
    return `${dept}${num} ${section.replace(/\s+/g, ' ').trim()}`;
  }

  // Pattern 2: DEPT1234_L1 or DEPT1234-L1
  const underscoreMatch = source.match(
    /\b([A-Z]{3,5})\s*(\d{4}[A-Z]?)[_-]([A-Za-z]+\d+[A-Za-z0-9]*)\b/
  );
  if (underscoreMatch) {
    const [, dept, num, section] = underscoreMatch;
    return `${dept}${num} (${section})`;
  }

  // Pattern 3: Standard course code without section e.g. "ELEC3300 - Embedded Systems"
  const simpleCodeMatch = source.match(/\b([A-Z]{3,5})\s*(\d{4}[A-Z]?)\b/);
  if (simpleCodeMatch) {
    const [, dept, num] = simpleCodeMatch;
    // Check if courseCode has a section in parentheses
    if (courseCode) {
      const secMatch = courseCode.match(/(\([A-Za-z0-9,\s/-]+\))/);
      if (secMatch) {
        return `${dept}${num} ${secMatch[1].trim()}`;
      }
    }
    return `${dept}${num}`;
  }

  // Fallback: take prefix before " - " or "[20" term tag
  const cleaned = source
    .replace(/\s*\[20\d{2}[^\]]*\]\s*/g, '')
    .split(/\s+-\s+/)[0]
    .trim();

  return cleaned.slice(0, 60) || source.slice(0, 60);
}

/**
 * Normalizes a Canvas folder full_name + file display_name into the exact path
 * format shown in the reference screenshot: `course files/Lecture Notes/File.pdf`
 */
export function buildCanvasFilePath(folderFullName: string | undefined, fileName: string): string {
  const folder = (folderFullName || 'course files').replace(/^\/+|\/+$/g, '');
  const cleanFile = fileName.replace(/^\/+/, '');
  return `${folder}/${cleanFile}`;
}

/**
 * Converts Canvas HTML content into clean, readable Discord Markdown,
 * safely truncated to maxLen characters.
 */
export function htmlToDiscordMarkdown(html: string | null | undefined, maxLen = 1800): string {
  if (!html || !html.trim()) return '';
  try {
    // Remove script and style blocks before conversion
    const sanitized = html
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
      .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '');

    let md = turndown.turndown(sanitized);
    // Collapse 3+ consecutive newlines into 2
    md = md.replace(/\n{3,}/g, '\n\n').trim();
    return truncateText(md, maxLen);
  } catch {
    const plain = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return truncateText(plain, maxLen);
  }
}

export function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 3)}...`;
}

export function sha256(content: string | null | undefined): string {
  return crypto
    .createHash('sha256')
    .update(content || '')
    .digest('hex');
}

/**
 * Formats an ISO 8601 date string into Discord's dynamic timestamp syntax:
 * `<t:UNIX:F> (<t:UNIX:R>)`
 */
export function formatDiscordTimestamp(isoDate: string | null | undefined): string {
  if (!isoDate) return 'No due date';
  const ms = Date.parse(isoDate);
  if (Number.isNaN(ms)) return isoDate;
  const unix = Math.floor(ms / 1000);
  return `<t:${unix}:f> (<t:${unix}:R>)`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}
