import { CanvasScoreStatistics } from '../canvas/types';

export interface ScoreStatisticalAnalysis {
  score: number;
  pointsPossible: number | null;
  percentage: number | null;
  mean: number;
  median: number | null;
  upperQ: number | null;
  lowerQ: number | null;
  min: number;
  max: number;
  iqr: number | null;
  range: number;
  diffFromMean: number;
  diffFromMedian: number | null;
  diffFromUpperQ: number | null;
  diffFromLowerQ: number | null;
  estimatedSd: number | null;
  estimatedZScore: number | null;
  interpolatedPercentile: number;
  quartileBracket: string;
  distributionBar: string;
}

export function formatSignedDiff(val: number): string {
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(2)}`;
}

/**
 * Computes comprehensive relative statistics for a student's score
 * given Canvas `score_statistics` (min, lower_q, median, upper_q, max, mean).
 */
export function analyzeScoreStatistics(
  score: number,
  pointsPossible: number | null,
  stats: CanvasScoreStatistics
): ScoreStatisticalAnalysis {
  const percentage =
    pointsPossible && pointsPossible > 0 ? (score / pointsPossible) * 100 : null;

  const median = stats.median ?? null;
  const upperQ = stats.upper_q ?? null;
  const lowerQ = stats.lower_q ?? null;
  const min = stats.min;
  const max = stats.max;
  const mean = stats.mean;

  const iqr =
    upperQ !== null && lowerQ !== null ? Math.max(0, upperQ - lowerQ) : null;
  const range = Math.max(0, max - min);

  const diffFromMean = score - mean;
  const diffFromMedian = median !== null ? score - median : null;
  const diffFromUpperQ = upperQ !== null ? score - upperQ : null;
  const diffFromLowerQ = lowerQ !== null ? score - lowerQ : null;

  // Estimate Standard Deviation (SD):
  // Primary: Robust IQR estimator (IQR / 1.34898) blended with Range/4 to account for tails
  let estimatedSd: number | null = null;
  if (iqr !== null && iqr > 0 && range > 0) {
    const sdFromIqr = iqr / 1.34898;
    const sdFromRange = range / 4.0;
    estimatedSd = 0.7 * sdFromIqr + 0.3 * sdFromRange;
  } else if (range > 0) {
    estimatedSd = range / 4.0;
  }

  const estimatedZScore =
    estimatedSd !== null && estimatedSd > 0
      ? (score - mean) / estimatedSd
      : null;

  // Determine Quartile Bracket & Piecewise Interpolated Percentile
  let quartileBracket = '';
  let interpolatedPercentile = 50;

  if (upperQ !== null && lowerQ !== null && median !== null) {
    if (score >= max) {
      quartileBracket = '🏆 Top Score in Class (Max)';
      interpolatedPercentile = 99.9;
    } else if (score >= upperQ) {
      quartileBracket = '🟢 Top 25% (Above Upper Quartile Q3)';
      const span = max - upperQ;
      interpolatedPercentile =
        span > 0 ? 75 + ((score - upperQ) / span) * 25 : 87.5;
    } else if (score >= median) {
      quartileBracket = '🔵 Upper-Middle 25% (Between Median & Q3)';
      const span = upperQ - median;
      interpolatedPercentile =
        span > 0 ? 50 + ((score - median) / span) * 25 : 62.5;
    } else if (score >= lowerQ) {
      quartileBracket = '🟡 Lower-Middle 25% (Between Q1 & Median)';
      const span = median - lowerQ;
      interpolatedPercentile =
        span > 0 ? 25 + ((score - lowerQ) / span) * 25 : 37.5;
    } else if (score > min) {
      quartileBracket = '🔴 Bottom 25% (Below Lower Quartile Q1)';
      const span = lowerQ - min;
      interpolatedPercentile =
        span > 0 ? Math.max(1, ((score - min) / span) * 25) : 12.5;
    } else {
      quartileBracket = '🔴 Lowest Score in Class (Min)';
      interpolatedPercentile = 1.0;
    }
  } else {
    // Fallback when Canvas only provides min, mean, max
    if (score >= max) {
      quartileBracket = '🏆 Top Score in Class (Max)';
      interpolatedPercentile = 99.9;
    } else if (score >= mean) {
      quartileBracket = '🟢 Above Class Mean';
      const span = max - mean;
      interpolatedPercentile =
        span > 0 ? 50 + ((score - mean) / span) * 50 : 75;
    } else {
      quartileBracket = '🟡 Below Class Mean';
      const span = mean - min;
      interpolatedPercentile =
        span > 0 ? Math.max(1, ((score - min) / span) * 50) : 25;
    }
  }

  interpolatedPercentile = Math.min(99.9, Math.max(0.1, interpolatedPercentile));

  const distributionBar = buildAsciiBoxplot(
    score,
    min,
    lowerQ,
    median ?? mean,
    upperQ,
    max
  );

  return {
    score,
    pointsPossible,
    percentage,
    mean,
    median,
    upperQ,
    lowerQ,
    min,
    max,
    iqr,
    range,
    diffFromMean,
    diffFromMedian,
    diffFromUpperQ,
    diffFromLowerQ,
    estimatedSd,
    estimatedZScore,
    interpolatedPercentile,
    quartileBracket,
    distributionBar,
  };
}

/**
 * Builds a compact 24-slot ASCII boxplot showing:
 * - `-` whiskers (Min to Q1, Q3 to Max)
 * - `=` interquartile box (Q1 to Q3)
 * - `|` Median/Mean marker
 * - `★` Your score position
 */
function buildAsciiBoxplot(
  score: number,
  min: number,
  q1: number | null,
  mid: number,
  q3: number | null,
  max: number
): string {
  const width = 24;
  if (max <= min) {
    return `[==========★===========]`;
  }

  const toIdx = (val: number) =>
    Math.min(
      width - 1,
      Math.max(0, Math.round(((val - min) / (max - min)) * (width - 1)))
    );

  const q1Idx = q1 !== null ? toIdx(q1) : toIdx(min + (max - min) * 0.25);
  const q3Idx = q3 !== null ? toIdx(q3) : toIdx(min + (max - min) * 0.75);
  const midIdx = toIdx(mid);
  const scoreIdx = toIdx(score);

  const chars: string[] = [];
  for (let i = 0; i < width; i++) {
    if (i >= q1Idx && i <= q3Idx) {
      chars.push('=');
    } else {
      chars.push('-');
    }
  }

  chars[midIdx] = '|';
  chars[scoreIdx] = '★';

  return `Min [${chars.join('')}] Max`;
}
