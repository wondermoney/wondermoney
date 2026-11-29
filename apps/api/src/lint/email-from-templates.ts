/**
 * ESLint rule `wondermoney/email-from-templates`: the API never writes an email itself.
 *
 * Every subject, HTML body and plain-text body comes from a `render*Email` function of
 * `@wondermoney/react-email`, whose templates own the copy in every language. The API passes facts
 * (names, amounts, dates, links) and sends `rendered.subject`, `rendered.html` and `rendered.text`
 * as they come. So in an email message, `subject`, `html` and `text` must each be a member of the
 * same name (`rendered.html`, or `input.html` where a sender passes a message on); anything else
 * (a template string, a concatenation, a literal, a variable) is a hand-built email.
 *
 * A message is an object that:
 * - is the first argument of a send call: `sendRenderedEmail(...)`, `sendWithTransport(...)`, a
 *   Resend client's `….emails.send(...)`, or an injected `send(...)`; an identifier argument is
 *   followed to the object it was declared with;
 * - or is typed as one: declared, `satisfies` or `as` `RenderedEmailInput`, `OutgoingEmail` or
 *   `CreateEmailOptions`, or returned from a function whose return type is one (or a promise of one).
 *
 * Keys count whether written as identifiers or strings (`'subject'`, `['html']`), and a spread does
 * not hide an override after it (`{ ...rendered, subject: \`Hi ${name}\` }`). Objects anywhere else
 * with an `html` or `text` key (a page fetch, a push message) are none of this rule's business.
 *
 * Plain JavaScript (type-stripped TypeScript): `eslint.config.ts` imports it directly.
 */
import type { Rule, Scope } from 'eslint';

/** The few node shapes the rule reads; typescript-eslint's TS nodes are not in ESTree's types. */
interface AnyNode {
  [key: string]: unknown;
  type: string;
}

const FIELDS = new Set(['html', 'subject', 'text']);
const SEND_FUNCTIONS = new Set(['send', 'sendRenderedEmail', 'sendWithTransport']);
const MESSAGE_TYPES = new Set(['CreateEmailOptions', 'OutgoingEmail', 'RenderedEmailInput']);

const node = (value: unknown): AnyNode | undefined =>
  value && typeof value === 'object' && typeof (value as AnyNode).type === 'string' ? (value as AnyNode) : undefined;
const identifierName = (value: unknown): string | undefined => {
  const n = node(value);
  return n?.type === 'Identifier' ? (n['name'] as string) : undefined;
};

/** The name of a property key written as `subject`, `'subject'`, `['subject']` or `` [`subject`] ``. */
function keyName(property: AnyNode): string | undefined {
  const key = node(property['key']);
  if (!key) return undefined;
  if (key.type === 'Identifier' && !property['computed']) return key['name'] as string;
  if (key.type === 'Literal' && typeof key['value'] === 'string') return key['value'];
  if (key.type === 'TemplateLiteral' && (key['expressions'] as unknown[]).length === 0) {
    const [quasi] = key['quasis'] as AnyNode[];
    return (quasi?.['value'] as undefined | { cooked?: string })?.cooked;
  }
  return undefined;
}

/** `rendered.html` for the `html` field: a member of the field's own name. */
function isPassedOn(value: AnyNode | undefined, field: string): boolean {
  return value?.type === 'MemberExpression' && !value['computed'] && identifierName(value['property']) === field;
}

/** The type a `RenderedEmailInput`, `Promise<RenderedEmailInput>` or `X | undefined` annotation names. */
function namesMessageType(annotation: unknown): boolean {
  let type = node(annotation);
  if (type?.type === 'TSTypeAnnotation') type = node(type['typeAnnotation']);
  if (!type) return false;
  if (type.type === 'TSUnionType') return (type['types'] as unknown[]).some(namesMessageType);
  if (type.type !== 'TSTypeReference') return false;
  const name = identifierName(type['typeName']);
  if (name && MESSAGE_TYPES.has(name)) return true;
  const typeArguments = node(type['typeArguments'] ?? type['typeParameters']);
  return name === 'Promise' && Boolean(typeArguments) && (typeArguments?.['params'] as unknown[]).some(namesMessageType);
}

/** The expression under `as`, `satisfies`, `!` and parentheses. */
function findVariable(scope: null | Scope.Scope, name: string): Scope.Variable | undefined {
  for (let current = scope; current; current = current.upper) {
    const variable = current.set.get(name);
    if (variable) return variable;
  }
  return undefined;
}

function unwrap(value: AnyNode | undefined): AnyNode | undefined {
  let current = value;
  while (current && (current.type === 'TSAsExpression' || current.type === 'TSSatisfiesExpression' || current.type === 'TSNonNullExpression')) {
    current = node(current['expression']);
  }
  return current;
}

/** A send call: `sendRenderedEmail(...)`, `sendWithTransport(...)`, `send(...)`, `….emails.send(...)`. */
function isSendCall(call: AnyNode): boolean {
  const callee = node(call['callee']);
  if (!callee) return false;
  const name = identifierName(callee);
  if (name) return SEND_FUNCTIONS.has(name);
  if (callee.type !== 'MemberExpression' || identifierName(callee['property']) !== 'send') return false;
  const object = node(callee['object']);
  return object?.type === 'MemberExpression' && identifierName(object['property']) === 'emails';
}

export const emailFromTemplatesRule: Rule.RuleModule = {
  create(context) {
    const checked = new Set<AnyNode>();
    /** For each enclosing function, whether it is declared to return an email message. */
    const returnsMessage: boolean[] = [];

    function checkMessage(candidate: AnyNode | undefined) {
      const object = unwrap(candidate);
      if (object?.type !== 'ObjectExpression' || checked.has(object)) return;
      checked.add(object);
      for (const property of object['properties'] as AnyNode[]) {
        if (property.type !== 'Property') continue;
        const field = keyName(property);
        if (!field || !FIELDS.has(field) || isPassedOn(node(property['value']), field)) continue;
        context.report({ data: { field }, messageId: 'handBuilt', node: property as unknown as Rule.Node });
      }
    }

    /** The message a send call is given: an object, or an identifier declared as one. */
    function checkArgument(argument: AnyNode | undefined, at: Rule.Node) {
      const value = unwrap(argument);
      const name = identifierName(value);
      if (!name) { checkMessage(value); return; }
      const variable = findVariable(context.sourceCode.getScope(at), name);
      for (const definition of variable?.defs ?? []) {
        const declarator = definition.node as unknown as AnyNode;
        if (declarator.type === 'VariableDeclarator') checkMessage(node(declarator['init']));
      }
    }

    const enterFunction = (fn: Rule.Node) => {
      const declared = node((fn as unknown as AnyNode)['returnType']);
      returnsMessage.push(namesMessageType(declared));
      const body = node((fn as unknown as AnyNode)['body']);
      if (returnsMessage.at(-1) && body && body.type !== 'BlockStatement') checkMessage(body);
    };
    const exitFunction = () => {
      returnsMessage.pop();
    };

    return {
      ArrowFunctionExpression: enterFunction,
      'ArrowFunctionExpression:exit': exitFunction,
      CallExpression(call) {
        const n = call as unknown as AnyNode;
        if (isSendCall(n)) checkArgument(node((n['arguments'] as unknown[])[0]), call);
      },
      FunctionDeclaration: enterFunction,
      'FunctionDeclaration:exit': exitFunction,
      FunctionExpression: enterFunction,
      'FunctionExpression:exit': exitFunction,
      ReturnStatement(statement) {
        if (returnsMessage.at(-1)) checkMessage(node((statement as unknown as AnyNode)['argument']));
      },
      'TSAsExpression, TSSatisfiesExpression'(expression: Rule.Node) {
        const n = expression as unknown as AnyNode;
        if (namesMessageType(n['typeAnnotation'])) checkMessage(node(n['expression']));
      },
      VariableDeclarator(declarator) {
        const n = declarator as unknown as AnyNode;
        if (namesMessageType(node(n['id'])?.['typeAnnotation'])) checkMessage(node(n['init']));
      },
    };
  },
  meta: {
    docs: { description: 'Email subjects, HTML and text come from a @wondermoney/react-email render function, never from the API.' },
    messages: {
      handBuilt:
        'The email `{{field}}` must be the `{{field}}` a @wondermoney/react-email render*Email function returned (`rendered.{{field}}`). Write the copy in a template under packages/react-email/src/templates instead of building it here.',
    },
    schema: [],
    type: 'problem',
  },
};
