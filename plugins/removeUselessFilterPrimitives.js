import { detachNodeFromParent } from '../lib/xast.js';
import { visit, visitSkip } from '../lib/util/visit.js';
import { collectStylesheet, computeStyle } from '../lib/style.js';
import { hasScripts } from '../lib/svgo/tools.js';
import { elemsGroups } from './_collections.js';

export const name = 'removeUselessFilterPrimitives';
export const description =
  'removes filter primitives that blend their input with a transparent flood';

/**
 * @typedef {{ standard: string }} StandardInput
 * @typedef {StandardInput | Primitive} Target
 *
 * @typedef Input
 * @property {import('../lib/types.js').XastElement} holder
 *   Element that holds the attribute: the primitive, or an `<feMergeNode>`.
 * @property {'in' | 'in2'} attr
 * @property {Target} target
 *
 * @typedef Primitive
 * @property {import('../lib/types.js').XastElement} node
 * @property {Input[]} inputs
 * @property {string=} result
 */

const standardInputs = new Set([
  'SourceGraphic',
  'SourceAlpha',
  'BackgroundImage',
  'BackgroundAlpha',
  'FillPaint',
  'StrokePaint',
]);

const noInputPrimitives = new Set(['feFlood', 'feImage', 'feTurbulence']);
const twoInputPrimitives = new Set([
  'feBlend',
  'feComposite',
  'feDisplacementMap',
]);

/** Primitives whose children are part of their definition. */
const primitivesWithChildren = new Set([
  'feComponentTransfer',
  'feDiffuseLighting',
  'feMerge',
  'feSpecularLighting',
]);

const subregionAttrs = ['x', 'y', 'width', 'height'];

/**
 * Removes filter primitives that leave their input unchanged: an `<feBlend>`
 * in `normal` mode or an `<feComposite>` with the `over` operator where one
 * input is a fully transparent `<feFlood>` outputs its other input unchanged,
 * so references to it can point at that input instead. Transparent floods
 * that nothing references any more are removed too.
 *
 * Design tools such as Figma wrap effects in these, e.g. a layer blur is
 * exported as a transparent flood, a blend of the source graphic over it, and
 * the blur. This reduces it to the blur alone.
 *
 * A filter is left alone if the rewrite can't be proven to give the same
 * result: when it inherits or shares primitives through `href`, references an
 * unknown result, or when removing a primitive would
 * change the default subregion of a primitive that consumes it.
 *
 * @author Ali Ebrahim
 *
 * @type {import('../lib/types.js').Plugin}
 * @see https://www.w3.org/TR/filter-effects-1/#feBlendElement
 * @see https://www.w3.org/TR/filter-effects-1/#FilterPrimitiveSubRegion
 */
export const fn = (root) => {
  /** @type {Set<string>} */
  const hrefTargets = new Set();
  let deoptimized = false;
  visit(root, {
    element: {
      enter: (node) => {
        // Animations can target a primitive from anywhere in the document,
        // e.g. an <animate href="#flood"> that makes a flood opaque.
        if (
          node.name === 'style' ||
          elemsGroups.animation.has(node.name) ||
          hasScripts(node)
        ) {
          deoptimized = true;
        }
        const href = node.attributes.href ?? node.attributes['xlink:href'];
        if (node.name === 'filter' && href != null && href.startsWith('#')) {
          hrefTargets.add(href.slice(1));
        }
      },
    },
  });
  if (deoptimized) {
    return null;
  }

  const stylesheet = collectStylesheet(root);

  return {
    element: {
      enter: (node) => {
        if (node.name !== 'filter') {
          return;
        }
        if (
          node.attributes.href == null &&
          node.attributes['xlink:href'] == null &&
          (node.attributes.id == null || !hrefTargets.has(node.attributes.id))
        ) {
          optimizeFilter(node, stylesheet);
        }
        return visitSkip;
      },
    },
  };
};

/**
 * @param {import('../lib/types.js').XastElement} filter
 * @param {import('../lib/types.js').Stylesheet} stylesheet
 */
const optimizeFilter = (filter, stylesheet) => {
  const primitives = parsePrimitives(filter);
  if (primitives == null || primitives.length === 0) {
    return;
  }

  let list = primitives;
  let changed = true;
  while (changed) {
    changed = false;
    for (const primitive of list) {
      const replacement = identityInput(primitive, stylesheet);
      if (replacement == null) {
        continue;
      }
      const next = without(list, primitive, replacement);
      if (
        next != null &&
        canWrite(next, outputOf(list, primitive, replacement))
      ) {
        list = next;
        changed = true;
        break;
      }
    }
    for (const primitive of list) {
      if (
        isTransparentFlood(primitive.node, stylesheet) &&
        !isReferenced(list, primitive)
      ) {
        const next = without(list, primitive, null);
        if (next != null && canWrite(next, list[list.length - 1])) {
          list = next;
          changed = true;
          break;
        }
      }
    }
  }

  if (list.length === primitives.length) {
    return;
  }
  write(list);
  const kept = new Set(list.map((primitive) => primitive.node));
  for (const primitive of primitives) {
    if (!kept.has(primitive.node)) {
      detachNodeFromParent(primitive.node, filter);
    }
  }
};

/**
 * Reads the primitives of a filter and resolves their inputs.
 *
 * @param {import('../lib/types.js').XastElement} filter
 * @returns {?Primitive[]} Null if the filter can't be safely optimized.
 */
const parsePrimitives = (filter) => {
  /** @type {Primitive[]} */
  const primitives = [];
  for (const child of filter.children) {
    if (child.type !== 'element') {
      continue;
    }
    if (!elemsGroups.filterPrimitive.has(child.name)) {
      return null;
    }
    /** @type {Array<{ holder: import('../lib/types.js').XastElement, attr: 'in' | 'in2' }>} */
    const slots = [];
    for (const grandchild of child.children) {
      if (grandchild.type !== 'element') {
        continue;
      }
      if (!primitivesWithChildren.has(child.name)) {
        return null;
      }
      if (child.name === 'feMerge') {
        if (grandchild.name !== 'feMergeNode' || grandchild.children.length) {
          return null;
        }
        slots.push({ holder: grandchild, attr: 'in' });
      } else if (grandchild.children.length) {
        return null;
      }
    }
    if (child.name !== 'feMerge' && !noInputPrimitives.has(child.name)) {
      slots.push({ holder: child, attr: 'in' });
      if (twoInputPrimitives.has(child.name)) {
        slots.push({ holder: child, attr: 'in2' });
      }
    }
    /** @type {Input[]} */
    const inputs = [];
    for (const { holder, attr } of slots) {
      const target = resolve(
        primitives,
        primitives.length,
        holder.attributes[attr],
      );
      if (target == null) {
        return null;
      }
      inputs.push({ holder, attr, target });
    }
    primitives.push({ node: child, inputs, result: child.attributes.result });
  }
  return primitives;
};

/**
 * Resolves an `in` or `in2` value as seen by the primitive at `index`.
 *
 * @param {Primitive[]} list
 * @param {number} index
 * @param {string | undefined} value
 * @returns {?Target}
 */
const resolve = (list, index, value) => {
  const name = value?.trim();
  if (name == null || name === '') {
    return index === 0 ? { standard: 'SourceGraphic' } : list[index - 1];
  }
  if (standardInputs.has(name)) {
    return { standard: name };
  }
  for (let i = index - 1; i >= 0; i--) {
    if (list[i].result === name) {
      return list[i];
    }
  }
  return null;
};

/**
 * @param {Target} a
 * @param {Target} b
 */
const sameTarget = (a, b) =>
  a === b || ('standard' in a && 'standard' in b && a.standard === b.standard);

/**
 * @param {import('../lib/types.js').XastElement} node
 * @param {import('../lib/types.js').Stylesheet} stylesheet
 */
const isTransparentFlood = (node, stylesheet) => {
  if (node.name !== 'feFlood') {
    return false;
  }
  // CSS property names are case-insensitive, but computeStyle only reads
  // lowercase ones, so it would miss e.g. FLOOD-OPACITY:1.
  for (const match of (node.attributes.style ?? '').matchAll(
    /flood-(?:opacity|color)/gi,
  )) {
    if (match[0] !== match[0].toLowerCase()) {
      return false;
    }
  }
  const style = computeStyle(stylesheet, node);
  const opacity = style['flood-opacity'];
  const color = style['flood-color'];
  if (opacity?.type === 'static') {
    const value = opacity.value.trim();
    const number = Number(value.endsWith('%') ? value.slice(0, -1) : value);
    if (value !== '' && number <= 0) {
      return true;
    }
  }
  return (
    color?.type === 'static' &&
    color.value.trim().toLowerCase() === 'transparent'
  );
};

/**
 * If the primitive outputs one of its inputs unchanged, returns that input.
 *
 * @param {Primitive} primitive
 * @param {import('../lib/types.js').Stylesheet} stylesheet
 * @returns {?Target}
 */
const identityInput = (primitive, stylesheet) => {
  const { node, inputs } = primitive;
  const isNormalBlend =
    node.name === 'feBlend' &&
    (node.attributes.mode == null || node.attributes.mode.trim() === 'normal');
  const isOverComposite =
    node.name === 'feComposite' &&
    (node.attributes.operator == null ||
      node.attributes.operator.trim() === 'over');
  if (!isNormalBlend && !isOverComposite) {
    return null;
  }
  if (subregionAttrs.some((attr) => node.attributes[attr] != null)) {
    return null;
  }
  const [top, bottom] = inputs.map((input) => input.target);
  for (const [flood, other] of [
    [bottom, top],
    [top, bottom],
  ]) {
    if (
      !('standard' in flood) &&
      isTransparentFlood(flood.node, stylesheet) &&
      // The primitive's default subregion is the union of its inputs'. It
      // only stays the same without the flood if the other input already
      // covers the whole filter region.
      hasFullSubregion(other)
    ) {
      return other;
    }
  }
  return null;
};

/**
 * Whether the target's subregion is the whole filter region.
 *
 * @param {Target} target
 * @returns {boolean}
 */
const hasFullSubregion = (target) => {
  if ('standard' in target) {
    return true;
  }
  if (subregionAttrs.some((attr) => target.node.attributes[attr] != null)) {
    return false;
  }
  if (target.inputs.length === 0) {
    return true;
  }
  return target.inputs.some((input) => hasFullSubregion(input.target));
};

/**
 * @param {Primitive[]} list
 * @param {Primitive} primitive
 */
const isReferenced = (list, primitive) =>
  list[list.length - 1] === primitive ||
  list.some((other) =>
    other.inputs.some((input) => input.target === primitive),
  );

/**
 * The filter's output once the primitive is replaced.
 *
 * @param {Primitive[]} list
 * @param {Primitive} primitive
 * @param {Target} replacement
 * @returns {Target}
 */
const outputOf = (list, primitive, replacement) => {
  const output = list[list.length - 1];
  return output === primitive ? replacement : output;
};

/**
 * Returns the list without the primitive, with references to it pointing at
 * the replacement.
 *
 * @param {Primitive[]} list
 * @param {Primitive} primitive
 * @param {?Target} replacement
 * @returns {?Primitive[]}
 */
const without = (list, primitive, replacement) => {
  /** @type {Map<Primitive, Primitive>} */
  const copies = new Map();
  /** @type {(target: Target) => ?Target} */
  const map = (target) => {
    if (target === primitive) {
      return replacement == null ? null : map(replacement);
    }
    return 'standard' in target ? target : (copies.get(target) ?? null);
  };
  /** @type {Primitive[]} */
  const result = [];
  for (const other of list) {
    if (other === primitive) {
      continue;
    }
    /** @type {Input[]} */
    const inputs = [];
    for (const input of other.inputs) {
      const target = map(input.target);
      if (target == null) {
        return null;
      }
      inputs.push({ ...input, target });
    }
    /** @type {Primitive} */
    const copy = { node: other.node, inputs, result: other.result };
    // The replacement takes over the removed primitive's name, so references
    // to that name keep working.
    if (other === replacement && copy.result == null) {
      copy.result = primitive.result;
    }
    copies.set(other, copy);
    result.push(copy);
  }
  return result;
};

/**
 * Whether every input and the filter's output can be expressed with the
 * existing `result` names.
 *
 * @param {Primitive[]} list
 * @param {Target} output
 */
const canWrite = (list, output) => {
  const last = list[list.length - 1];
  if (last == null || !sameTarget(last, findCopy(list, output))) {
    return false;
  }
  return list.every((primitive, index) =>
    primitive.inputs.every((input) => attrValue(list, index, input) !== null),
  );
};

/**
 * Finds the copy in `list` of a primitive from an earlier list, by node.
 *
 * @param {Primitive[]} list
 * @param {Target} target
 * @returns {Target}
 */
const findCopy = (list, target) =>
  'standard' in target
    ? target
    : (list.find((primitive) => primitive.node === target.node) ?? target);

/**
 * The value the input's attribute should have: the existing value if it still
 * resolves to the target, otherwise the target's name, or null if the target
 * can't be named from here.
 *
 * @param {Primitive[]} list
 * @param {number} index
 * @param {Input} input
 * @returns {string | undefined | null}
 */
const attrValue = (list, index, input) => {
  const current = input.holder.attributes[input.attr];
  const resolved = resolve(list, index, current);
  if (resolved != null && sameTarget(resolved, input.target)) {
    return current;
  }
  const name =
    'standard' in input.target ? input.target.standard : input.target.result;
  if (name == null) {
    return null;
  }
  const named = resolve(list, index, name);
  return named != null && sameTarget(named, input.target) ? name : null;
};

/**
 * Writes the inputs, and the names that inherited ones are referenced by.
 *
 * @param {Primitive[]} list
 */
const write = (list) => {
  /** @type {Set<string>} */
  const used = new Set();
  list.forEach((primitive, index) => {
    for (const input of primitive.inputs) {
      const value = attrValue(list, index, input);
      if (value != null) {
        input.holder.attributes[input.attr] = value;
        used.add(value.trim());
      }
    }
  });
  for (const primitive of list) {
    if (
      primitive.node.attributes.result == null &&
      primitive.result != null &&
      used.has(primitive.result)
    ) {
      primitive.node.attributes.result = primitive.result;
    }
  }
};
