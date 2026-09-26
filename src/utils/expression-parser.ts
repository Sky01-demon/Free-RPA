// Simple expression parser for RPA variables
// 语义与引擎一致：整串 {{expr}} 按表达式求值；混排文本仅做 {{路径}} 插值；普通字符串原样保留

/**
 * 把 {{...}} 里的路径解析成取值结果。
 *
 * 为什么要路径：表单类组件（自定义对话框）的结果是个对象，用户要写 {{formResult.用户名}}；
 * 「列表第 0 项」这种也要能取（{{list[0]}} / {{list.0}}）。所以插值不能只认裸变量名。
 */
export function resolvePath(variables: Record<string, any>, rawPath: unknown): { found: boolean; value: any } {
  const path = String(rawPath ?? '').trim();
  if (!path) return { found: false, value: undefined };

  // a.b[0]["c"] → ['a','b','0','c']；中文键名、带引号的键名都能取
  const keys: string[] = [];
  for (const segment of path.split('.')) {
    if (!segment) continue;
    const head = /^[^[\]]*/.exec(segment)?.[0] || '';
    if (head) keys.push(head);
    for (const bracket of segment.match(/\[[^\]]*\]/g) || []) {
      keys.push(bracket.slice(1, -1).trim().replace(/^['"]|['"]$/g, ''));
    }
  }
  if (!keys.length || !(keys[0] in variables)) return { found: false, value: undefined };

  let current: any = variables[keys[0]];
  for (let i = 1; i < keys.length; i++) {
    if (current === null || current === undefined) return { found: false, value: undefined };
    const next = current[keys[i]];
    if (next === undefined) return { found: false, value: undefined };
    current = next;
  }
  return { found: true, value: current };
}

/** 插值进文本时的显示形式：对象/数组给 JSON，其余给 String（false/number 都保留原样） */
export function formatValue(value: any): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

/** 混排文本里的 {{路径}} 插值（未定义的路径替换为空串） */
export function interpolateText(text: string, variables: Record<string, any>): string {
  return text.replace(/\{\{([^{}]+)\}\}/g, (_, inner) => {
    const { found, value } = resolvePath(variables, inner);
    return found ? formatValue(value) : '';
  });
}

export function resolveExpression(expr: string, variables: Record<string, any>): any {
  if (typeof expr !== 'string' || !expr) return expr;

  // 整串 {{...}} → 作为 JS 表达式求值；不是表达式但能当路径看待的（如 {{列表.0}}）按路径取
  const full = /^\s*\{\{([^{}]+)\}\}\s*$/.exec(expr);
  if (full) {
    const varNames = Object.keys(variables);
    const varValues = varNames.map(k => variables[k]);
    try {
      const fn = new Function(...varNames, `return ${full[1]}`);
      return fn(...varValues);
    } catch (err: any) {
      const { found, value } = resolvePath(variables, full[1]);
      if (found) return value;
      throw err;
    }
  }

  // 混排文本 → 仅插值
  if (expr.includes('{{')) {
    return interpolateText(expr, variables);
  }

  return expr;
}

// Validate expression syntax
// 只拦「明显写坏」的引用（空引用 / 括号不闭合）：
// {{变量}}、{{对象.字段}}、{{列表[0]}}、以及含空格运算符的整串表达式都应该是合法的。
export function validateExpression(expr: string): { valid: boolean; error?: string } {
  if (!expr) return { valid: true };

  const matches = expr.match(/\{\{([^{}]+)\}\}/g);
  if (!matches) {
    if (/\{\{\s*\}\}/.test(expr)) return { valid: false, error: '空的变量引用：{{}}' };
    if (expr.includes('{{') && !expr.includes('}}')) return { valid: false, error: '{{ 没有闭合的 }}' };
    return { valid: true };
  }
  for (const match of matches) {
    const path = match.slice(2, -2).trim();
    if (!path) return { valid: false, error: '空的变量引用：{{}}' };
    const opens = (path.match(/\[/g) || []).length;
    const closes = (path.match(/\]/g) || []).length;
    if (opens !== closes) return { valid: false, error: `下标括号不配对: ${path}` };
  }
  return { valid: true };
}

/** 提取引用的变量「根名」（{{a.b}} → a），用于依赖分析/去重 */
export function extractVariables(expr: string): string[] {
  if (!expr) return [];
  const matches = expr.match(/\{\{([^{}]+)\}\}/g);
  if (!matches) return [];
  return [...new Set(matches.map(m => {
    const path = m.slice(2, -2).trim();
    const root = /^[^.[\]]*/.exec(path)?.[0] || '';
    return root || path;
  }).filter(Boolean))];
}
