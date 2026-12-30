import { describe, expect, it } from 'vitest';
import { matrixToTransform, transformArc } from '../../plugins/_transforms.js';

/** @type {import('../../plugins/_transforms.js').TransformParams} */
const params = {
  floatPrecision: 3,
  transformPrecision: 5,
  matrixToTransform: true,
  shortTranslate: true,
  shortScale: true,
  shortRotate: true,
  removeUseless: true,
  collapseIntoOne: true,
  leadingZero: true,
  negativeExtraSpace: false,
  convertToShorts: true,
};

/**
 * Some tests live here instead of in test SVGs because the output
 * is longer, so SVGO doesn't actually use it.
 */
describe('should correctly simplify transforms', () => {
  it('matrix(0, -1, 99, 0, 0, 0)', () => {
    const matrix = {
      name: 'matrix',
      data: [0, -1, 99, 0, 0, 0],
    };

    expect(matrixToTransform(matrix, params)).toStrictEqual([
      {
        name: 'rotate',
        data: [-90],
      },
      {
        name: 'scale',
        data: [1, 99],
      },
    ]);
  });

  it('matrix(0, 1, 1, 0, 0, 0)', () => {
    const matrix = {
      name: 'matrix',
      data: [0, 1, 1, 0, 0, 0],
    };

    expect(matrixToTransform(matrix, params)).toStrictEqual([
      {
        name: 'rotate',
        data: [90],
      },
      {
        name: 'scale',
        data: [1, -1],
      },
    ]);
  });
});

describe('transformArc sweep flag', () => {
  it('flips sweep flag when determinant is negative even if diagonal entries are zero', () => {
    // rotate(90) scale(-1 1) -> matrix(0 -1 -1 0 0 0), det = -1
    const arc1 = [10, 10, 0, 0, 1, 10, 10];
    transformArc([0, 0], arc1, [0, -1, -1, 0, 0, 0]);
    expect(arc1[4]).toBe(0);

    // scale(-1 1) rotate(90) -> matrix(0 1 1 0 0 0), det = -1
    const arc2 = [10, 10, 0, 0, 0, 10, 10];
    transformArc([0, 0], arc2, [0, 1, 1, 0, 0, 0]);
    expect(arc2[4]).toBe(1);
  });

  it('preserves sweep flag when determinant is positive even if diagonal entries have opposite signs', () => {
    // rotate(120) skewX(60) -> a = -0.5, d = 1, det = +1
    const arc = [10, 10, 0, 0, 1, 10, 10];
    transformArc([0, 0], arc, [-0.5, Math.sqrt(3) / 2, -Math.sqrt(3), 1, 0, 0]);
    expect(arc[4]).toBe(1);
  });

  it('handles axis-aligned reflections and rotations', () => {
    // scale(-1 1), det = -1 -> flip
    const arcFlip = [10, 10, 0, 0, 1, 10, 10];
    transformArc([0, 0], arcFlip, [-1, 0, 0, 1, 0, 0]);
    expect(arcFlip[4]).toBe(0);

    // scale(-1 -1), det = +1 -> preserve
    const arcKeep = [10, 10, 0, 0, 1, 10, 10];
    transformArc([0, 0], arcKeep, [-1, 0, 0, -1, 0, 0]);
    expect(arcKeep[4]).toBe(1);
  });
});
