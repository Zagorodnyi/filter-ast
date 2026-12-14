import { FilterError } from "./FilterError";
import type { Operator, ParsedOperator } from "./types";

type Primitive = string | boolean | null;

interface OperatorConfig {
  readonly operator: ParsedOperator;
  readonly parser: (source: string, start: number, end: number, field: string) => Primitive | Primitive[] | undefined;
}

const TAB = 9;
const CARRIAGE_RETURN = 13;
const SPACE = 32;
const QUOTE = 34;
const COMMA = 44;
const MINUS = 45;
const ZERO = 48;
const NINE = 57;
const BACKSLASH = 92;
const LOWER_B = 98;
const LOWER_F = 102;
const LOWER_N = 110;
const LOWER_O = 111;
const LOWER_T = 116;
const LOWER_X = 120;
const NO_BREAK_SPACE = 0xa0;
const OGHAM_SPACE = 0x1680;
const EN_QUAD = 0x2000;
const HAIR_SPACE = 0x200a;
const LINE_SEPARATOR = 0x2028;
const PARAGRAPH_SEPARATOR = 0x2029;
const NARROW_NO_BREAK_SPACE = 0x202f;
const MEDIUM_MATHEMATICAL_SPACE = 0x205f;
const IDEOGRAPHIC_SPACE = 0x3000;
const BYTE_ORDER_MARK = 0xfeff;
const ASCII_LOWER_BIT = 32;
const LATIN1_MAX = 255;
const ESCAPED_QUOTE = '\\"';

const scalar = (operator: ParsedOperator): OperatorConfig => ({ operator, parser: parseValue });
const list = (operator: ParsedOperator): OperatorConfig => ({ operator, parser: parseList });

const OPERATORS = {
  $eq: scalar("eq"),
  $ne: scalar("ne"),
  $not: scalar("not"),
  $gt: scalar("gt"),
  $gte: scalar("gte"),
  $lt: scalar("lt"),
  $lte: scalar("lte"),
  $in: list("in"),
  $not_in: list("not_in"),
  $contains: scalar("contains"),
  $has: scalar("has"),
  $like: scalar("like"),
  $between: { operator: "between", parser: parseBetween },
} satisfies Record<Operator, OperatorConfig>;

const EQ = pack("$eq", 3);
const NE = pack("$ne", 3);
const GT = pack("$gt", 3);
const LT = pack("$lt", 3);
const IN = pack("$in", 3);
const NOT = pack("$not", 4);
const GTE = pack("$gte", 4);
const LTE = pack("$lte", 4);
const HAS = pack("$has", 4);

export function resolveOperator(source: string, open: number): OperatorConfig | undefined {
  switch (open) {
    case 3:
      switch (pack(source, 3)) {
        case EQ: return OPERATORS.$eq;
        case NE: return OPERATORS.$ne;
        case GT: return OPERATORS.$gt;
        case LT: return OPERATORS.$lt;
        case IN: return OPERATORS.$in;
      }
      return undefined;
    case 4:
      switch (pack(source, 4)) {
        case NOT: return OPERATORS.$not;
        case GTE: return OPERATORS.$gte;
        case LTE: return OPERATORS.$lte;
        case HAS: return OPERATORS.$has;
      }
      return undefined;
    case 5:
      return source.startsWith("$like") ? OPERATORS.$like : undefined;
    case 7:
      return source.startsWith("$not_in") ? OPERATORS.$not_in : undefined;
    case 8:
      return source.startsWith("$between") ? OPERATORS.$between : undefined;
    case 9:
      return source.startsWith("$contains") ? OPERATORS.$contains : undefined;
  }
  return undefined;
}

function pack(source: string, end: number): number {
  let code = 0;
  for (let i = 1; i < end; i++) {
    const c = source.charCodeAt(i);
    if (c > LATIN1_MAX) {
      return -1;
    }
    code = (code << 8) | c;
  }
  return code;
}

function parseValue(source: string, start: number, end: number): Primitive | undefined {
  start = skipWhiteSpace(source, start, end);
  end = trimWhiteSpaceEnd(source, start, end);
  return start === end ? undefined : readItem(source, start, end);
}

function parseList(source: string, start: number, end: number): Primitive[] {
  const quote = source.indexOf('"', start);
  if (quote === -1 || quote >= end) {
    return parseUnquotedList(source, start, end);
  }
  const out: Primitive[] = [];
  let from = skipSpace(source, start, end);
  for (;;) {
    const stop = itemEnd(source, from, end);
    const itemStart = skipWhiteSpace(source, from, stop);
    const itemStop = trimWhiteSpaceEnd(source, itemStart, stop);
    if (itemStart !== itemStop) {
      out.push(readItem(source, itemStart, itemStop));
    }
    if (stop === end) {
      return out;
    }
    from = skipSpace(source, stop + 1, end);
  }
}

function parseUnquotedList(source: string, start: number, end: number): Primitive[] {
  const out: Primitive[] = [];
  let from = start;
  for (let i = start; i <= end; i++) {
    if (i === end || source.charCodeAt(i) === COMMA) {
      const itemStart = skipWhiteSpace(source, from, i);
      const itemStop = trimWhiteSpaceEnd(source, itemStart, i);
      if (itemStart !== itemStop) {
        out.push(readUnquotedItem(source, itemStart, itemStop));
      }
      from = i + 1;
    }
  }
  return out;
}

function parseBetween(source: string, start: number, end: number, field: string): Primitive[] | undefined {
  const from = skipSpace(source, start, end);
  const comma = itemEnd(source, from, end);
  if (comma === end && parseValue(source, from, end) === undefined) {
    return undefined;
  }
  if (comma === end || itemEnd(source, skipSpace(source, comma + 1, end), end) !== end) {
    throw new FilterError("$between operator requires exactly 2 values", field, source);
  }
  const low = parseValue(source, from, comma);
  const high = parseValue(source, comma + 1, end);

  if (low === undefined || high === undefined) {
    throw new FilterError("$between operator requires exactly 2 values", field, source);
  }
  if (typeof low !== "string" || typeof high !== "string") {
    throw new FilterError("$between operator received an unsupported value type (boolean or null)", field, source);
  }
  const lowNumber = readDecimal(low);
  const highNumber = readDecimal(high);
  const numeric = lowNumber === lowNumber;
  if (numeric !== (highNumber === highNumber)) {
    throw new FilterError("$between operator values must both be numeric or both be non-numeric", field, source);
  }
  if (numeric ? lowNumber > highNumber : low > high) {
    throw new FilterError("First value in $between must be less than or equal to second value", field, source);
  }
  return [low, high];
}

function itemEnd(source: string, start: number, end: number): number {
  let search = start;
  if (source.charCodeAt(start) === QUOTE) {
    const close = closingQuote(source, start + 1, end);
    if (close !== -1) {
      search = close + 1;
    }
  }
  const comma = source.indexOf(",", search);
  return comma === -1 || comma > end ? end : comma;
}

function closingQuote(source: string, start: number, end: number): number {
  for (let i = source.indexOf('"', start); i !== -1 && i < end; i = source.indexOf('"', i + 1)) {
    if (source.charCodeAt(i - 1) !== BACKSLASH) {
      return i;
    }
  }
  return -1;
}

function skipSpace(source: string, start: number, end: number): number {
  while (start < end && isSpace(source.charCodeAt(start))) {
    start++;
  }
  return start;
}

function skipWhiteSpace(source: string, start: number, end: number): number {
  while (start < end && isWhiteSpace(source.charCodeAt(start))) {
    start++;
  }
  return start;
}

function trimWhiteSpaceEnd(source: string, start: number, end: number): number {
  while (end > start && isWhiteSpace(source.charCodeAt(end - 1))) {
    end--;
  }
  return end;
}

function isSpace(c: number): boolean {
  return c <= SPACE && (c === SPACE || (c >= TAB && c <= CARRIAGE_RETURN));
}

function isWhiteSpace(c: number): boolean {
  if (c <= SPACE) {
    return c === SPACE || (c >= TAB && c <= CARRIAGE_RETURN);
  }
  return c >= NO_BREAK_SPACE && (
    c === NO_BREAK_SPACE ||
    c === OGHAM_SPACE ||
    (c >= EN_QUAD && c <= HAIR_SPACE) ||
    c === LINE_SEPARATOR ||
    c === PARAGRAPH_SEPARATOR ||
    c === NARROW_NO_BREAK_SPACE ||
    c === MEDIUM_MATHEMATICAL_SPACE ||
    c === IDEOGRAPHIC_SPACE ||
    c === BYTE_ORDER_MARK
  );
}

function isDigit(c: number): boolean {
  return c >= ZERO && c <= NINE;
}

function readItem(source: string, start: number, end: number): Primitive {
  const len = end - start;
  const first = source.charCodeAt(start);
  const last = source.charCodeAt(end - 1);
  if (len >= 2 && first === QUOTE && last === QUOTE && source.charCodeAt(end - 2) !== BACKSLASH) {
    const inner = source.slice(start + 1, end - 1);
    return inner.indexOf(ESCAPED_QUOTE) === -1 ? inner : inner.replaceAll(ESCAPED_QUOTE, '"');
  }
  if (
    len >= 4 &&
    first === BACKSLASH && source.charCodeAt(start + 1) === QUOTE &&
    source.charCodeAt(end - 2) === BACKSLASH && last === QUOTE
  ) {
    return '"' + source.slice(start + 2, end - 2) + '"';
  }
  return readUnquotedItem(source, start, end);
}

function readUnquotedItem(source: string, start: number, end: number): Primitive {
  const len = end - start;
  if (len === 4) {
    const first = source.charCodeAt(start);
    if (first === LOWER_T && source.startsWith("true", start)) {
      return true;
    }
    if (first === LOWER_N && source.startsWith("null", start)) {
      return null;
    }
  } else if (len === 5 && source.charCodeAt(start) === LOWER_F && source.startsWith("false", start)) {
    return false;
  }
  return source.slice(start, end);
}

function readDecimal(s: string): number {
  const first = s.charCodeAt(0);
  if (!(isDigit(first) || (first === MINUS && isDigit(s.charCodeAt(1)))) || hasRadixPrefix(s)) {
    return NaN;
  }
  const num = Number(s);
  return Number.isFinite(num) ? num : NaN;
}

function hasRadixPrefix(s: string): boolean {
  if (s.length < 2 || s.charCodeAt(0) !== ZERO) {
    return false;
  }
  const c = s.charCodeAt(1) | ASCII_LOWER_BIT;
  return c === LOWER_X || c === LOWER_B || c === LOWER_O;
}
