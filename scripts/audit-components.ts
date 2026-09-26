/**
 * 组件体检 CLI：npm run audit
 * 逻辑在 scripts/audit-lib.ts（自测也用同一份，保证两边标准一致）。
 */
import { runComponentAudit, KIND_LABELS, KIND_ORDER, Finding } from './audit-lib';

async function main() {
  const audit = await runComponentAudit();

  console.log(`\n组件数: ${audit.total}\n`);
  const byCategory = new Map<string, typeof audit.results>();
  for (const r of audit.results) {
    const list = byCategory.get(r.def.category) || [];
    list.push(r);
    byCategory.set(r.def.category, list);
  }
  for (const [category, list] of byCategory) {
    console.log(`【${category}】`);
    for (const r of list) {
      const bad = audit.findings.filter((f) => f.type === r.def.type);
      const mark = bad.length ? '✗' : '✓';
      console.log(`  ${mark} ${r.def.type.padEnd(24)} ${r.def.label.padEnd(14, ' ')} ${String(r.ms).padStart(5)}ms  返回[${r.returns.join(',')}]`);
      if (r.error) console.log(`      ! ${r.error.substring(0, 120)}`);
    }
  }

  const kinds: Record<string, Finding[]> = {};
  for (const f of audit.findings) (kinds[f.kind] = kinds[f.kind] || []).push(f);
  console.log('\n===== 问题清单 =====');
  let printed = false;
  for (const kind of KIND_ORDER) {
    const list = kinds[kind] || [];
    if (!list.length) continue;
    printed = true;
    console.log(`\n-- ${KIND_LABELS[kind]}（${list.length}）`);
    for (const f of list) console.log(`   ${f.type}: ${f.detail}`);
  }
  if (!printed) console.log('  （无）');

  console.log(`\n体检完成：${audit.total} 个组件，问题 ${audit.hard} 个，全部发现 ${audit.findings.length} 个`);
  process.exit(audit.hard ? 1 : 0);
}

main().catch((err) => { console.error('体检脚本异常:', err); process.exit(2); });
