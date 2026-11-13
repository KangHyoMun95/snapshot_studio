import { getPath } from './path';

/**
 * Parser biểu thức nhỏ cho `computed` — KHÔNG dùng eval/new Function.
 * Hỗ trợ: số, chuỗi '...', đường dẫn field, + - * / %, so sánh, ngoặc, hàm:
 *   sum(arr[, 'expr']), avg(arr[, 'expr']), count(arr), min(a,b,..), max(a,b,..), round(x[, n]), abs(x)
 */

export class ExprError extends Error {}

type Ast =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  | { t: 'ref'; path: string }
  | { t: 'neg'; e: Ast }
  | { t: 'bin'; op: string; l: Ast; r: Ast }
  | { t: 'call'; fn: string; args: Ast[] };

type Token =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'id'; v: string }
  | { k: 'op'; v: string };

const FUNCTIONS = ['sum', 'avg', 'count', 'min', 'max', 'round', 'abs'] as const;
const ITEM_FNS = new Set(['sum', 'avg']);

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i] as string;
    if (/\s/.test(c)) {
      i++;
    } else if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const m = /^\d*\.?\d+/.exec(src.slice(i)) as RegExpExecArray;
      out.push({ k: 'num', v: Number(m[0]) });
      i += m[0].length;
    } else if (c === "'" || c === '"') {
      const end = src.indexOf(c, i + 1);
      if (end === -1) throw new ExprError('Chuỗi không đóng');
      out.push({ k: 'str', v: src.slice(i + 1, end) });
      i = end + 1;
    } else if (/[A-Za-z_$]/.test(c)) {
      const m = /^[A-Za-z_$][\w$]*(?:\.[\w$]+)*/.exec(src.slice(i)) as RegExpExecArray;
      out.push({ k: 'id', v: m[0] });
      i += m[0].length;
    } else {
      const two = src.slice(i, i + 2);
      if (['>=', '<=', '==', '!='].includes(two)) {
        out.push({ k: 'op', v: two });
        i += 2;
      } else if ('+-*/%()<>,'.includes(c)) {
        out.push({ k: 'op', v: c });
        i++;
      } else {
        throw new ExprError(`Ký tự không hợp lệ "${c}"`);
      }
    }
  }
  return out;
}

class Parser {
  private pos = 0;
  constructor(private readonly tokens: Token[]) {}

  parse(): Ast {
    const ast = this.compare();
    if (this.pos < this.tokens.length) throw new ExprError('Biểu thức thừa phần cuối');
    return ast;
  }

  private peekOp(...ops: string[]): string | undefined {
    const t = this.tokens[this.pos];
    return t && t.k === 'op' && ops.includes(t.v) ? t.v : undefined;
  }

  private compare(): Ast {
    let l = this.add();
    for (let op = this.peekOp('>', '<', '>=', '<=', '==', '!='); op;) {
      this.pos++;
      l = { t: 'bin', op, l, r: this.add() };
      op = this.peekOp('>', '<', '>=', '<=', '==', '!=');
    }
    return l;
  }

  private add(): Ast {
    let l = this.mul();
    for (let op = this.peekOp('+', '-'); op; op = this.peekOp('+', '-')) {
      this.pos++;
      l = { t: 'bin', op, l, r: this.mul() };
    }
    return l;
  }

  private mul(): Ast {
    let l = this.unary();
    for (let op = this.peekOp('*', '/', '%'); op; op = this.peekOp('*', '/', '%')) {
      this.pos++;
      l = { t: 'bin', op, l, r: this.unary() };
    }
    return l;
  }

  private unary(): Ast {
    if (this.peekOp('-')) {
      this.pos++;
      return { t: 'neg', e: this.unary() };
    }
    if (this.peekOp('+')) {
      this.pos++;
      return this.unary();
    }
    return this.primary();
  }

  private primary(): Ast {
    const t = this.tokens[this.pos++];
    if (!t) throw new ExprError('Biểu thức chưa hoàn chỉnh');
    if (t.k === 'num') return { t: 'num', v: t.v };
    if (t.k === 'str') return { t: 'str', v: t.v };
    if (t.k === 'id') {
      if (this.peekOp('(')) {
        if (!(FUNCTIONS as readonly string[]).includes(t.v)) {
          throw new ExprError(`Hàm không được hỗ trợ: ${t.v}`);
        }
        this.pos++;
        const args: Ast[] = [];
        if (!this.peekOp(')')) {
          args.push(this.compare());
          while (this.peekOp(',')) {
            this.pos++;
            args.push(this.compare());
          }
        }
        if (!this.peekOp(')')) throw new ExprError('Thiếu dấu )');
        this.pos++;
        return { t: 'call', fn: t.v, args };
      }
      return { t: 'ref', path: t.v };
    }
    if (t.v === '(') {
      const e = this.compare();
      if (!this.peekOp(')')) throw new ExprError('Thiếu dấu )');
      this.pos++;
      return e;
    }
    throw new ExprError(`Không mong đợi "${t.v}"`);
  }
}

const cache = new Map<string, Ast>();

export function parseExpr(src: string): Ast {
  let ast = cache.get(src);
  if (!ast) {
    ast = new Parser(tokenize(src)).parse();
    cache.set(src, ast);
  }
  return ast;
}

/* ------------------------------ Evaluate ---------------------------------- */

type Scope = { item?: unknown; root: unknown };
type Val = number | string | boolean;

function num(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') {
    const n = Number(v);
    return Number.isFinite(n) && v.trim() !== '' ? n : 0;
  }
  return 0;
}

function lookup(path: string, scope: Scope): unknown {
  if (path === '$item') return scope.item;
  if (scope.item !== undefined && scope.item !== null && typeof scope.item === 'object') {
    const v = getPath(scope.item, path);
    if (v !== undefined) return v;
  }
  return getPath(scope.root, path);
}

function evalNode(n: Ast, scope: Scope): Val {
  switch (n.t) {
    case 'num':
    case 'str':
      return n.v;
    case 'ref': {
      const v = lookup(n.path, scope);
      return typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean' ? v : 0;
    }
    case 'neg':
      return -num(evalNode(n.e, scope));
    case 'bin': {
      const l = evalNode(n.l, scope);
      const r = evalNode(n.r, scope);
      switch (n.op) {
        case '+':
          return typeof l === 'string' || typeof r === 'string' ? `${l}${r}` : num(l) + num(r);
        case '-':
          return num(l) - num(r);
        case '*':
          return num(l) * num(r);
        case '/': {
          const d = num(r);
          return d === 0 ? 0 : num(l) / d;
        }
        case '%': {
          const d = num(r);
          return d === 0 ? 0 : num(l) % d;
        }
        case '>':
          return num(l) > num(r);
        case '<':
          return num(l) < num(r);
        case '>=':
          return num(l) >= num(r);
        case '<=':
          return num(l) <= num(r);
        case '==':
          return l === r;
        default:
          return l !== r;
      }
    }
    case 'call':
      return evalCall(n.fn, n.args, scope);
  }
}

function arrayArg(arg: Ast | undefined, scope: Scope): unknown[] {
  if (!arg) return [];
  const v = arg.t === 'ref' ? lookup(arg.path, scope) : undefined;
  return Array.isArray(v) ? v : [];
}

function evalCall(fn: string, args: Ast[], scope: Scope): Val {
  if (fn === 'count') return arrayArg(args[0], scope).length;
  if (ITEM_FNS.has(fn)) {
    const items = arrayArg(args[0], scope);
    const exprArg = args[1];
    const itemAst = exprArg?.t === 'str' ? parseExpr(exprArg.v) : undefined;
    const values = items.map((item) =>
      itemAst ? num(evalNode(itemAst, { item, root: scope.root })) : num(item),
    );
    const total = values.reduce((a, b) => a + b, 0);
    return fn === 'sum' ? total : values.length ? total / values.length : 0;
  }
  const nums = args.map((a) => num(evalNode(a, scope)));
  switch (fn) {
    case 'min':
      return nums.length ? Math.min(...nums) : 0;
    case 'max':
      return nums.length ? Math.max(...nums) : 0;
    case 'abs':
      return Math.abs(nums[0] ?? 0);
    default: {
      const digits = nums[1] ?? 0;
      const f = 10 ** digits;
      return Math.round((nums[0] ?? 0) * f) / f;
    }
  }
}

export function evaluateExpr(src: string, root: unknown): Val {
  return evalNode(parseExpr(src), { root });
}

/* ------------------------------ Analysis ---------------------------------- */

export interface ExprRefs {
  /** Đường dẫn tham chiếu tới dữ liệu gốc (hoặc tới tên computed khác). */
  refs: string[];
  /** Với `sum(arr,'expr')`/`avg`: đường dẫn bên trong biểu thức con, tính theo phần tử của `arr`. */
  itemRefs: { arrayPath: string; refs: string[] }[];
}

export function analyzeExpr(src: string): ExprRefs {
  const out: ExprRefs = { refs: [], itemRefs: [] };
  const walk = (n: Ast): void => {
    switch (n.t) {
      case 'ref':
        out.refs.push(n.path);
        break;
      case 'neg':
        walk(n.e);
        break;
      case 'bin':
        walk(n.l);
        walk(n.r);
        break;
      case 'call': {
        const [first, second] = n.args;
        if (ITEM_FNS.has(n.fn) && first?.t === 'ref' && second?.t === 'str') {
          out.refs.push(first.path);
          out.itemRefs.push({ arrayPath: first.path, refs: analyzeExpr(second.v).refs });
        } else {
          n.args.forEach(walk);
        }
      }
    }
  };
  walk(parseExpr(src));
  return out;
}

/* ------------------------------ Computed ---------------------------------- */

export interface ComputedField {
  name: string;
  expr: string;
}

/** Trả về bản sao dữ liệu cộng thêm các trường computed (tính tuần tự, trường sau dùng được trường trước). */
export function applyComputed(
  data: Record<string, unknown>,
  computed: readonly ComputedField[] | undefined,
): Record<string, unknown> {
  if (!computed?.length) return data;
  const out: Record<string, unknown> = { ...data };
  for (const c of computed) {
    try {
      out[c.name] = evaluateExpr(c.expr, out);
    } catch {
      out[c.name] = null;
    }
  }
  return out;
}
