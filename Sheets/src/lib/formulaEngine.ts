// A small hand-rolled formula engine: tokenizer -> recursive-descent parser
// -> tree-walking evaluator. Deliberately not HyperFormula (AGPL-licensed,
// far more than this app's scope needs) — this covers arithmetic, cell/range
// references, and a focused set of common functions, which is what a v1
// spreadsheet formula bar needs.
//
// Scope: same-sheet references only. There is no "Sheet2!A1" syntax — an
// `!` in a formula is simply an unrecognized character and surfaces as
// #NAME?, same as any other unsupported syntax.

export type CellValue = number | string | boolean | null

export interface CellPos {
  col: number // 0-indexed
  row: number // 0-indexed
}

export type FormulaResult = { value: CellValue; error?: undefined } | { value: null; error: string }

export class FormulaError extends Error {
  code: string
  constructor(code: string) {
    super(code)
    this.code = code
  }
}

// ---------------------------------------------------------------------------
// Cell reference helpers (A1-style <-> 0-indexed col/row)
// ---------------------------------------------------------------------------

export function colToLetters(col: number): string {
  let n = col + 1
  let letters = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    letters = String.fromCharCode(65 + rem) + letters
    n = Math.floor((n - 1) / 26)
  }
  return letters
}

export function lettersToCol(letters: string): number {
  let n = 0
  for (const ch of letters.toUpperCase()) {
    n = n * 26 + (ch.charCodeAt(0) - 64)
  }
  return n - 1
}

export function cellKey(col: number, row: number): string {
  return `${colToLetters(col)}${row + 1}`
}

const CELL_KEY_RE = /^([A-Za-z]+)(\d+)$/

export function parseCellKey(key: string): CellPos | null {
  const m = CELL_KEY_RE.exec(key)
  if (!m) return null
  return { col: lettersToCol(m[1]), row: Number(m[2]) - 1 }
}

// ---------------------------------------------------------------------------
// Tokenizer
// ---------------------------------------------------------------------------

type TokenType = 'num' | 'str' | 'ref' | 'ident' | 'op' | 'lparen' | 'rparen' | 'comma' | 'colon'
interface Token {
  type: TokenType
  value: string
}

// Order matters: a cell ref (letters immediately followed by digits) must be
// tried before a bare identifier, since "A1" would otherwise also satisfy
// the identifier pattern.
const TOKEN_RE =
  /\s*(?:(\d+(?:\.\d+)?)|("(?:[^"]|"")*")|([A-Za-z]+\d+)|([A-Za-z_][A-Za-z0-9_]*)|(<>|<=|>=|[+\-*/^(),:=<>&]))/y

function tokenize(src: string): Token[] {
  const tokens: Token[] = []
  TOKEN_RE.lastIndex = 0
  let pos = 0
  while (pos < src.length) {
    TOKEN_RE.lastIndex = pos
    const m = TOKEN_RE.exec(src)
    if (!m || m.index !== pos) {
      if (/\s/.test(src[pos])) {
        pos++
        continue
      }
      throw new FormulaError('#NAME?')
    }
    pos = TOKEN_RE.lastIndex
    const [, num, str, ref, ident, op] = m
    if (num !== undefined) tokens.push({ type: 'num', value: num })
    else if (str !== undefined) tokens.push({ type: 'str', value: str.slice(1, -1).replace(/""/g, '"') })
    else if (ref !== undefined) tokens.push({ type: 'ref', value: ref.toUpperCase() })
    else if (ident !== undefined) tokens.push({ type: 'ident', value: ident.toUpperCase() })
    else if (op !== undefined) {
      if (op === '(') tokens.push({ type: 'lparen', value: op })
      else if (op === ')') tokens.push({ type: 'rparen', value: op })
      else if (op === ',') tokens.push({ type: 'comma', value: op })
      else if (op === ':') tokens.push({ type: 'colon', value: op })
      else tokens.push({ type: 'op', value: op })
    }
  }
  return tokens
}

// ---------------------------------------------------------------------------
// AST + parser (recursive descent, precedence climbing)
// ---------------------------------------------------------------------------

export type Node =
  | { kind: 'num'; value: number }
  | { kind: 'str'; value: string }
  | { kind: 'bool'; value: boolean }
  | { kind: 'ref'; pos: CellPos }
  | { kind: 'range'; from: CellPos; to: CellPos }
  | { kind: 'unary'; op: string; arg: Node }
  | { kind: 'binary'; op: string; left: Node; right: Node }
  | { kind: 'call'; name: string; args: Node[] }

class Parser {
  private tokens: Token[]
  private pos = 0

  constructor(tokens: Token[]) {
    this.tokens = tokens
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos]
  }

  private next(): Token {
    const t = this.tokens[this.pos]
    if (!t) throw new FormulaError('#NAME?')
    this.pos++
    return t
  }

  private expect(type: TokenType): Token {
    const t = this.next()
    if (t.type !== type) throw new FormulaError('#NAME?')
    return t
  }

  parse(): Node {
    const node = this.parseComparison()
    if (this.pos !== this.tokens.length) throw new FormulaError('#NAME?')
    return node
  }

  private parseComparison(): Node {
    let left = this.parseConcat()
    while (this.peek()?.type === 'op' && ['=', '<>', '<', '<=', '>', '>='].includes(this.peek()!.value)) {
      const op = this.next().value
      const right = this.parseConcat()
      left = { kind: 'binary', op, left, right }
    }
    return left
  }

  private parseConcat(): Node {
    let left = this.parseAdditive()
    while (this.peek()?.type === 'op' && this.peek()!.value === '&') {
      this.next()
      const right = this.parseAdditive()
      left = { kind: 'binary', op: '&', left, right }
    }
    return left
  }

  private parseAdditive(): Node {
    let left = this.parseMultiplicative()
    while (this.peek()?.type === 'op' && (this.peek()!.value === '+' || this.peek()!.value === '-')) {
      const op = this.next().value
      const right = this.parseMultiplicative()
      left = { kind: 'binary', op, left, right }
    }
    return left
  }

  private parseMultiplicative(): Node {
    let left = this.parseUnary()
    while (this.peek()?.type === 'op' && (this.peek()!.value === '*' || this.peek()!.value === '/')) {
      const op = this.next().value
      const right = this.parseUnary()
      left = { kind: 'binary', op, left, right }
    }
    return left
  }

  private parseUnary(): Node {
    if (this.peek()?.type === 'op' && (this.peek()!.value === '-' || this.peek()!.value === '+')) {
      const op = this.next().value
      return { kind: 'unary', op, arg: this.parseUnary() }
    }
    return this.parsePower()
  }

  private parsePower(): Node {
    const base = this.parsePrimary()
    if (this.peek()?.type === 'op' && this.peek()!.value === '^') {
      this.next()
      const exp = this.parseUnary()
      return { kind: 'binary', op: '^', left: base, right: exp }
    }
    return base
  }

  private parsePrimary(): Node {
    const t = this.peek()
    if (!t) throw new FormulaError('#NAME?')

    if (t.type === 'num') {
      this.next()
      return { kind: 'num', value: Number(t.value) }
    }
    if (t.type === 'str') {
      this.next()
      return { kind: 'str', value: t.value }
    }
    if (t.type === 'lparen') {
      this.next()
      const inner = this.parseComparison()
      this.expect('rparen')
      return inner
    }
    if (t.type === 'ref') {
      this.next()
      const from = parseCellKey(t.value)
      if (!from) throw new FormulaError('#REF!')
      if (this.peek()?.type === 'colon') {
        this.next()
        const toTok = this.expect('ref')
        const to = parseCellKey(toTok.value)
        if (!to) throw new FormulaError('#REF!')
        return { kind: 'range', from, to }
      }
      return { kind: 'ref', pos: from }
    }
    if (t.type === 'ident') {
      this.next()
      if (t.value === 'TRUE') return { kind: 'bool', value: true }
      if (t.value === 'FALSE') return { kind: 'bool', value: false }
      if (this.peek()?.type === 'lparen') {
        this.next()
        const args: Node[] = []
        if (this.peek()?.type !== 'rparen') {
          args.push(this.parseComparison())
          while (this.peek()?.type === 'comma') {
            this.next()
            args.push(this.parseComparison())
          }
        }
        this.expect('rparen')
        return { kind: 'call', name: t.value, args }
      }
      // A bare identifier with no following '(' is not a value this engine
      // understands (no named ranges in v1).
      throw new FormulaError('#NAME?')
    }
    throw new FormulaError('#NAME?')
  }
}

export function parseFormula(source: string): Node {
  const tokens = tokenize(source)
  if (tokens.length === 0) throw new FormulaError('#NAME?')
  return new Parser(tokens).parse()
}

// ---------------------------------------------------------------------------
// Dependency collection — every cell a formula reads, so the recalculation
// engine can build a dependency graph without evaluating anything yet.
// ---------------------------------------------------------------------------

export function collectDependencies(node: Node, out: CellPos[] = []): CellPos[] {
  switch (node.kind) {
    case 'ref':
      out.push(node.pos)
      break
    case 'range':
      for (let c = Math.min(node.from.col, node.to.col); c <= Math.max(node.from.col, node.to.col); c++) {
        for (let r = Math.min(node.from.row, node.to.row); r <= Math.max(node.from.row, node.to.row); r++) {
          out.push({ col: c, row: r })
        }
      }
      break
    case 'unary':
      collectDependencies(node.arg, out)
      break
    case 'binary':
      collectDependencies(node.left, out)
      collectDependencies(node.right, out)
      break
    case 'call':
      for (const arg of node.args) collectDependencies(arg, out)
      break
  }
  return out
}

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

export interface EvalContext {
  getValue(pos: CellPos): CellValue
}

function asNumber(v: CellValue): number {
  if (typeof v === 'number') return v
  if (typeof v === 'boolean') return v ? 1 : 0
  if (v === null || v === '') return 0
  const n = Number(v)
  if (Number.isNaN(n)) throw new FormulaError('#VALUE!')
  return n
}

function asString(v: CellValue): string {
  if (v === null) return ''
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'
  return String(v)
}

function truthy(v: CellValue): boolean {
  if (typeof v === 'boolean') return v
  if (typeof v === 'number') return v !== 0
  if (v === null) return false
  return v !== ''
}

function flattenRangeValues(from: CellPos, to: CellPos, ctx: EvalContext): CellValue[] {
  const values: CellValue[] = []
  for (let c = Math.min(from.col, to.col); c <= Math.max(from.col, to.col); c++) {
    for (let r = Math.min(from.row, to.row); r <= Math.max(from.row, to.row); r++) {
      values.push(ctx.getValue({ col: c, row: r }))
    }
  }
  return values
}

// Flattens a function's argument list into a single value array — a range
// arg expands to every cell it covers, everything else evaluates to one value.
function flattenArgs(args: Node[], ctx: EvalContext): CellValue[] {
  const out: CellValue[] = []
  for (const arg of args) {
    if (arg.kind === 'range') out.push(...flattenRangeValues(arg.from, arg.to, ctx))
    else out.push(evaluate(arg, ctx))
  }
  return out
}

function numericArgs(args: Node[], ctx: EvalContext): number[] {
  return flattenArgs(args, ctx)
    .filter((v) => typeof v === 'number')
    .map((v) => v as number)
}

type FunctionImpl = (args: Node[], ctx: EvalContext) => CellValue

const FUNCTIONS: Record<string, FunctionImpl> = {
  SUM: (args, ctx) => numericArgs(args, ctx).reduce((a, b) => a + b, 0),
  AVERAGE: (args, ctx) => {
    const nums = numericArgs(args, ctx)
    if (nums.length === 0) throw new FormulaError('#DIV/0!')
    return nums.reduce((a, b) => a + b, 0) / nums.length
  },
  COUNT: (args, ctx) => flattenArgs(args, ctx).filter((v) => typeof v === 'number').length,
  COUNTA: (args, ctx) => flattenArgs(args, ctx).filter((v) => v !== null && v !== '').length,
  MIN: (args, ctx) => {
    const nums = numericArgs(args, ctx)
    return nums.length === 0 ? 0 : Math.min(...nums)
  },
  MAX: (args, ctx) => {
    const nums = numericArgs(args, ctx)
    return nums.length === 0 ? 0 : Math.max(...nums)
  },
  IF: (args, ctx) => {
    if (args.length < 2) throw new FormulaError('#VALUE!')
    const cond = truthy(evaluate(args[0], ctx))
    if (cond) return evaluate(args[1], ctx)
    return args[2] ? evaluate(args[2], ctx) : false
  },
  ROUND: (args, ctx) => {
    const n = asNumber(evaluate(args[0], ctx))
    const digits = args[1] ? asNumber(evaluate(args[1], ctx)) : 0
    const factor = 10 ** digits
    return Math.round(n * factor) / factor
  },
  ABS: (args, ctx) => Math.abs(asNumber(evaluate(args[0], ctx))),
  CONCATENATE: (args, ctx) => args.map((a) => asString(evaluate(a, ctx))).join(''),
  AND: (args, ctx) => args.every((a) => truthy(evaluate(a, ctx))),
  OR: (args, ctx) => args.some((a) => truthy(evaluate(a, ctx))),
  NOT: (args, ctx) => !truthy(evaluate(args[0], ctx)),
}

export function evaluate(node: Node, ctx: EvalContext): CellValue {
  switch (node.kind) {
    case 'num':
      return node.value
    case 'str':
      return node.value
    case 'bool':
      return node.value
    case 'ref':
      return ctx.getValue(node.pos)
    case 'range':
      // A bare range outside a function call (e.g. `=A1:A3`) isn't a single
      // value — Excel would spill it; this engine just takes the top-left cell.
      return ctx.getValue(node.from)
    case 'unary': {
      const v = asNumber(evaluate(node.arg, ctx))
      return node.op === '-' ? -v : v
    }
    case 'binary': {
      if (node.op === '&') return asString(evaluate(node.left, ctx)) + asString(evaluate(node.right, ctx))
      if (['=', '<>', '<', '<=', '>', '>='].includes(node.op)) {
        const l = evaluate(node.left, ctx)
        const r = evaluate(node.right, ctx)
        return compare(node.op, l, r)
      }
      const l = asNumber(evaluate(node.left, ctx))
      const r = asNumber(evaluate(node.right, ctx))
      switch (node.op) {
        case '+':
          return l + r
        case '-':
          return l - r
        case '*':
          return l * r
        case '/':
          if (r === 0) throw new FormulaError('#DIV/0!')
          return l / r
        case '^':
          return l ** r
      }
      throw new FormulaError('#NAME?')
    }
    case 'call': {
      const fn = FUNCTIONS[node.name]
      if (!fn) throw new FormulaError('#NAME?')
      return fn(node.args, ctx)
    }
  }
}

function compare(op: string, l: CellValue, r: CellValue): boolean {
  // Same-type comparisons are the common case; mixed types just fall back to
  // string comparison rather than throwing, matching Excel's leniency here.
  const bothNumeric = typeof l === 'number' && typeof r === 'number'
  const a = bothNumeric ? (l as number) : asString(l)
  const b = bothNumeric ? (r as number) : asString(r)
  switch (op) {
    case '=':
      return a === b
    case '<>':
      return a !== b
    case '<':
      return a < b
    case '<=':
      return a <= b
    case '>':
      return a > b
    case '>=':
      return a >= b
  }
  return false
}

export function evaluateFormula(source: string, ctx: EvalContext): FormulaResult {
  try {
    const node = parseFormula(source)
    return { value: evaluate(node, ctx) }
  } catch (err) {
    if (err instanceof FormulaError) return { value: null, error: err.code }
    return { value: null, error: '#ERROR!' }
  }
}
