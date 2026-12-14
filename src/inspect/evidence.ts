/**
 * Shared evidence and confidence semantics for repository-intelligence detectors.
 *
 * Confidence is a heuristic evidence-strength score (0–1), not a statistical
 * probability or a scientific certainty. It expresses how strongly the
 * identifiable evidence supports a detector's conclusion.
 *
 * Confidence is deterministic for an equivalent repository state and is always
 * explainable: every non-zero confidence is paired with an `evidence` array
 * whose entries identify the concrete signals that contributed.
 */

/** Closed vocabulary of confidence strength labels. */
export type ConfidenceLevel = 'none' | 'weak' | 'moderate' | 'strong';

/** Default threshold for treating two evidence sources as "close" competitors. */
const DEFAULT_CLOSENESS_THRESHOLD = 0.2;

/** Thresholds are fixed so equivalent inputs always yield the same label. */
const CONFIDENCE_THRESHOLDS = {
  weak: 0.33,
  moderate: 0.66,
} as const;

/**
 * Describes a confidence value as a human-readable evidence-strength label.
 *
 * Never presents the numeric score as a probability.
 */
export function confidenceLevel(confidence: number): ConfidenceLevel {
  if (!Number.isFinite(confidence) || confidence <= 0) return 'none';
  if (confidence < CONFIDENCE_THRESHOLDS.weak) return 'weak';
  if (confidence < CONFIDENCE_THRESHOLDS.moderate) return 'moderate';
  return 'strong';
}

/**
 * Computes a deterministic heuristic confidence score (0–1) from scored
 * evidence entries.
 *
 * The score is the ratio of the highest-scoring evidence source to the total
 * score, reduced slightly when the top two sources are close (so an ambiguous
 * split between two competing signals does not read as strong support for
 * either). The result is clamped to [0, 1] and rounded to two decimals so
 * equivalent repository states produce identical values across environments.
 *
 * @param scored - Non-empty array of scored evidence entries, sorted
 *   descending by score. Empty input returns 0.
 * @param closenessThreshold - When the top two scores are within this
 *   relative gap of the primary, apply a small penalty (default 0.2).
 */
export function computeHeuristicConfidence(
  scored: readonly { score: number }[],
  closenessThreshold = DEFAULT_CLOSENESS_THRESHOLD,
): number {
  if (scored.length === 0) return 0;

  const total = scored.reduce((sum, s) => sum + s.score, 0);
  if (!Number.isFinite(total) || total <= 0) return 0;

  const primary = scored[0].score;
  const ratio = primary / total;

  const second = scored[1]?.score ?? 0;
  const closenessPenalty =
    second > 0 && (primary - second) / primary < closenessThreshold ? 0.12 : 0;

  const confidence = Math.max(0, Math.min(1, ratio - closenessPenalty));
  return Math.round(confidence * 100) / 100;
}

/**
 * Standard evidence line for a detector that found nothing.
 */
export function noEvidenceLine(detector: string): string {
  return `No ${detector} evidence found`;
}

/**
 * Standard evidence line for a single identified signal.
 */
export function signalLine(kind: string, detail: string): string {
  return `${kind}: ${detail}`;
}
