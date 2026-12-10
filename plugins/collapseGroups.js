import {
  collectStylesheet,
  computeStyle,
  parseStyleDeclarations,
} from '../lib/style.js';
import { elemsGroups, inheritableAttrs } from './_collections.js';

export const name = 'collapseGroups';
export const description = 'collapses useless groups';

/**
 * @param {import('../lib/types.js').XastNode} node
 * @param {string} name
 * @returns {boolean}
 */
const hasAnimatedAttr = (node, name) => {
  if (node.type === 'element') {
    if (
      elemsGroups.animation.has(node.name) &&
      node.attributes.attributeName === name
    ) {
      return true;
    }
    for (const child of node.children) {
      if (hasAnimatedAttr(child, name)) {
        return true;
      }
    }
  }
  return false;
};

/**
 * Shorthand properties in a group's inline style that also set the listed
 * longhand properties on the child.
 *
 * @type {Record<string, string[]>}
 */
const styleShorthands = {
  marker: ['marker-start', 'marker-mid', 'marker-end'],
  font: [
    'font-style',
    'font-variant',
    'font-weight',
    'font-stretch',
    'font-size',
    'line-height',
    'font-family',
  ],
};

/**
 * Moving a group's inline style onto its child raises the declarations above
 * the child's own presentation attributes and stylesheet rules, which they
 * previously only inherited through. If the child sets any of the same
 * properties itself to a different value, the move would change rendering.
 *
 * @param {import('../lib/types.js').Stylesheet} stylesheet
 * @param {string} style
 * @param {import('../lib/types.js').XastElement} child
 * @returns {boolean}
 */
const styleConflictsWithChild = (stylesheet, style, child) => {
  const childStyle = computeStyle(stylesheet, child);
  for (const { name, value } of parseStyleDeclarations(style)) {
    if (name === 'all') {
      if (Object.keys(child.attributes).length !== 0) {
        return true;
      }
      continue;
    }
    for (const prop of [name, ...(styleShorthands[name] || [])]) {
      if (hasAnimatedAttr(child, prop)) {
        return true;
      }
      const attrValue = child.attributes[prop];
      if (attrValue != null && attrValue !== value && attrValue !== 'inherit') {
        return true;
      }
      const computed = childStyle[prop];
      if (computed != null && !computed.inherited) {
        if (
          computed.type === 'dynamic' ||
          (computed.value !== value && computed.value !== 'inherit')
        ) {
          return true;
        }
      }
    }
  }
  return false;
};

/**
 * Collapse useless groups.
 *
 * @example
 * <g>
 *     <g attr1="val1">
 *         <path d="..."/>
 *     </g>
 * </g>
 *  ⬇
 * <g>
 *     <g>
 *         <path attr1="val1" d="..."/>
 *     </g>
 * </g>
 *  ⬇
 * <path attr1="val1" d="..."/>
 *
 * @author Kir Belevich
 *
 * @type {import('../lib/types.js').Plugin}
 * @since 0.0.1
 */
export const fn = (root) => {
  const stylesheet = collectStylesheet(root);

  return {
    element: {
      exit: (node, parentNode) => {
        if (parentNode.type === 'root' || parentNode.name === 'switch') {
          return;
        }
        // non-empty groups
        if (node.name !== 'g' || node.children.length === 0) {
          return;
        }

        // move group attributes to the single child element
        if (
          Object.keys(node.attributes).length !== 0 &&
          node.children.length === 1
        ) {
          const firstChild = node.children[0];
          const nodeHasFilter = !!(
            node.attributes.filter || computeStyle(stylesheet, node).filter
          );
          // TODO untangle this mess
          if (
            firstChild.type === 'element' &&
            firstChild.attributes.id == null &&
            !nodeHasFilter &&
            (node.attributes.class == null ||
              firstChild.attributes.class == null) &&
            ((node.attributes['clip-path'] == null &&
              node.attributes.mask == null) ||
              (firstChild.name === 'g' &&
                node.attributes.transform == null &&
                firstChild.attributes.transform == null))
          ) {
            const newChildElemAttrs = { ...firstChild.attributes };

            for (const [name, value] of Object.entries(node.attributes)) {
              // avoid copying to not conflict with animated attribute
              if (hasAnimatedAttr(firstChild, name)) {
                return;
              }

              // an inline style moved onto the child would override the
              // child's own presentation attributes and stylesheet rules
              if (
                name === 'style' &&
                newChildElemAttrs.style == null &&
                styleConflictsWithChild(stylesheet, value, firstChild)
              ) {
                return;
              }

              if (newChildElemAttrs[name] == null) {
                newChildElemAttrs[name] = value;
              } else if (name === 'transform') {
                newChildElemAttrs[name] = value + ' ' + newChildElemAttrs[name];
              } else if (newChildElemAttrs[name] === 'inherit') {
                newChildElemAttrs[name] = value;
              } else if (
                !inheritableAttrs.has(name) &&
                newChildElemAttrs[name] !== value
              ) {
                return;
              }
            }

            node.attributes = {};
            firstChild.attributes = newChildElemAttrs;
          }
        }

        // collapse groups without attributes
        if (Object.keys(node.attributes).length === 0) {
          // animation elements "add" attributes to group
          // group should be preserved
          for (const child of node.children) {
            if (
              child.type === 'element' &&
              elemsGroups.animation.has(child.name)
            ) {
              return;
            }
          }
          // replace current node with all its children
          const index = parentNode.children.indexOf(node);
          parentNode.children.splice(index, 1, ...node.children);
        }
      },
    },
  };
};
