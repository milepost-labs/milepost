/**
 * milepost/no-literal-xlm-unit
 *
 * Programmes can be funded in any token, so an amount's unit comes from the
 * programme (useProgrammeAsset), never from a literal "XLM". Network fees,
 * the wallet's native balance and Friendbot really are XLM: those files are
 * allowlisted in eslint.config.js, each with its reason.
 *
 * Reported:
 *  - 'XLM' passed to an amount formatter, as the asset argument or as an
 *    option value: formatAmount(x, { asset: 'XLM' }), describeAmount(x, 'XLM').
 *  - 'XLM' as a JSX attribute or expression: asset="XLM", {'XLM'}.
 *  - An amount followed by XLM in JSX: {amount} XLM, placeholder="25,000 XLM".
 *  - An amount followed by XLM in a template literal: `${amount} XLM`.
 *
 * Prose that only names the network's coin ("fees are paid in XLM") is not
 * an amount's unit and is left alone.
 */

const DEFAULT_FORMATTERS = ['formatAmount', 'describeAmount', 'formatIn'];

/** A string that is exactly the unit. */
const IS_XLM = /^\s*XLM\s*$/;
/** A figure followed by XLM: "25,000 XLM", "0.5XLM". */
const FIGURE_THEN_XLM = /\d[\d,.]*\s*XLM\b/;
/** Text that starts with XLM, read after an interpolated amount. */
const LEADS_WITH_XLM = /^\s*XLM\b/;

const MESSAGE =
  'Literal "XLM" used as an amount\'s unit. Programmes pay in their own asset: ' +
  'name it with useProgrammeAsset. Only fee, native-balance and Friendbot code may say XLM ' +
  '(see the allowlist in eslint.config.js).';

function calleeName(node) {
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'MemberExpression' && !node.computed && node.property.type === 'Identifier') {
    return node.property.name;
  }
  return null;
}

function stringValue(node) {
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked;
  return null;
}

function isInsideJsx(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (p.type === 'JSXElement' || p.type === 'JSXFragment') return true;
  }
  return false;
}

/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'problem',
    docs: { description: 'Forbid a literal "XLM" as the unit of a programme amount.' },
    schema: [
      {
        type: 'object',
        properties: { formatters: { type: 'array', items: { type: 'string' } } },
        additionalProperties: false,
      },
    ],
    messages: { literalXlm: MESSAGE },
  },
  create(context) {
    const formatters = new Set(context.options[0]?.formatters ?? DEFAULT_FORMATTERS);
    const report = (node) => context.report({ node, messageId: 'literalXlm' });

    const checkFormatterArg = (arg) => {
      const value = stringValue(arg);
      if (value !== null && IS_XLM.test(value)) {
        report(arg);
        return;
      }
      if (arg.type === 'ObjectExpression') {
        for (const prop of arg.properties) {
          if (prop.type !== 'Property') continue;
          const v = stringValue(prop.value);
          if (v !== null && IS_XLM.test(v)) report(prop.value);
        }
      }
    };

    return {
      CallExpression(node) {
        const name = calleeName(node.callee);
        if (!name || !formatters.has(name)) return;
        node.arguments.forEach(checkFormatterArg);
      },

      // asset="XLM", placeholder="25,000 XLM"
      JSXAttribute(node) {
        if (!node.value) return;
        const value = stringValue(node.value);
        if (value !== null && (IS_XLM.test(value) || FIGURE_THEN_XLM.test(value))) report(node.value);
      },

      // {'XLM'} and {"25 XLM"} as a child or attribute expression.
      JSXExpressionContainer(node) {
        const value = stringValue(node.expression);
        if (value !== null && (IS_XLM.test(value) || FIGURE_THEN_XLM.test(value))) report(node.expression);
      },

      // {amount} XLM — text that opens with XLM straight after an expression.
      JSXText(node) {
        const siblings = node.parent && 'children' in node.parent ? node.parent.children : [];
        const index = siblings.indexOf(node);
        const prev = index > 0 ? siblings[index - 1] : null;
        if (prev && prev.type === 'JSXExpressionContainer' && LEADS_WITH_XLM.test(node.value)) report(node);
        else if (FIGURE_THEN_XLM.test(node.value)) report(node);
      },

      // `${amount} XLM`, wherever the template is.
      TemplateLiteral(node) {
        node.quasis.forEach((quasi, i) => {
          const text = quasi.value.cooked ?? quasi.value.raw;
          if ((i > 0 && LEADS_WITH_XLM.test(text)) || FIGURE_THEN_XLM.test(text)) report(quasi);
        });
      },

      // A plain string with a figure and XLM inside JSX: {cond ? '5 XLM' : ''}
      Literal(node) {
        if (typeof node.value !== 'string' || node.parent?.type === 'JSXAttribute') return;
        if (node.parent?.type === 'JSXExpressionContainer') return; // handled above
        if (FIGURE_THEN_XLM.test(node.value) && isInsideJsx(node)) report(node);
      },
    };
  },
};
