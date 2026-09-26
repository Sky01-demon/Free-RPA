/**
 * 邮件执行器（发送 / 收取 / 下载附件）。
 *
 * 协议实现在主进程 electron/mail-manager.ts（nodemailer + imapflow，懒加载）；
 * 渲染进程只经 preload 暴露的 electronAPI.mail 调用。这里负责把「面板字段」
 * 翻译成 IPC 参数、并把面板声明的输出回填成变量。
 * 没有桌面版（无 GUI 自测）时降级提示，不抛错中断流程。
 */
import { ExecutionContext } from './activity-router';
import { getApi } from './io-helpers';

type RegisterFn = (type: string, fn: (ctx: ExecutionContext) => Promise<any>) => void;

/** 地址/路径类字段的统一写法：分号或换行分隔（收件人、附件、PDF 列表都用它） */
export function splitList(raw: any): string[] {
  return String(raw ?? '')
    .split(/[;\n\r]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * 面板的「加密方式」→ 主进程的 secure 布尔。
 * ssl = 465/993 直连加密；starttls = 587/143 明文起步再升级（false 不是「不加密」，见 mail-manager）。
 */
export function toSecure(panel: any): boolean {
  return String(panel ?? 'ssl') !== 'starttls';
}

/** 账号字段：三个组件共用；端口留空就不传，让主进程按加密方式取默认值（465/993 或 587/143） */
function accountOf(config: Record<string, any>) {
  const { host, port, secure, user, password } = config;
  const empty = port === undefined || port === null || port === '';
  return {
    host: String(host ?? ''),
    port: empty ? undefined : Number(port),
    secure: toSecure(secure),
    user: String(user ?? ''),
    password: String(password ?? ''),
  };
}

/** 取邮件 API；没有桌面版时给一次可读的提示并返回 null（调用方降级返回） */
function mailApi(ctx: ExecutionContext, feature: string): any {
  const api = getApi();
  if (!api?.mail) {
    ctx.log('warn', `ℹ️ ${feature}需要 Electron 桌面版（当前环境不可用，已跳过）`);
    return null;
  }
  return api.mail;
}

export function registerMailExecutors(register: RegisterFn) {
  register('mail.send', async (ctx) => {
    const { to, cc, bcc, subject, bodyType, body, attachments } = ctx.config;
    const account = accountOf(ctx.config);
    const api = mailApi(ctx, '发送邮件');
    const toList = splitList(to);
    const attList = splitList(attachments);
    if (!api) return { messageId: '', sent: false };
    if (!toList.length) {
      ctx.log('error', '❌ 缺少收件人：请填「收件人」（多个用分号或换行分隔）');
      return { messageId: '', sent: false };
    }
    const isHtml = String(bodyType || 'text') === 'html';
    ctx.log('info', `📤 正在发送邮件：${subject || '(无主题)'} → ${toList.join(', ')}${attList.length ? `（附件 ${attList.length} 个）` : ''}`);
    const res = await api.send({
      ...account,
      to: toList.join(';'),
      cc: splitList(cc).join(';'),
      bcc: splitList(bcc).join(';'),
      subject: String(subject ?? ''),
      text: isHtml ? undefined : String(body ?? ''),
      html: isHtml ? String(body ?? '') : undefined,
      attachments: attList.join(';'),
    });
    const messageId = String(res?.messageId || '');
    const rejected: string[] = Array.isArray(res?.rejected) ? res.rejected : [];
    if (rejected.length) ctx.log('warn', `⚠️ 部分地址被服务器拒收：${rejected.join(', ')}`);
    ctx.log('success', `✅ 邮件已发出${messageId ? `（${messageId}）` : ''}${Array.isArray(res?.accepted) && res.accepted.length ? `，已投递 ${res.accepted.length} 个地址` : ''}`);
    return { messageId, sent: true };
  });

  register('mail.receive', async (ctx) => {
    const { folder, unreadOnly, subjectContains, fromContains, sinceDays, limit, resultVariable } = ctx.config;
    const account = accountOf(ctx.config);
    const api = mailApi(ctx, '收取邮件');
    if (!api) return { messages: [], count: 0 };
    const days = sinceDays === undefined || sinceDays === null || sinceDays === '' ? 0 : Number(sinceDays) || 0;
    const opts = {
      ...account,
      folder: String(folder || 'INBOX'),
      unreadOnly: unreadOnly === true,
      subjectContains: String(subjectContains ?? ''),
      fromContains: String(fromContains ?? ''),
      sinceDays: days,
      limit: Number(limit) || 10,
    };
    ctx.log('info', `📥 正在收取邮件：${opts.folder}${opts.unreadOnly ? '（只看未读）' : ''}${days ? `（最近 ${days} 天）` : ''}${opts.subjectContains ? `（主题含「${opts.subjectContains}」）` : ''}`);
    const res = await api.receive(opts);
    const messages: any[] = Array.isArray(res?.messages) ? res.messages : [];
    if (resultVariable) ctx.setVariable(resultVariable, messages);
    ctx.log('success', messages.length
      ? `✅ 收取到 ${messages.length} 封，已存入变量 {{${resultVariable}}}（最新一封：${messages[0]?.subject || '(无主题)'}）`
      : `✅ 收取完成：没有符合条件的邮件（仍写入 {{${resultVariable}}} = 空列表）`);
    return { messages, count: messages.length };
  });

  register('mail.attachments', async (ctx) => {
    const { folder, uid, subjectContains, saveDir, resultVariable } = ctx.config;
    const account = accountOf(ctx.config);
    const api = mailApi(ctx, '下载邮件附件');
    if (!api) return { files: [], count: 0, success: false };
    const uidText = String(uid ?? '').trim();
    const opts = {
      ...account,
      folder: String(folder || 'INBOX'),
      uid: uidText ? Number(uidText) || 0 : 0,
      subjectContains: String(subjectContains ?? ''),
      saveDir: String(saveDir ?? ''),
    };
    if (!opts.saveDir) {
      ctx.log('error', '❌ 缺少「保存目录」：附件要存到哪里');
      return { files: [], count: 0, success: false };
    }
    ctx.log('info', `📎 正在下载附件到 ${opts.saveDir}（${opts.uid ? `按 uid=${opts.uid}` : `按主题含「${opts.subjectContains}」找最新一封`}）`);
    const res = await api.attachments(opts);
    const files: string[] = Array.isArray(res?.files) ? res.files : [];
    if (resultVariable) ctx.setVariable(resultVariable, files);
    ctx.log(files.length ? 'success' : 'warn', files.length
      ? `✅ 已下载 ${files.length} 个附件：${files.map((f) => f.split(/[\\/]/).pop()).join(', ')}`
      : '⚠️ 没有下载到附件：这封邮件没有附件，或没匹配到邮件（检查主题/uID）');
    return { files, count: files.length, success: true };
  });
}
