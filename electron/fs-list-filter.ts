/**
 * 文件名过滤（「获取文件夹列表」「批量重命名」等组件面板上的「文件过滤」都用这一份）。
 *
 * 支持：
 *   - 通配符：`*.jpg`、`a*.txt`、`照片?.png`（`*` 任意长度、`?` 单字符）
 *   - 只写扩展名：`txt` / `.txt`（等价于 `*.txt`）——用户最自然的输入方式
 *   - 完整文件名：`第07张.txt`（按名称后缀匹配，便于只处理某个具体文件）
 *   - 多个条件用逗号 / 中文逗号 / 竖线分隔，命中任意一个就算匹配
 *
 * 【坑】旧实现先把开头的 `*.` 换成 `.` 再做 endsWith 后缀匹配，于是 `a*.txt`
 * 退化成「文件名必须以 `a*.txt` 结尾」→ 永远匹配不到文件，组件只报「没有匹配的文件」，
 * 用户看到的是「明明有文件却不动」。修成通配符匹配后 `*.jpg`/`a*.txt` 都按预期工作。
 */
export function buildNameMatcher(filter: any): (name: string) => boolean {
  const text = String(filter ?? '').trim();
  if (!text) return () => true;
  const matchers = text
    .split(/[,，|]/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p): ((name: string) => boolean) => {
      if (p.includes('*') || p.includes('?')) {
        const re = new RegExp(
          '^' + p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$',
          'i',
        );
        return (name) => re.test(name);
      }
      // 没有通配符时：`.txt` / `txt` 当作扩展名；带点的完整文件名（`第07张.txt`）按名称后缀匹配，
      // 这样「按扩展名过滤」和「只处理某个具体文件」两种写法都能如预期工作。
      const suffix = (p.startsWith('.') || !p.includes('.') ? '.' + p.replace(/^\./, '') : p).toLowerCase();
      return (name) => name.toLowerCase().endsWith(suffix);
    });
  if (!matchers.length) return () => true;
  return (name) => matchers.some((m) => m(name));
}
