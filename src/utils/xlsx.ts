/**
 * 纯 JS 的 xlsx（Excel）读写，不引入第三方依赖。
 *
 * xlsx 本质是「zip + XML」：压缩/解压用 Web 标准的 CompressionStream / DecompressionStream
 * （Chromium 103+ 与 Node 18+ 均已内置），因此渲染进程和 Node 自检都能直接跑。
 */

/* ------------------------------- 基础工具 ------------------------------- */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');

function xmlEscape(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function xmlUnescape(s: string): string {
  return String(s)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');
}

/** deflate-raw 压缩（zip 条目用） */
async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined') return data;
  const stream = new CompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  // 必须在读取前写入并关闭；异常交给 read 端抛出，这里吞掉避免 unhandled rejection
  writer.write(data as unknown as BufferSource).then(() => writer.close()).catch(() => {});
  return await collect(stream.readable.getReader());
}

/** deflate-raw 解压 */
async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('当前环境不支持 DecompressionStream，无法解压 xlsx');
  }
  const stream = new DecompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  writer.write(data as unknown as BufferSource).then(() => writer.close()).catch(() => {});
  return await collect(stream.readable.getReader());
}

async function collect(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) { chunks.push(value); total += value.length; }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) { out.set(c, offset); offset += c.length; }
  return out;
}

/* --------------------------------- zip --------------------------------- */

function findEOCD(buf: Uint8Array, dv: DataView): number {
  const min = Math.max(0, buf.length - 22 - 65535);
  for (let i = buf.length - 22; i >= min; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) return i;
  }
  return -1;
}

/** 解压整个 zip 为「文件名 → 内容」 */
export async function unzip(buffer: Uint8Array): Promise<Map<string, Uint8Array>> {
  const dv = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const eocd = findEOCD(buffer, dv);
  if (eocd < 0) throw new Error('不是有效的 xlsx 文件（缺少 zip 结束记录）');
  const count = dv.getUint16(eocd + 10, true);
  let pos = dv.getUint32(eocd + 16, true);
  const files = new Map<string, Uint8Array>();

  for (let i = 0; i < count; i++) {
    if (dv.getUint32(pos, true) !== 0x02014b50) break;
    const method = dv.getUint16(pos + 10, true);
    const compSize = dv.getUint32(pos + 20, true);
    const nameLen = dv.getUint16(pos + 28, true);
    const extraLen = dv.getUint16(pos + 30, true);
    const commentLen = dv.getUint16(pos + 32, true);
    const localOffset = dv.getUint32(pos + 42, true);
    const name = decoder.decode(buffer.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    const lNameLen = dv.getUint16(localOffset + 26, true);
    const lExtraLen = dv.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const raw = buffer.subarray(dataStart, dataStart + compSize);
    const data = method === 0 ? raw.slice() : await inflateRaw(raw);
    if (!name.endsWith('/')) files.set(name, data);
  }
  return files;
}

export interface ZipEntry { name: string; data: Uint8Array }

/** 打一个 zip（供写入 xlsx 与测试构造夹具使用） */
export async function zipFiles(entries: ZipEntry[]): Promise<Uint8Array> {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  const now = new Date();
  const dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xffff;
  const dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xffff;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const compressed = await deflateRaw(entry.data);
    const useDeflate = compressed.length < entry.data.length && compressed.length !== entry.data.length;
    const payload = useDeflate ? compressed : entry.data;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(entry.data);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 文件名
    lv.setUint16(8, method, true);
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, payload.length, true);
    lv.setUint32(22, entry.data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    locals.push(local, payload);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, payload.length, true);
    cv.setUint32(24, entry.data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centrals.push(central);

    offset += local.length + payload.length;
  }

  const cdSize = centrals.reduce((n, c) => n + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const all = [...locals, ...centrals, eocd];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let p = 0;
  for (const c of all) { out.set(c, p); p += c.length; }
  return out;
}

/* --------------------------------- 读取 --------------------------------- */

export interface XlsxSheet {
  name: string;
  /** 二维文本数组；空单元格为 '' */
  rows: string[][];
}

/** 单元格引用（A1 / BC12）→ 列号（0 起） */
export function colFromRef(ref: string): number {
  const letters = /^([A-Z]+)/i.exec(String(ref || ''))?.[1] || '';
  let col = 0;
  for (const ch of letters.toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  return Math.max(0, col - 1);
}

/** 列号（0 起）→ 单元格字母 */
export function refFromCol(col: number): string {
  let n = Math.max(0, Math.floor(col)) + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** 解析 "A1:C10" 之类的范围，返回行列边界（0 起，含端点）；非法输入返回 null */
export function parseRange(range?: string): { r1: number; r2: number; c1: number; c2: number } | null {
  const m = /^\s*([A-Z]+)(\d+)?\s*:\s*([A-Z]+)(\d+)?\s*$/i.exec(String(range || ''));
  if (!m) return null;
  const c1 = colFromRef(m[1]);
  const c2 = colFromRef(m[3]);
  const r1 = m[2] ? Number(m[2]) - 1 : 0;
  const r2 = m[4] ? Number(m[4]) - 1 : Number.MAX_SAFE_INTEGER;
  return { r1, r2, c1, c2 };
}

function parseSharedStrings(xml: string): string[] {
  const out: string[] = [];
  const items = xml.match(/<si\b[\s\S]*?<\/si>|<si\b[^>]*\/>/g) || [];
  for (const si of items) {
    // 去掉注音（rPh）后再取所有 <t>
    const clean = si.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
    const texts = clean.match(/<t\b[^>]*>([\s\S]*?)<\/t>|<t\b[^>]*\/>/g) || [];
    out.push(texts.map((t) => xmlUnescape(t.replace(/<[^>]+>/g, ''))).join(''));
  }
  return out;
}

function parseSheetXml(xml: string, shared: string[]): string[][] {
  const rows: string[][] = [];
  const rowMatches = xml.match(/<row\b[^>]*\/>|<row\b[\s\S]*?<\/row>/g) || [];
  rowMatches.forEach((rowXml, rowIdx) => {
    const rowAttr = /<row\b[^>]*\sr="(\d+)"/.exec(rowXml);
    const rIdx = rowAttr ? Number(rowAttr[1]) - 1 : rowIdx;
    const row: string[] = [];
    const cells = rowXml.match(/<c\b[^>]*\/>|<c\b[\s\S]*?<\/c>/g) || [];
    for (const cell of cells) {
      const ref = /\sr="([A-Z]+\d+)"/i.exec(cell)?.[1] || '';
      const cIdx = ref ? colFromRef(ref) : row.length;
      const type = /\st="([^"]+)"/.exec(cell)?.[1] || '';
      let value = '';
      if (type === 'inlineStr') {
        value = (cell.match(/<t\b[^>]*>([\s\S]*?)<\/t>/g) || [])
          .map((t) => xmlUnescape(t.replace(/<[^>]+>/g, ''))).join('');
      } else {
        const v = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(cell)?.[1];
        if (v !== undefined) {
          const raw = xmlUnescape(v);
          value = type === 's' ? (shared[Number(raw)] ?? '') : raw;
        }
      }
      while (row.length < cIdx) row.push('');
      row[cIdx] = value;
    }
    while (rows.length < rIdx) rows.push([]);
    rows[rIdx] = row;
  });

  // 补齐成矩形
  const width = rows.reduce((n, r) => Math.max(n, r.length), 0);
  for (const row of rows) while (row.length < width) row.push('');
  return rows;
}

/** 读取 xlsx 的全部工作表 */
export async function readXlsx(bytes: Uint8Array): Promise<XlsxSheet[]> {
  const files = await unzip(bytes);
  const get = (name: string) => {
    const data = files.get(name);
    return data ? decoder.decode(data) : '';
  };

  const shared = parseSharedStrings(get('xl/sharedStrings.xml'));

  // workbook.xml 里的工作表名 + r:id，经 rels 映射到实际文件
  const workbook = get('xl/workbook.xml');
  const rels = get('xl/_rels/workbook.xml.rels');
  const relTarget = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /\sId="([^"]+)"/.exec(m[0])?.[1];
    const target = /\sTarget="([^"]+)"/.exec(m[0])?.[1];
    if (id && target) relTarget.set(id, target.replace(/^\//, '').replace(/^xl\//, ''));
  }

  const sheets: XlsxSheet[] = [];
  for (const m of workbook.matchAll(/<sheet\b[^>]*>/g)) {
    const name = /\sname="([^"]*)"/.exec(m[0])?.[1];
    const rid = /\sr:id="([^"]+)"/.exec(m[0])?.[1];
    const part = (rid && relTarget.get(rid)) || `worksheets/sheet${sheets.length + 1}.xml`;
    const xml = get(`xl/${part}`) || get(part);
    if (!xml) continue;
    sheets.push({ name: xmlUnescape(name || `Sheet${sheets.length + 1}`), rows: parseSheetXml(xml, shared) });
  }

  if (!sheets.length) {
    // 极端情况：没有 workbook.xml 索引，退化为按文件名找
    for (const [name, data] of files) {
      if (/^xl\/worksheets\/.*\.xml$/.test(name)) {
        sheets.push({ name: name.split('/').pop()!.replace(/\.xml$/, ''), rows: parseSheetXml(decoder.decode(data), shared) });
      }
    }
  }
  if (!sheets.length) throw new Error('xlsx 中没有找到工作表');
  return sheets;
}

/* --------------------------------- 写入 --------------------------------- */

function cellXml(col: number, row: number, value: any): string {
  if (value === null || value === undefined || value === '') return '';
  const ref = `${refFromCol(col)}${row}`;
  const isNumber = typeof value === 'number' || (typeof value === 'string' && value.trim() !== '' && /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(value.trim()));
  if (isNumber) return `<c r="${ref}"><v>${xmlEscape(String(value).trim())}</v></c>`;
  if (typeof value === 'boolean') return `<c r="${ref}" t="b"><v>${value ? 1 : 0}</v></c>`;
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(String(value))}</t></is></c>`;
}

function sheetXml(rows: any[][], start: { row: number; col: number }): string {
  const body = rows.map((row, r) => {
    const cells = (row || []).map((v, c) => cellXml(start.col + c, start.row + r, v)).join('');
    if (!cells) return '';
    return `<row r="${start.row + r}">${cells}</row>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`;
}

/** 由一个或多个工作表的二维数组生成 xlsx 字节 */
export async function buildXlsx(
  sheets: { name: string; rows: any[][] }[],
  startCell = 'A1',
): Promise<Uint8Array> {
  if (!sheets.length) throw new Error('至少需要一个工作表');
  const start = (() => {
    const m = /^([A-Z]+)(\d+)$/i.exec(String(startCell || 'A1').trim());
    return m ? { col: colFromRef(m[1]), row: Number(m[2]) } : { col: 0, row: 1 };
  })();

  const sheetParts = sheets.map((s, i) => `xl/worksheets/sheet${i + 1}.xml`);
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
${sheetParts.map((p) => `<Override PartName="/${p}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n')}
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets>${sheets.map((s, i) => `<sheet name="${xmlEscape(s.name || `Sheet${i + 1}`)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>
</workbook>`;

  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('\n')}
</Relationships>`;

  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="1"><xf xfId="0"/></cellXfs></styleSheet>`;

  const entries: ZipEntry[] = [
    { name: '[Content_Types].xml', data: encoder.encode(contentTypes) },
    { name: '_rels/.rels', data: encoder.encode(rootRels) },
    { name: 'xl/workbook.xml', data: encoder.encode(workbook) },
    { name: 'xl/_rels/workbook.xml.rels', data: encoder.encode(workbookRels) },
    { name: 'xl/styles.xml', data: encoder.encode(styles) },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: encoder.encode(sheetXml(s.rows, start)) })),
  ];
  return await zipFiles(entries);
}

/** 把任意数据规整成二维数组（对象数组 → 表头 + 数据行） */
export function toRows(data: any, includeHeader = true): { rows: any[][]; headers: string[] } {
  const list = Array.isArray(data) ? data : data === null || data === undefined ? [] : [data];
  if (!list.length) return { rows: [], headers: [] };
  if (Array.isArray(list[0])) return { rows: list as any[][], headers: [] };
  if (typeof list[0] === 'object' && list[0] !== null) {
    const headers = [...new Set(list.flatMap((item: any) => Object.keys(item || {})))];
    const rows = list.map((item: any) => headers.map((h) => (item as any)?.[h] ?? ''));
    return { rows: includeHeader ? [headers, ...rows] : rows, headers };
  }
  return { rows: list.map((v) => [v]), headers: [] };
}
