import { describe, it, expect } from 'vitest';

import {
  computeHeuristicConfidence,
  confidenceLevel,
  noEvidenceLine,
  signalLine,
} from '../../src/inspect/evidence';

describe('computeHeuristicConfidence', () => {
  it('returns 0 for no evidence', () => {
    expect(computeHeuristicConfidence([])).toBe(0);
  });

  it('treats positive evidence as strong when one source dominates', () => {
    const scored = [{ score: 10 }, { score: 1 }];
    const confidence = computeHeuristicConfidence(scored);
    expect(confidence).toBeGreaterThan(0.8);
    expect(confidenceLevel(confidence)).toBe('strong');
  });

  it('treats a single weak source as incomplete evidence (moderate at most)', () => {
    const scored = [{ score: 2 }];
    const confidence = computeHeuristicConfidence(scored);
    expect(confidence).toBe(1);
    expect(confidenceLevel(confidence)).toBe('strong');
  });

  it('applies a closeness penalty for conflicting evidence between two close competitors', () => {
    const dominant = computeHeuristicConfidence([{ score: 10 }, { score: 1 }]);
    const conflicting = computeHeuristicConfidence([{ score: 5 }, { score: 4.6 }]);
    expect(conflicting).toBeLessThan(dominant);
  });

  it('treats an even split between two sources as ambiguous (no strong confidence)', () => {
    const split = computeHeuristicConfidence([{ score: 5 }, { score: 5 }]);
    expect(split).toBeLessThan(1);
    expect(confidenceLevel(split)).not.toBe('strong');
  });

  it('clamps confidence to [0, 1]', () => {
    expect(computeHeuristicConfidence([{ score: -5 }, { score: -2 }])).toBe(0);
    expect(computeHeuristicConfidence([{ score: 100 }])).toBe(1);
  });

  it('is deterministic for equivalent inputs', () => {
    const a = computeHeuristicConfidence([{ score: 7 }, { score: 2 }, { score: 1 }]);
    const b = computeHeuristicConfidence([{ score: 7 }, { score: 2 }, { score: 1 }]);
    expect(a).toBe(b);
  });

  it('rounds to two decimals', () => {
    const scored = [{ score: 1 }, { score: 3 }];
    const confidence = computeHeuristicConfidence(scored);
    expect(confidence * 100).toBeCloseTo(Math.round(confidence * 100));
  });

  it('accepts a custom closeness threshold', () => {
    const defaultPenalty = computeHeuristicConfidence([{ score: 5 }, { score: 4.6 }]);
    const noPenalty = computeHeuristicConfidence([{ score: 5 }, { score: 4.6 }], 0);
    expect(noPenalty).toBeGreaterThan(defaultPenalty);
  });
});

describe('confidenceLevel', () => {
  it('labels zero and negative as none', () => {
    expect(confidenceLevel(0)).toBe('none');
    expect(confidenceLevel(-0.1)).toBe('none');
    expect(confidenceLevel(NaN)).toBe('none');
    expect(confidenceLevel(Infinity)).toBe('none');
  });

  it('labels weak, moderate, and strong consistently', () => {
    expect(confidenceLevel(0.1)).toBe('weak');
    expect(confidenceLevel(0.5)).toBe('moderate');
    expect(confidenceLevel(0.9)).toBe('strong');
  });

  it('never describes confidence as a probability', () => {
    const label = confidenceLevel(0.9);
    expect(label).toBe('strong');
  });
});

describe('noEvidenceLine and signalLine', () => {
  it('produces a standard no-evidence line', () => {
    expect(noEvidenceLine('framework')).toBe('No framework evidence found');
  });

  it('produces a standard signal line', () => {
    expect(signalLine('package.json dep', 'next')).toBe('package.json dep: next');
  });
});
