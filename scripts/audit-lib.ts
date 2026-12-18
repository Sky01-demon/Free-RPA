/**
 * 组件体检核心：把「活动面板里的每个组件」都真实跑一遍，找出
 *   1. 没有执行器（点了没反应）
 *   2. 执行即抛异常（会中断流程）
 *   3. 执行器读取的配置项 ≠ 属性面板声明的配置项（面板上填的值被无视 / 读了个不存在的键）
 *   4. 面板上有但执行器从不读取（死配置）
 *   5. 声明的输出变量没返回（后续节点 {{xxx}} 拿不到值）
 *   6. 该调用的能力没被调用（例如截图组件压根没调用截图接口）
 *
 * 每个 select 属性都会按它的每个选项各跑一遍（配置读取/返回/调用取并集），
 * 这样才能覆盖「点击模式=图像识别」这类只在特定选项下才走到的分支。
 *
 * 用法：CLI 见 scripts/audit-components.ts；自测见 scripts/selftest.ts。
 */
import { allActivities } from '../src/activities';
import { executeActivity, ExecutionContext } from '../src/engines/executors/activity-router';
import { buildXlsx } from '../src/utils/xlsx';
import { buildNameMatcher } from '../electron/fs-list-filter';
import { ELEMENT_PROPS, elementRefKey } from '../src/engines/element-ref';
import type { ActivityDefinition, PageObject } from '../src/types';
import * as fsp from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

export type Kind = 'no-executor' | 'throw' | 'config-read-undeclared' | 'config-declared-unused' | 'missing-call' | 'output-missing' | 'no-return';

export interface Finding {
  type: string;
  kind: Kind;
  detail: string;
}

export interface ComponentResult {
  def: ActivityDefinition;
  returns: string[];
  called: string[];
  logs: { level: string; message: string }[];
  error?: string;
  ms: number;
}

export interface AuditOutcome {
  total: number;
  results: ComponentResult[];
  findings: Finding[];
  /** 硬问题数量（no-return 不计，Node 环境跑不了的图像能力也不算） */
  hard: number;
}

export const KIND_ORDER: Kind[] = ['no-executor', 'throw', 'config-read-undeclared', 'config-declared-unused', 'missing-call', 'output-missing', 'no-return'];

export const KIND_LABELS: Record<Kind, string> = {
  'no-executor': '没有执行器（组件点了没反应）',
  throw: '执行即抛异常（会中断流程）',
  'config-read-undeclared': '执行器读了面板上没有的配置项',
  'config-declared-unused': '面板上有但执行器没用（死配置）',
  'missing-call': '没有调用到应有的能力',
  'output-missing': '声明了输出但没返回（{{变量}} 拿不到）',
  'no-return': '没有任何返回值',
};

/** 分支句柄：flow 节点的这些「输出」其实是连线出口，不是变量 */
const BRANCH_OUTPUTS: Record<string, string[]> = {
  'flow.condition': ['true', 'false'],
  'flow.for': ['loop', 'done'],
  'flow.forEach': ['loop', 'done'],
  'flow.while': ['loop', 'done'],
  'flow.try': ['try', 'catch', 'finally'],
  'flow.retry': ['try', 'done', 'catch'],
};

/**
 * 这些组件「抛异常」本身就是它的功能，不算缺陷：
 * - flow.break / flow.continue：用约定错误信号打断循环，由引擎的循环捕获（不是失败）
 * - flow.throw：主动抛错组件，不抛就白搭
 */
const INTENTIONAL_THROW: Record<string, RegExp> = {
  'flow.break': /^BREAK_LOOP$/,
  'flow.continue': /^CONTINUE_LOOP$/,
  'flow.throw': /[\s\S]*/,
};

/** 环境依赖类错误（Node 自检里跑不了，不算缺陷） */
const ENV_ERROR = /需要 Electron|需要桌面版|不支持|当前环境|tesseract|OpenCV/i;

/** 「按用户选的级别打日志」本身就是这些组件的功能，它输出 error 级日志不算缺陷 */
const LOGGING_COMPONENTS = new Set(['system.log']);

/** 该组件至少要调用到这些能力 */
const EXPECTED_CALLS: Record<string, string[]> = {
  'browser.open': ['browser.open'],
  'browser.navigate': ['browser.navigate'],
  'browser.click': ['browser.waitForElement', 'browser.click'],
  'browser.input': ['browser.type'],
  'browser.extract': ['browser.extract'],
  'browser.waitElement': ['browser.waitForElement'],
  'browser.elementExists': ['browser.elementState'],
  'browser.screenshot': ['browser.screenshot', 'writeFile'],
  'browser.getHtml': ['browser.getHtml'],
  'browser.getLinks': ['browser.getLinks'],
  'browser.getFormFields': ['browser.getFormFields'],
  'browser.getScroll': ['browser.scroll'],
  'browser.scroll': ['browser.scroll'],
  'browser.getPage': ['browser.open', 'browser.setActive'],
  'browser.getElement': ['browser.waitForElement', 'browser.extract'],
  'browser.hover': ['browser.hover'],
  'browser.getAttribute': ['browser.extract'],
  'browser.drag': ['browser.drag'],
  'browser.uploadFile': ['browser.upload'],
  'browser.handleDialog': ['browser.handleDialog'],
  'browser.waitLoad': ['browser.waitForLoad'],
  'browser.select': ['browser.selectOption'],
  'browser.executeJs': ['browser.executeJs'],
  'desktop.mouseClick': ['desktopClick'],
  'desktop.mouseMove': ['desktopClick'],
  'desktop.keyboard': ['desktopKeys'],
  'desktop.hotkey': ['desktopHotkey'],
  'desktop.scroll': ['desktopScroll'],
  'desktop.window': ['desktopWindow'],
  'image.screenshot': ['screenshot', 'writeFile'],
  'file.readExcel': ['readFile'],
  'file.writeExcel': ['writeFile'],
  'file.readFile': ['readFile'],
  'file.writeFile': ['writeFile'],
  'file.readCsv': ['readFile'],
  'flow.subprocess': ['readFile'],
  'file.copy': ['fsCopy'],
  'file.move': ['fsMove'],
  'file.delete': ['fsDelete'],
  'file.mkdir': ['fsMkdir'],
  'file.exists': ['fsExists'],
  'file.listDir': ['fsList'],
  'file.pathOp': ['fsPath'],
  'file.archive': ['readFile', 'writeFile'],
  'table.export': ['writeFile'],
  'browser.download': ['browser.download'],
  'mail.send': ['mail.send'],
  'mail.receive': ['mail.receive'],
  'mail.attachments': ['mail.attachments'],
  'db.connect': ['db.connect'],
  'db.query': ['db.query'],
  'db.close': ['db.close'],
  'pdf.extractText': ['pdf.extractText'],
  'pdf.merge': ['pdf.merge'],
  'pdf.split': ['pdf.split'],
  'word.extractText': ['word.extractText'],
  'word.create': ['word.create'],
  'word.toPdf': ['word.toPdf'],
  'system.startProcess': ['process.start'],
  'system.killProcess': ['process.kill'],
  'system.listProcess': ['process.list'],
  'python.run': ['python.run'],
  // 调自定义模块也是走「执行代码」这条路（运行器脚本 + stdin 传参）
  'python.callModule': ['python.run'],
  'python.pipInstall': ['python.pipInstall'],
  'python.checkEnv': ['python.detect', 'python.modulesDir'],
  'python.openModulesDir': ['python.openModulesDir'],
};

interface Fixtures { workDir: string; xlsx: string; csv: string; txt: string; subFlow: string; png: string }


function fixturesFor(type: string, f: Fixtures): Record<string, any> {
  const map: Record<string, Record<string, any>> = {
    'file.readFile': { filePath: f.txt, encoding: 'utf-8', resultVar: 'fileContent' },
    'file.writeFile': { filePath: path.join(f.workDir, 'written.txt'), content: 'hello', mode: 'append', encoding: 'utf-8' },
    'file.readExcel': { filePath: f.xlsx, sheetName: '数据', range: 'A1:C10', hasHeader: true, resultVar: 'excelData' },
    'file.writeExcel': { filePath: path.join(f.workDir, 'out.xlsx'), data: [['name', 'score'], ['Alice', 90]], sheetName: 'Sheet1', startCell: 'A1', includeHeader: true },
    'file.readCsv': { filePath: f.csv, delimiter: ',', hasHeader: true, encoding: 'utf-8', resultVar: 'csvData' },
    // 细粒度文件操作：全部指向体检临时目录，真实跑一遍（不碰用户文件）
    'file.copy': { source: f.txt, target: path.join(f.workDir, 'copy.txt'), overwrite: true },
    'file.move': { source: path.join(f.workDir, 'copy.txt'), target: path.join(f.workDir, 'moved.txt'), overwrite: true },
    'file.delete': { target: path.join(f.workDir, 'moved.txt'), useTrash: false },
    'file.mkdir': { dirPath: path.join(f.workDir, 'newdir'), recursive: true },
    'file.exists': { target: f.txt, resultVariable: 'auditExists' },
    'file.listDir': { dirPath: f.workDir, filter: '*.txt', recursive: true, resultVariable: 'auditFiles' },
    'file.pathOp': { operation: 'join', path1: f.workDir, path2: 'a.txt', resultVariable: 'auditPath' },
    'file.archive': { operation: 'zip', source: f.txt, target: path.join(f.workDir, 'arch.zip') },
    'data.setVariable': { name: 'auditVar', value: '1+1', varType: 'number' },
    'data.expression': { expression: '1 + 1', resultVariable: 'auditExpr' },
    'data.stringOp': { input: 'hello world', param1: 'world', param2: 'RPA', operation: 'replace', resultVariable: 'auditStr' },
    'data.dateOp': { format: 'YYYY-MM-DD', offset: 1, input: '2024-01-01', resultVariable: 'auditDate' },
    'data.jsonParse': { input: '{"a":{"b":2},"list":[1,2,3]}', path: 'a.b', operation: 'extract', resultVariable: 'auditJson' },
    'http.get': { url: 'https://example.com/api', params: '{"page":1}', headers: '{"X-Test":"1"}', timeout: 10, resultVar: 'resp' },
    'http.post': { url: 'https://example.com/api', params: '{"page":1}', contentType: 'json', body: '{"a":1}', headers: '{"X-Test":"1"}', timeout: 10, resultVar: 'resp' },
    'http.request': { method: 'PUT', url: 'https://example.com/api', params: '{"page":1}', contentType: 'json', headers: '{}', body: '{"a":1}', timeout: 10, resultVar: 'resp' },
    'flow.subprocess': { file: f.subFlow, inputVars: 'x', outputVars: 'y=r' },
    // 遍历/重试/抛错：给字面量集合，保证执行器真的跑一遍（集合解析在引擎里）
    'flow.forEach': { list: '[1,2,3]', itemVariable: 'auditItem', indexVariable: 'auditIdx' },
    'flow.retry': { times: 1, interval: 0 },
    'flow.throw': { message: '体检主动抛错' },
    // 数据表：直接给真实表内容（resolveDataRef 也接受字面量 JSON），把筛选/排序/导出都真跑一遍
    'table.create': { columns: '姓名,年龄,城市', resultVariable: 'auditTable' },
    'table.addRow': { tableVar: '{"columns":["姓名","年龄"],"rows":[["张三",18]]}', values: '["李四",20]', position: 'append', resultVariable: 'auditTable' },
    'table.read': { tableVar: '{"columns":["姓名","年龄"],"rows":[["张三",18],["李四",20]]}', mode: 'cell', rowIndex: 1, column: '年龄', resultVariable: 'auditCell' },
    'table.filter': { tableVar: '{"columns":["姓名","年龄"],"rows":[["张三",18],["李四",20]]}', column: '年龄', operator: 'gt', value: 19, resultVariable: 'auditFiltered' },
    'table.transform': { tableVar: '{"columns":["姓名","年龄"],"rows":[["张三",18],["李四",20]]}', operation: 'sort', column: '年龄', order: 'desc', numeric: true, limit: 1, resultVariable: 'auditTable' },
    'table.export': { tableVar: '{"columns":["姓名","年龄"],"rows":[["张三",18]]}', filePath: path.join(f.workDir, 'table-out.xlsx'), format: 'xlsx', sheetName: 'Sheet1', includeHeader: true, resultVariable: 'auditPath' },
    // 接口返回的典型形态：列表包在 data.list 里，靠「取值路径」取到
    'table.fromJson': { input: '{"code":0,"data":{"list":[{"姓名":"张三","年龄":18},{"姓名":"李四","年龄":20}]}}', dataPath: 'data.list', columns: '', resultVariable: 'auditTable' },
    'table.toList': { tableVar: '{"columns":["姓名","年龄"],"rows":[["张三",18],["李四",20]]}', resultVariable: 'auditRowList' },
    'desktop.mouseClick': { clickMode: 'coordinates', x: 10, y: 20, templatePath: f.png, threshold: 0.8, button: 'left', clickCount: 1, delay: 0, moveDuration: 0 },
    'desktop.mouseMove': { x: 10, y: 20, duration: 0 },
    'desktop.keyboard': { text: 'hi', interval: 0 },
    'desktop.hotkey': { keys: 'ctrl+s' },
    'desktop.scroll': { x: 10, y: 20, direction: 'down', amount: 3 },
    'desktop.window': { action: 'maximize', windowTitle: '' },
    'image.screenshot': { savePath: path.join(f.workDir, 'shot.png'), region: '0,0,100,100' },
    'image.findTemplate': { templatePath: f.png, threshold: 0.8, tolerance: 30 },
    'image.ocr': { imagePath: '', language: 'eng', resultVariable: 'ocrResult' },
    'image.findText': { text: '登录', language: 'eng' },
    'image.findColor': { color: '#FF0000', tolerance: 10 },
    'browser.open': { url: 'https://example.com', browserKind: 'internal', headless: false, timeout: 5, newTab: true },
    'browser.navigate': { url: 'https://example.com', pageId: '', waitUntil: 'load' },
    'browser.click': { selector: '#login-btn', selectorType: 'css', waitTimeout: 1, clickType: 'click', pageId: '' },
    'browser.input': { selector: 'input[name=user]', text: 'hello', selectorType: 'css', clearBefore: true, delay: 0, pageId: '' },
    'browser.select': { selector: '#city', selectorType: 'css', value: 'bj', selectBy: 'value', pageId: '' },
    'browser.extract': { selector: '.title', selectorType: 'css', attribute: 'text', attributeName: 'data-id', extractAll: true, pageId: '' },
    'browser.waitElement': { selector: '#login-btn', selectorType: 'css', waitType: 'visible', timeout: 1, pageId: '' },
    // waitSeconds 写 0：体检时每个 select 分支都要跑，不能让 notExists 分支在 1 秒轮询里干等
    'browser.elementExists': { selector: '#login-btn', selectorType: 'css', condition: 'exists', waitSeconds: 0, resultVariable: 'auditExistsEl', pageId: '' },
    'browser.screenshot': { savePath: path.join(f.workDir, 'page.png'), fullPage: true, selector: '', pageId: '' },
    'browser.executeJs': { code: 'document.title', pageId: '' },
    'browser.getHtml': { pageId: '' },
    'browser.getLinks': { pageId: '' },
    'browser.getFormFields': { pageId: '' },
    'browser.getPages': { filter: '', index: 1 },
    'browser.getPage': { variableName: 'auditPage', url: 'https://example.com', browserKind: 'internal', filter: '', index: 1, setActive: true },
    'browser.getElement': { selector: '#login-btn', selectorType: 'css', variableName: 'auditEl', timeout: 1, pageId: '' },
    'browser.scroll': { direction: 'down', amount: 1, pageId: '' },
    // 下载：先点 list 里的第 1 个下载按钮再等下载；保存到一个带分隔符的目录（走「按网站建议的文件名」分支）
    'browser.download': { selector: '#dl', selectorType: 'css', selectorIndex: 1, savePath: path.join(f.workDir, 'dl') + path.sep, timeoutSec: 1, pageId: '', frameSelector: '' },
    // 邮件：账号字段用假服务器（体检不起真实连接，只核对参数拼装与输出回填）
    'mail.send': { host: 'smtp.example.com', port: 465, secure: 'ssl', user: 'me@example.com', password: 'secret', to: 'a@x.com;b@x.com', cc: '', bcc: '', subject: '体检邮件', bodyType: 'text', body: 'hello', attachments: f.txt },
    'mail.receive': { host: 'imap.example.com', port: 993, secure: 'ssl', user: 'me@example.com', password: 'secret', folder: 'INBOX', unreadOnly: false, subjectContains: '', fromContains: '', sinceDays: 0, limit: 3, resultVariable: 'auditMails' },
    'mail.attachments': { host: 'imap.example.com', port: 993, secure: 'ssl', user: 'me@example.com', password: 'secret', folder: 'INBOX', uid: '1', subjectContains: '', saveDir: path.join(f.workDir, 'attachments'), resultVariable: 'auditMailFiles' },
    // 数据库：sqlite 分支（真实驱动不在这里跑，参数形状要对）
    'db.connect': { type: 'sqlite', host: '', port: '', user: '', password: '', database: '', filePath: path.join(f.workDir, 'audit.db'), timeoutSec: 1, resultVariable: 'auditDb' },
    'db.query': { handle: 'auditDb', sql: 'SELECT * FROM users WHERE age > ?', params: '[18]', resultVariable: 'auditRows' },
    'db.close': { handle: 'auditDb' },
    // 办公文档：真实解析在主进程，这里只核对路径/参数与输出回填
    'pdf.extractText': { filePath: path.join(f.workDir, 'audit.pdf'), resultVariable: 'auditPdfText' },
    'pdf.merge': { paths: [path.join(f.workDir, 'a.pdf'), path.join(f.workDir, 'b.pdf')].join('\n'), outPath: path.join(f.workDir, 'merged.pdf') },
    'pdf.split': { filePath: path.join(f.workDir, 'audit.pdf'), mode: 'each', range: '', outDir: path.join(f.workDir, 'split'), resultVariable: 'auditPdfFiles' },
    'word.extractText': { filePath: path.join(f.workDir, 'audit.docx'), format: 'text', resultVariable: 'auditWordText' },
    'word.create': { filePath: path.join(f.workDir, 'audit.docx'), title: '体检文档', content: '# 标题\n- 一条' },
    'word.toPdf': { filePath: path.join(f.workDir, 'audit.docx'), outPath: '', resultVariable: 'auditPdfPath' },
    // 进程管理：不真启动程序（体检不该弹窗口），只核对参数形状与输出
    'system.startProcess': { filePath: 'notepad.exe', args: '', workDir: '', waitForExit: false, windowStyle: 'normal' },
    'system.killProcess': { target: 'notepad' },
    'system.listProcess': { nameFilter: 'node', resultVariable: 'auditProcs' },
    // Python：真实执行在主进程（electron/python-manager.ts），体检只核对「面板字段 → 参数」与输出回填
    'python.run': { source: 'code', scriptPath: '', code: 'print("hi")', args: 'a "b c"', outputMode: 'json', resultVariable: 'auditPyRun', workDir: '', moduleDirs: '', interpreter: 'auto', interpreterPath: '', timeout: 5 },
    'python.callModule': { module: 'math', function: 'sqrt', args: '[4]', kwargs: '{}', resultVariable: 'auditPyCall', workDir: '', moduleDirs: '', interpreter: 'auto', interpreterPath: '', timeout: 5 },
    'python.pipInstall': { packages: 'requests,pandas', mirror: 'tsinghua', mirrorUrl: '', upgrade: true, userSite: false, resultVariable: 'auditPipResult', interpreter: 'auto', interpreterPath: '', timeout: 5 },
    'python.checkEnv': { interpreter: 'auto', interpreterPath: '', listPackages: true, resultVariable: 'auditPyEnv' },
    'python.openModulesDir': { resultVariable: 'auditPyDir' },
  };
  return map[type] || {};
}

function sampleValue(name: string, type: string, workDir: string): any {
  const n = name.toLowerCase();
  if (type === 'boolean') return false;
  if (type === 'number') return 1;
  if (type === 'element' || type === 'selector' || n.includes('selector')) return '#login-btn';
  if (type === 'code') return n.includes('header') || n.includes('param') ? '{}' : '{"k":1}';
  if (type === 'expression') return '1 + 1';
  if (type === 'variable') return '';
  if (n.includes('url')) return 'https://example.com';
  if (n.includes('dir')) return workDir;
  if (n.includes('path')) return path.join(workDir, 'fixture.png');
  // 体检用的页面 ID 必须是 mock 浏览器里真实存在的那个（p1），
  // 否则会被「网页对象已失效」的校验挡下 —— 那不是组件的问题，是夹具编的
  if (n === 'pageid') return 'p1';
  if (n === 'text' || n.includes('content') || n === 'value') return 'hello';
  if (n.includes('name')) return 'auditVar';
  if (n.includes('color')) return '#FF0000';
  if (n.includes('hotkey') || n.includes('keys')) return 'ctrl+s';
  if (n.includes('condition')) return '1 > 0';
  if (n.includes('window')) return '';
  if (n.includes('filter') || n.includes('hint')) return '';
  return 'audit';
}

function baseConfig(def: ActivityDefinition, workDir: string, fixtures: Fixtures): Record<string, any> {
  const cfg: Record<string, any> = {};
  for (const p of def.properties) {
    const v = p.defaultValue;
    cfg[p.name] = v === undefined || v === '' || v === 0 ? sampleValue(p.name, p.type, workDir) : v;
  }
  for (const [k, v] of Object.entries(fixturesFor(def.type, fixtures))) cfg[k] = v;
  return cfg;
}

function createMock() {
  const calls: string[] = [];
  const fileStore = new Map<string, Buffer>();
  const window: any = {
    electronAPI: {
      minimize: async () => {}, maximize: async () => {}, close: async () => {},
      openFile: async () => null, saveFile: async () => null,
      readFile: async (p: string, encoding?: string) => {
        calls.push('readFile');
        const local = fileStore.get(p);
        if (local) return encoding === 'base64' ? local.toString('base64') : local.toString('utf-8');
        if (encoding === 'base64') return (await fsp.readFile(p)).toString('base64');
        return await fsp.readFile(p, 'utf-8');
      },
      writeFile: async (p: string, content: string, opts?: { encoding?: string; mode?: string }) => {
        calls.push('writeFile');
        const buf = opts?.encoding === 'base64' ? Buffer.from(content, 'base64') : Buffer.from(content, 'utf-8');
        fileStore.set(p, opts?.mode === 'append' && fileStore.has(p) ? Buffer.concat([fileStore.get(p)!, buf]) : buf);
        return { success: true };
      },
      fsExists: async (target: string) => {
        calls.push('fsExists');
        try { const st = await fsp.stat(target); return { exists: true, isFile: st.isFile(), isDir: st.isDirectory(), size: st.size }; }
        catch { return { exists: false, isFile: false, isDir: false, size: 0 }; }
      },
      fsCopy: async (source: string, target: string, overwrite = true) => {
        calls.push('fsCopy');
        try { await fsp.cp(source, target, { recursive: true, force: !!overwrite }); return { success: true, path: target }; }
        catch (err: any) { return { success: false, error: err.message }; }
      },
      fsMove: async (source: string, target: string, overwrite = true) => {
        calls.push('fsMove');
        try {
          await fsp.mkdir(path.dirname(target), { recursive: true });
          if (overwrite) await fsp.rm(target, { recursive: true, force: true });
          await fsp.rename(source, target);
          return { success: true, path: target };
        } catch (err: any) { return { success: false, error: err.message }; }
      },
      fsDelete: async (target: string) => {
        calls.push('fsDelete');
        try { await fsp.stat(target); await fsp.rm(target, { recursive: true, force: true }); return { success: true }; }
        catch { return { success: false, missing: true }; }
      },
      fsMkdir: async (dir: string, recursive = true) => {
        calls.push('fsMkdir');
        try { await fsp.mkdir(dir, { recursive: !!recursive }); return { success: true, path: dir }; }
        catch (err: any) { return { success: false, error: err.message }; }
      },
      fsList: async (dir: string, opts?: { filter?: string; recursive?: boolean }) => {
        calls.push('fsList');
        // 与主进程同一份过滤规则（electron/fs-list-filter.ts），体检才能反映用户的真实输入
        const matched = buildNameMatcher(opts?.filter);
        const files: string[] = [];
        const dirs: string[] = [];
        const walk = async (cur: string, depth: number) => {
          let entries: any[] = [];
          try { entries = await fsp.readdir(cur, { withFileTypes: true }); } catch { return; }
          for (const e of entries) {
            const full = path.join(cur, e.name);
            if (e.isDirectory()) { dirs.push(full); if (opts?.recursive && depth < 8) await walk(full, depth + 1); }
            else if (matched(e.name)) files.push(full);
          }
        };
        await walk(dir, 0);
        return { success: true, files, dirs };
      },
      fsPath: async (operation: string, path1: string, path2?: string) => {
        calls.push('fsPath');
        const a = String(path1 ?? '');
        const b = String(path2 ?? '');
        switch (operation) {
          case 'join': return { result: path.join(a, b) };
          case 'dirname': return { result: path.dirname(a) };
          case 'basename': return { result: path.basename(a) };
          case 'extname': return { result: path.extname(a) };
          case 'absolute': return { result: path.resolve(a) };
          case 'relative': return { result: path.relative(a, b) };
          default: return { result: path.normalize(a) };
        }
      },
      desktopClick: async () => { calls.push('desktopClick'); return { success: true }; },
      desktopKeys: async () => { calls.push('desktopKeys'); return { success: true }; },
      desktopHotkey: async () => { calls.push('desktopHotkey'); return { success: true }; },
      desktopScroll: async () => { calls.push('desktopScroll'); return { success: true }; },
      desktopWindow: async () => { calls.push('desktopWindow'); return { success: true, target: '本应用窗口' }; },
      screenshot: async () => { calls.push('screenshot'); return { success: true, dataUrl: 'data:image/png;base64,iVBORw0KGgo=' }; },
      runWorkflow: async () => ({ success: true }),
      stopWorkflow: async () => ({ success: true }),
      browser: {
        open: async (url: string) => { calls.push('browser.open'); return { pageId: 'p1', title: 'Mock ' + url }; },
        navigate: async () => { calls.push('browser.navigate'); },
        click: async () => { calls.push('browser.click'); return { success: true, text: '登录' }; },
        type: async () => { calls.push('browser.type'); return { success: true }; },
        extract: async () => { calls.push('browser.extract'); return { success: true, data: 'value' }; },
        executeJs: async () => { calls.push('browser.executeJs'); return { success: true, result: 'MockTitle' }; },
        selectOption: async () => { calls.push('browser.selectOption'); return { success: true, selectedText: '北京' }; },
        screenshot: async () => { calls.push('browser.screenshot'); return { success: true, dataUrl: 'data:image/png;base64,iVBORw0KGgo=' }; },
        waitForElement: async () => { calls.push('browser.waitForElement'); return { found: true }; },
        elementState: async () => { calls.push('browser.elementState'); return { exists: true, visible: true }; },
        scroll: async () => { calls.push('browser.scroll'); return { success: true }; },
        getHtml: async () => { calls.push('browser.getHtml'); return '<html><body>hi</body></html>'; },
        getLinks: async () => { calls.push('browser.getLinks'); return [{ text: 'a', href: 'https://a' }]; },
        getFormFields: async () => { calls.push('browser.getFormFields'); return [{ selector: '#a', type: 'text' }]; },
        hover: async () => { calls.push('browser.hover'); return { success: true }; },
        drag: async () => { calls.push('browser.drag'); return { success: true }; },
        upload: async () => { calls.push('browser.upload'); return { success: true, count: 2 }; },
        handleDialog: async () => { calls.push('browser.handleDialog'); return { handled: true, message: 'mock dialog' }; },
        waitForLoad: async () => { calls.push('browser.waitForLoad'); return { success: true, state: 'load' }; },
        getPages: async () => [{ id: 'p1', url: 'https://a.example', title: 'A', active: true }],
        getActivePage: async () => ({ pageId: 'p1', url: 'https://a.example', title: 'A', kind: 'internal' }),
        setActive: async () => { calls.push('browser.setActive'); }, close: async () => {}, closeAll: async () => {},
        download: async () => { calls.push('browser.download'); return { success: true, fileName: 'mock-download.xlsx', path: 'C:/tmp/mock-download.xlsx' }; },
      },
      // 邮件 / 数据库 / 办公文档 / 进程管理：真实实现在主进程（electron/*-manager.ts），
      // 体检在 Node 里跑，只能桩掉 IPC 这一段：验的是「参数拼对没、输出回填没」。真实行为由真机 e2e 覆盖。
      mail: {
        send: async () => { calls.push('mail.send'); return { messageId: '<mock@free-rpa>', accepted: ['a@x.com'] }; },
        receive: async () => { calls.push('mail.receive'); return { messages: [{ uid: 1, subject: '体检邮件', from: 'a@x.com', to: 'me@example.com', date: '2024-01-01 10:00', seen: false, attachments: [{ name: 'a.pdf', size: 1024 }] }], count: 1 }; },
        attachments: async () => { calls.push('mail.attachments'); return { files: ['C:/tmp/attachments/a.pdf'], count: 1 }; },
      },
      office: {
        pdfExtractText: async () => { calls.push('pdf.extractText'); return { text: '体检 PDF 文本', pages: 2 }; },
        pdfMerge: async () => { calls.push('pdf.merge'); return { success: true, pages: 3, path: 'C:/tmp/merged.pdf' }; },
        pdfSplit: async () => { calls.push('pdf.split'); return { success: true, files: ['C:/tmp/audit_第1页.pdf'] }; },
        wordExtractText: async () => { calls.push('word.extractText'); return { content: '体检 Word 内容' }; },
        wordCreate: async () => { calls.push('word.create'); return { success: true, path: 'C:/tmp/audit.docx' }; },
        wordToPdf: async () => { calls.push('word.toPdf'); return { success: true, path: 'C:/tmp/audit.pdf' }; },
      },
      db: {
        connect: async () => { calls.push('db.connect'); return { handle: 'audit-db-1' }; },
        query: async () => { calls.push('db.query'); return { rows: [{ n: 1 }], rowCount: 1 }; },
        close: async () => { calls.push('db.close'); return { success: true }; },
      },
      process: {
        start: async () => { calls.push('process.start'); return { success: true, pid: 4242 };
        },
        kill: async () => { calls.push('process.kill'); return { success: true, killed: 1 }; },
        list: async () => { calls.push('process.list'); return { success: true, processes: [{ ProcessName: 'node', Id: 1, memMB: 10, MainWindowTitle: '' }] }; },
      },
      // Python：真实解释器/ pip 都在主进程跑，这里只是桩，验「参数拼对没、输出回填没」
      python: {
        detect: async () => { calls.push('python.detect'); return { ok: true, exePath: 'C:/Python312/python.exe', prefixArgs: [], version: '3.12.1', realPath: 'C:/Python312/python.exe', label: 'python' }; },
        modulesDir: async () => { calls.push('python.modulesDir'); return { dir: 'C:/tmp/free-rpa/python-modules' }; },
        openModulesDir: async () => { calls.push('python.openModulesDir'); return { dir: 'C:/tmp/free-rpa/python-modules', ok: true }; },
        run: async (opts: any) => {
          calls.push('python.run');
          // 调自定义模块时模拟真实运行器的结果信封（stdout 一行 JSON）
          const isModule = String(opts?.code || '').includes('module_name');
          const stdout = isModule ? JSON.stringify({ ok: true, result: 2, note: '' }) + '\n' : JSON.stringify({ ok: true, value: 'hi' }) + '\n';
          return { ok: true, stdout, stderr: '', exitCode: 0, timedOut: false, durationMs: 12, interpreter: { ok: true, version: '3.12.1' }, modulesDir: 'C:/tmp/free-rpa/python-modules' };
        },
        pipInstall: async () => { calls.push('python.pipInstall'); return { ok: true, success: true, installed: ['requests-2.32.3'], alreadySatisfied: 1, output: 'Successfully installed requests-2.32.3', exitCode: 0, timedOut: false }; },
        listPackages: async () => { calls.push('python.listPackages'); return { ok: true, packages: [{ name: 'requests', version: '2.32.3' }] }; },
      },
      onLog: () => () => {},
    },
    setTimeout, clearTimeout,
    document: {} as any,
    fetch,
    open: () => null,
  };
  return { window, calls };
}

async function runOne(def: ActivityDefinition, config: Record<string, any>) {
  const accessed = new Set<string>();
  const logs: { level: string; message: string }[] = [];
  const vars: Record<string, any> = {};
  const mock = createMock();

  const configProxy = new Proxy(config, {
    get(target, key) {
      if (typeof key === 'string') accessed.add(key);
      return (target as any)[key];
    },
    has() { return true; },
  });

  const g: any = globalThis;
  const prevWindow = g.window;
  const prevFetch = g.fetch;
  g.window = mock.window;
  // 网络请求一律返回假响应，避免体检去戳真实站点
  g.fetch = async (url: any) => ({
    ok: true,
    status: 200,
    headers: new Map([['content-type', 'application/json']]),
    text: async () => JSON.stringify({ ok: true, from: String(url) }),
    json: async () => ({ ok: true, from: String(url) }),
  });

  // 体检也走一遍「本次流程的网页对象」：与引擎同构，才能体检出真实行为
  let pageObject: PageObject | null = null;
  const ctx: ExecutionContext = {
    nodeId: 'audit-node',
    activityType: def.type,
    config: configProxy,
    variables: vars,
    setVariable: (name, value) => { vars[name] = value; },
    getVariable: (name) => vars[name],
    log: (level, message) => { logs.push({ level, message }); },
    abortSignal: new AbortController().signal,
    getPageObject: () => pageObject,
    setPageObject: (page) => { pageObject = page; },
  };

  const started = Date.now();
  let returns: string[] = [];
  let error: string | undefined;
  try {
    const out = await executeActivity(ctx);
    if (out && typeof out === 'object') returns = Object.keys(out);
  } catch (err: any) {
    error = err?.message || String(err);
  } finally {
    g.window = prevWindow;
    g.fetch = prevFetch;
  }
  return { ms: Date.now() - started, returns, logs, error, accessed, calls: mock.calls, vars };
}

export async function runComponentAudit(): Promise<AuditOutcome> {
  const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'free-rpa-audit-'));
  const txt = path.join(workDir, 'sample.txt');
  const csv = path.join(workDir, 'sample.csv');
  const xlsx = path.join(workDir, 'sample.xlsx');
  const png = path.join(workDir, 'fixture.png');
  const subFlow = path.join(workDir, 'sub.rpa.json');

  try {
    await fsp.writeFile(txt, 'hello 组件体检\n', 'utf-8');
    await fsp.writeFile(csv, 'name,score\n张三,90\n李四,85\n', 'utf-8');
    await fsp.writeFile(png, Buffer.from('iVBORw0KGgo=', 'base64'));
    await fsp.writeFile(xlsx, Buffer.from(await buildXlsx([{ name: '数据', rows: [['name', 'score'], ['Alice', 90]] }])));
    await fsp.writeFile(subFlow, JSON.stringify({
      nodes: [
        { id: 'start', type: 'startEnd', position: { x: 0, y: 0 }, data: { label: '开始', activityType: 'start', config: {} } },
        { id: 'set', type: 'base', position: { x: 0, y: 0 }, data: { label: '计算', activityType: 'data.setVariable', config: { name: 'r', value: 'x * 2', varType: 'number' } } },
        { id: 'end', type: 'startEnd', position: { x: 0, y: 0 }, data: { label: '结束', activityType: 'flow.end', config: {} } },
      ],
      edges: [{ id: 'e1', source: 'start', target: 'set' }, { id: 'e2', source: 'set', target: 'end' }],
      variables: [{ name: 'x', type: 'number', defaultValue: 5 }],
    }), 'utf-8');

    const fixtures: Fixtures = { workDir, xlsx, csv, txt, subFlow, png };
    const results: ComponentResult[] = [];
    const findings: Finding[] = [];

    for (const def of allActivities) {
      const base = baseConfig(def, workDir, fixtures);
      // 基础跑一遍 + 每个 select 选项各跑一遍（配置读取/返回/调用取并集）
      const variants: Record<string, any>[] = [base];
      for (const p of def.properties) {
        if (p.type !== 'select' || !p.options?.length) continue;
        for (const opt of p.options) {
          if (base[p.name] === opt.value) continue;
          variants.push({ ...base, [p.name]: opt.value });
        }
      }

      const accessed = new Set<string>();
      const calls = new Set<string>();
      const returns = new Set<string>();
      const logs: { level: string; message: string }[] = [];
      const varNames: string[] = [];
      let error: string | undefined;
      let ms = 0;

      for (const variant of variants) {
        const r = await runOne(def, variant);
        r.accessed.forEach((k) => accessed.add(k));
        r.calls.forEach((c) => calls.add(c));
        r.returns.forEach((k) => returns.add(k));
        logs.push(...r.logs);
        ms += r.ms;
        Object.keys(r.vars).forEach((k) => varNames.push(k));
        if (r.error && !error) error = r.error;
        if (!LOGGING_COMPONENTS.has(def.type)) {
          for (const l of r.logs) if (l.level === 'error' && !error) error = l.message.replace(/^[^\s]*\s*/, '');
        }
      }

      results.push({ def, returns: [...returns], called: [...calls], logs, error, ms });

      if (logs.some((l) => l.message.includes('暂无执行器'))) {
        findings.push({ type: def.type, kind: 'no-executor', detail: '没有注册执行器' });
      }
      if (error && !ENV_ERROR.test(error) && !INTENTIONAL_THROW[def.type]?.test(error)) {
        findings.push({ type: def.type, kind: 'throw', detail: error });
      }
      const declared = new Set(def.properties.map((p) => p.name));
      // 元素对象字段在面板上会额外写入引用键（elementId / sourceSelectorId…）与
      // 每字段的选择器类型，执行前由 element-ref.resolveSelectorRef 统一读取。
      for (const prop of ELEMENT_PROPS) {
        if (!declared.has(prop)) continue;
        declared.add(elementRefKey(prop));
        declared.add(`${prop}Type`);
      }
      const readUndeclared = [...accessed].filter((k) => !declared.has(k));
      if (readUndeclared.length) {
        findings.push({ type: def.type, kind: 'config-read-undeclared', detail: `执行器读取了面板上没有的配置项: ${readUndeclared.join(', ')}` });
      }
      const unusedDeclared = [...declared].filter((k) => !accessed.has(k));
      if (unusedDeclared.length) {
        findings.push({ type: def.type, kind: 'config-declared-unused', detail: `面板上有但执行器没读（死配置）: ${unusedDeclared.join(', ')}` });
      }
      const branches = new Set(BRANCH_OUTPUTS[def.type] || []);
      const missingOut = def.outputs.map((o) => o.name).filter((n) => !branches.has(n) && !returns.has(n) && !varNames.includes(n));
      if (missingOut.length) {
        findings.push({ type: def.type, kind: 'output-missing', detail: `声明了输出但没返回: ${missingOut.join(', ')}` });
      }
      const expected = EXPECTED_CALLS[def.type];
      if (expected) {
        const missing = expected.filter((c) => !calls.has(c));
        if (missing.length) findings.push({ type: def.type, kind: 'missing-call', detail: `没有调用到: ${missing.join(', ')}` });
      }
      if (def.category !== 'flow' && !error && !returns.size && def.outputs.length) {
        findings.push({ type: def.type, kind: 'no-return', detail: '没有任何返回值/变量' });
      }
    }

    return {
      total: allActivities.length,
      results,
      findings,
      hard: findings.filter((f) => f.kind !== 'no-return').length,
    };
  } finally {
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
