/**
 * 邮件自动化（主进程）：SMTP 发送 / IMAP 收取 / 附件下载。
 *
 * 为什么放主进程：渲染进程没有 Node 权限（contextIsolation），nodemailer/imapflow
 * 只能在这里 require；执行器只负责收集参数、调用 window.electronAPI.mail.*。
 *
 * 纯函数导出（sendMail / receiveMail / downloadAttachments）+ registerMailIPC()
 * 的分法，是为了 selftest 能在 Node 里直接调函数做真实回归（不打 IPC）。
 */

export interface MailAccount {
  host: string;
  port?: number;
  /** true=465 直连 SSL；false 走 STARTTLS（587）。留空按端口推断 */
  secure?: boolean;
  user: string;
  password: string;
}

export interface SendMailOptions extends MailAccount {
  from?: string;
  to: string;
  cc?: string;
  bcc?: string;
  subject?: string;
  text?: string;
  html?: string;
  /** 附件本地路径，多个用分号/换行分隔 */
  attachments?: string;
  timeoutSec?: number;
}

function splitPaths(raw: any): string[] {
  return String(raw || '').split(/[;\n]/).map((s) => s.trim()).filter(Boolean);
}

/** 懒加载驱动：没装的时候给一句能看懂的报错，而不是抛 Cannot find module */
function loadDriver(name: string): any {
  try {
    return require(name);
  } catch (err: any) {
    throw new Error(`邮件驱动 ${name} 未安装：${err.message}`);
  }
}

/** SMTP 发送邮件 */
export async function sendMail(opts: SendMailOptions): Promise<{ messageId?: string; accepted?: string[]; rejected?: string[] }> {
  const { host, user, password, to } = opts;
  if (!host || !user || !password) throw new Error('SMTP 参数不完整：需要 服务器地址 / 账号 / 密码或授权码');
  if (!to) throw new Error('缺少收件人（to）');
  const port = Number(opts.port) || (opts.secure === false ? 587 : 465);
  const secure = opts.secure === undefined ? port === 465 : !!opts.secure;
  const nodemailer = loadDriver('nodemailer');
  const transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass: password },
    connectionTimeout: (Number(opts.timeoutSec) || 30) * 1000,
  });
  try {
    const info = await transporter.sendMail({
      from: opts.from || user,
      to,
      cc: opts.cc || undefined,
      bcc: opts.bcc || undefined,
      subject: opts.subject || '',
      text: opts.text || undefined,
      html: opts.html || undefined,
      attachments: splitPaths(opts.attachments).map((p) => ({ path: p })),
    });
    return {
      messageId: info?.messageId,
      accepted: (info?.accepted || []).map((a: any) => (typeof a === 'string' ? a : a?.address)).filter(Boolean),
      rejected: (info?.rejected || []).map((a: any) => (typeof a === 'string' ? a : a?.address)).filter(Boolean),
    };
  } finally {
    transporter.close?.();
  }
}

export interface ReceiveMailOptions extends MailAccount {
  folder?: string;
  /** 只取未读 */
  unreadOnly?: boolean;
  /** 主题包含（模糊匹配） */
  subjectContains?: string;
  /** 发件人包含 */
  fromContains?: string;
  /** 最多取几封（默认 10，最多 50） */
  limit?: number;
  /** 只看最近 N 天的邮件（0/留空 = 不限） */
  sinceDays?: number;
}

export interface MailMessage {
  uid: number;
  subject: string;
  from: string;
  to: string;
  date: string;
  seen: boolean;
  attachments: { name: string; size: number }[];
}

function addrList(list: any): string {
  return (Array.isArray(list) ? list : [])
    .map((a: any) => (typeof a === 'string' ? a : a?.address || a?.name || '')).filter(Boolean).join(', ');
}

async function withImap<T>(account: MailAccount, folder: string, fn: (client: any, mailbox: string) => Promise<T>): Promise<T> {
  const { ImapFlow } = loadDriver('imapflow');
  const port = Number(account.port) || (account.secure === false ? 143 : 993);
  const secure = account.secure === undefined ? port === 993 : !!account.secure;
  const client = new ImapFlow({
    host: account.host,
    port,
    secure,
    auth: { user: account.user, pass: account.password },
    logger: false,
    emitLogs: false,
  });
  await client.connect();
  try {
    return await fn(client, folder || 'INBOX');
  } finally {
    try { await client.logout(); } catch { try { client.close(); } catch { /* 已断开 */ } }
  }
}

/** 收取邮件（IMAP）：返回信封级信息 + 附件名（不下载正文，速度优先） */
export async function receiveMail(opts: ReceiveMailOptions): Promise<{ messages: MailMessage[]; count: number }> {
  if (!opts.host || !opts.user || !opts.password) throw new Error('IMAP 参数不完整：需要 服务器地址 / 账号 / 密码或授权码');
  const limit = Math.min(50, Math.max(1, Math.floor(Number(opts.limit) || 10)));
  return withImap(opts, opts.folder || 'INBOX', async (client, mailbox) => {
    const lock = await client.getMailboxLock(mailbox);
    const messages: MailMessage[] = [];
    try {
      const criteria: Record<string, any> = {};
      if (opts.unreadOnly) criteria.seen = false;
      if (opts.sinceDays && Number(opts.sinceDays) > 0) {
        criteria.since = new Date(Date.now() - Number(opts.sinceDays) * 86400_000);
      }
      if (opts.subjectContains) criteria.subject = opts.subjectContains;
      if (opts.fromContains) criteria.from = opts.fromContains;
      let uids: number[] = (await client.search(criteria, { uid: true })) || [];
      // 新邮件优先
      uids = uids.slice(-limit).reverse();

      for (const uid of uids) {
        const msg = await client.fetchOne(String(uid), { envelope: true, bodyStructure: true, flags: true, uid: true }, { uid: true });
        if (!msg) continue;
        const attachments: { name: string; size: number }[] = [];
        const walk = (node: any) => {
          if (!node) return;
          if (node.disposition === 'attachment' || (node.dispositionParameters && node.dispositionParameters.filename)) {
            attachments.push({
              name: node.dispositionParameters?.filename || node.parameters?.name || `attachment_${node.part}`,
              size: Number(node.size) || 0,
            });
          }
          (node.childNodes || []).forEach(walk);
        };
        walk(msg.bodyStructure);
        messages.push({
          uid: Number(msg.uid || uid),
          subject: msg.envelope?.subject || '(无主题)',
          from: addrList(msg.envelope?.from),
          to: addrList(msg.envelope?.to),
          date: msg.envelope?.date ? new Date(msg.envelope.date).toISOString() : '',
          seen: !!(msg.flags && msg.flags.has && msg.flags.has('\\Seen')),
          attachments,
        });
      }
      return { messages, count: messages.length };
    } finally {
      lock.release();
    }
  });
}

export interface DownloadAttachmentsOptions extends ReceiveMailOptions {
  /** 邮件 uid（「收取邮件」结果里取）；填了优先于主题匹配 */
  uid?: number;
  /** uid 没填时按主题模糊匹配最新一封 */
  subjectContains?: string;
  /** 附件保存目录 */
  saveDir: string;
}

/** 下载某封邮件的全部附件（真实落盘，重名自动加序号） */
export async function downloadAttachments(opts: DownloadAttachmentsOptions): Promise<{ files: string[]; count: number }> {
  if (!opts.saveDir) throw new Error('缺少附件保存目录');
  const fs = await import('node:fs');
  const path = await import('node:path');
  await fs.promises.mkdir(opts.saveDir, { recursive: true });
  return withImap(opts, opts.folder || 'INBOX', async (client, mailbox) => {
    const lock = await client.getMailboxLock(mailbox);
    const files: string[] = [];
    try {
      let targetUid = Number(opts.uid) || 0;
      if (!targetUid) {
        const criteria: Record<string, any> = {};
        if (opts.subjectContains) criteria.subject = opts.subjectContains;
        const uids: number[] = (await client.search(criteria, { uid: true })) || [];
        if (!uids.length) throw new Error(`没找到匹配的邮件（主题包含「${opts.subjectContains || '任意'}」）`);
        targetUid = uids[uids.length - 1];
      }
      const msg = await client.fetchOne(String(targetUid), { bodyStructure: true }, { uid: true });
      if (!msg?.bodyStructure) throw new Error(`邮件 ${targetUid} 不存在或已删除`);
      const parts: any[] = [];
      const walk = (node: any) => {
        if (!node) return;
        if (node.disposition === 'attachment' || (node.dispositionParameters && node.dispositionParameters.filename)) parts.push(node);
        (node.childNodes || []).forEach(walk);
      };
      walk(msg.bodyStructure);
      if (!parts.length) return { files: [], count: 0 };

      const used = new Set<string>();
      for (const part of parts) {
        const name = part.dispositionParameters?.filename || part.parameters?.name || `attachment_${part.part}`;
        // 重名加序号，绝不静默覆盖
        let finalName = name;
        let n = 2;
        while (used.has(finalName.toLowerCase())) {
          const ext = path.extname(name);
          finalName = `${path.basename(name, ext)}_${n++}${ext}`;
        }
        used.add(finalName.toLowerCase());
        const dl = await client.download(String(targetUid), part.part, { uid: true });
        if (!dl?.content) continue;
        const chunks: Buffer[] = [];
        for await (const chunk of dl.content) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        const out = path.join(opts.saveDir, finalName);
        await fs.promises.writeFile(out, Buffer.concat(chunks));
        files.push(out);
      }
      return { files, count: files.length };
    } finally {
      lock.release();
    }
  });
}

export function registerMailIPC(ipcMain: any) {
  ipcMain.handle('mail:send', async (_e: any, opts: SendMailOptions) => sendMail(opts));
  ipcMain.handle('mail:receive', async (_e: any, opts: ReceiveMailOptions) => receiveMail(opts));
  ipcMain.handle('mail:attachments', async (_e: any, opts: DownloadAttachmentsOptions) => downloadAttachments(opts));
}
