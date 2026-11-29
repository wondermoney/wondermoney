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
 *   Resend client's `….emails.send(...)`, nodemailer's `….sendMail(...)`, an injected `send(...)`,
 *   or any other `….send(...)` (`deps.send`, `this.send`) whose message names a recipient (`to`);
 *   an identifier argument is followed to the object it was declared with;
 * - or is typed as one: declared, `satisfies` or `as` `RenderedEmailInput`, `OutgoingEmail` or
 *   `CreateEmailOptions`, or returned from a function whose return type is one (or a promise of one).
 *
 * Keys count whether written as identifiers or strings (`'subject'`, `['html']`), and a spread does
 * not hide an override after it (`{ ...rendered, subject: \`Hi ${name}\` }`). A spread must itself
 * be a `render*Email` result or a literal (conditional literals included), which is checked too:
 * `{ ...built }` could carry anything. Objects anywhere else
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

/**
 * Whether a call sends an email. `email`: `sendRenderedEmail(...)`, `sendWithTransport(...)`, an
 * injected `send(...)`, a Resend client's `….emails.send(...)` or nodemailer's `….sendMail(...)`.
 * `maybe`: any other `….send(...)` (`deps.send`, `this.send`), which is an email only when its
 * message names a recipient (`to`); `res.send(body)` and `queue.send(name, payload)` do not.
 */
function sendCallKind(call: AnyNode): 'email' | 'maybe' | undefined {
  const callee = node(call['callee']);
  if (!callee) return undefined;
  const name = identifierName(callee);
  if (name) return SEND_FUNCTIONS.has(name) ? 'email' : undefined;
  if (callee.type !== 'MemberExpression' || callee['computed']) return undefined;
  const method = identifierName(callee['property']);
  if (method === 'sendMail') return 'email';
  if (method !== 'send') return undefined;
  const object = node(callee['object']);
  return object?.type === 'MemberExpression' && identifierName(object['property']) === 'emails' ? 'email' : 'maybe';
}

/** A call (awaited or not) to a function named `render…` (`renderWelcomeEmail`, `this.renderBudget`): what a template returned. */
function isRenderCall(value: AnyNode | undefined): boolean {
  let current = unwrap(value);
  if (current?.type === 'AwaitExpression') current = unwrap(node(current['argument']));
  if (current?.type !== 'CallExpression') return false;
  const callee = node(current['callee']);
  const name = identifierName(callee) ?? (callee?.type === 'MemberExpression' ? identifierName(callee['property']) : undefined);
  return Boolean(name && /^render[A-Z]/u.test(name));
}

const hasRecipient = (object: AnyNode) =>
  (object['properties'] as AnyNode[]).some((property) => property.type === 'Property' && keyName(property) === 'to');

export const emailFromTemplatesRule: Rule.RuleModule = {
  create(context) {
    const checked = new Set<AnyNode>();
    /** For each enclosing function, whether it is declared to return an email message. */
    const returnsMessage: boolean[] = [];

    /** The object an identifier was declared with, if it is a `const`/`let` initialiser. */
    function declaredValue(name: string, at: AnyNode): AnyNode | undefined {
      const variable = findVariable(context.sourceCode.getScope(at as unknown as Rule.Node), name);
      for (const definition of variable?.defs ?? []) {
        const declarator = definition.node as unknown as AnyNode;
        if (declarator.type === 'VariableDeclarator') return node(declarator['init']);
      }
      return undefined;
    }

    /**
     * A spread into a message: a literal (or a conditional of literals) is checked like the message
     * itself, a `render*Email` result passes, anything else may carry a hand-built field.
     */
    function checkSpread(argument: AnyNode | undefined, at: AnyNode) {
      const value = unwrap(argument);
      if (!value) return;
      if (value.type === 'ObjectExpression') { checkObject(value, at); return; }
      if (value.type === 'ConditionalExpression') { checkSpread(node(value['consequent']), at); checkSpread(node(value['alternate']), at); return; }
      if (value.type === 'LogicalExpression') { checkSpread(node(value['right']), at); return; }
      if (isRenderCall(value)) return;
      const name = identifierName(value);
      const declared = name ? unwrap(declaredValue(name, at)) : undefined;
      if (declared && (isRenderCall(declared) || declared.type === 'ObjectExpression')) {
        if (declared.type === 'ObjectExpression') checkObject(declared, at);
        return;
      }
      context.report({ data: { name: context.sourceCode.getText(value as unknown as Rule.Node) }, messageId: 'spread', node: value as unknown as Rule.Node });
    }

    function checkObject(object: AnyNode, at: AnyNode) {
      if (checked.has(object)) return;
      checked.add(object);
      for (const property of object['properties'] as AnyNode[]) {
        if (property.type === 'SpreadElement') { checkSpread(node(property['argument']), at); continue; }
        if (property.type !== 'Property') continue;
        const field = keyName(property);
        if (!field || !FIELDS.has(field) || isPassedOn(node(property['value']), field)) continue;
        context.report({ data: { field }, messageId: 'handBuilt', node: property as unknown as Rule.Node });
      }
    }

    /** A message: an object, or an identifier declared as one. `requireRecipient` for a `maybe` send. */
    function checkMessage(candidate: AnyNode | undefined, at: AnyNode, requireRecipient = false) {
      let object = unwrap(candidate);
      const name = identifierName(object);
      if (name) object = unwrap(declaredValue(name, at));
      if (object?.type !== 'ObjectExpression') return;
      if (requireRecipient && !hasRecipient(object)) return;
      checkObject(object, at);
    }

    const enterFunction = (fn: Rule.Node) => {
      const declared = node((fn as unknown as AnyNode)['returnType']);
      returnsMessage.push(namesMessageType(declared));
      const body = node((fn as unknown as AnyNode)['body']);
      if (returnsMessage.at(-1) && body && body.type !== 'BlockStatement') checkMessage(body, body);
    };
    const exitFunction = () => {
      returnsMessage.pop();
    };

    return {
      ArrowFunctionExpression: enterFunction,
      'ArrowFunctionExpression:exit': exitFunction,
      CallExpression(call) {
        const n = call as unknown as AnyNode;
        const kind = sendCallKind(n);
        if (kind) checkMessage(node((n['arguments'] as unknown[])[0]), n, kind === 'maybe');
      },
      FunctionDeclaration: enterFunction,
      'FunctionDeclaration:exit': exitFunction,
      FunctionExpression: enterFunction,
      'FunctionExpression:exit': exitFunction,
      ReturnStatement(statement) {
        if (returnsMessage.at(-1)) checkMessage(node((statement as unknown as AnyNode)['argument']), statement as unknown as AnyNode);
      },
      'TSAsExpression, TSSatisfiesExpression'(expression: Rule.Node) {
        const n = expression as unknown as AnyNode;
        if (namesMessageType(n['typeAnnotation'])) checkMessage(node(n['expression']), n);
      },
      VariableDeclarator(declarator) {
        const n = declarator as unknown as AnyNode;
        if (namesMessageType(node(n['id'])?.['typeAnnotation'])) checkMessage(node(n['init']), n);
      },
    };
  },
  meta: {
    docs: { description: 'Email subjects, HTML and text come from a @wondermoney/react-email render function, never from the API.' },
    messages: {
      handBuilt:
        'The email `{{field}}` must be the `{{field}}` a @wondermoney/react-email render*Email function returned (`rendered.{{field}}`). Write the copy in a template under packages/react-email/src/templates instead of building it here.',
      spread:
        'Spread only a render*Email result, or a literal, into an email message: `{{name}}` may carry a hand-built subject, html or text.',
    },
    schema: [],
    type: 'problem',
  },
};
