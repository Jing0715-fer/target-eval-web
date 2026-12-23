import zlib from 'node:zlib';

/**
 * 零依赖纯 Node.js PDF 文本提取器。
 * 作为系统未安装 poppler / pdftotext（如 Windows 常见环境）时的自动兜底：
 * - 解析标准未压缩流与 /FlateDecode (zlib) 压缩流（自动跳过图片流）
 * - 解析 ToUnicode CMap（beginbfchar / beginbfrange），支持常见中文与 Unicode CID 字体
 * - 提取 BT...ET 文本块中的 Tj / TJ / ' / " / Td / TD / T* 操作符
 * - 支持字面量字符串 (...) 转义与 UTF-16BE BOM、十六进制字符串 <...>
 *
 * 注：扫描版图片 PDF 或强加密 PDF 仍无法提取纯文本，调用方会给出清晰提示。
 */

interface CMapTable {
  map2: Map<string, string>;
  map1: Map<string, string>;
}

function decodeUtf16BeHex(hex: string): string {
  const clean = hex.replace(/\s+/g, '');
  if (clean.length < 4) return '';
  let out = '';
  for (let i = 0; i + 3 < clean.length; i += 4) {
    const code = parseInt(clean.slice(i, i + 4), 16);
    if (!Number.isNaN(code) && code !== 0) {
      out += String.fromCharCode(code);
    }
  }
  return out;
}

function decodeUtf16BeBytes(bytes: number[]): string {
  let out = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const code = (bytes[i] << 8) | bytes[i + 1];
    if (code !== 0) out += String.fromCharCode(code);
  }
  return out;
}

function parseToUnicodeCMap(text: string, table: CMapTable): void {
  const bfcharRegex = /beginbfchar([\s\S]*?)endbfchar/g;
  let m: RegExpExecArray | null;
  while ((m = bfcharRegex.exec(text)) !== null) {
    const body = m[1];
    const pairRegex = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
    let p: RegExpExecArray | null;
    while ((p = pairRegex.exec(body)) !== null) {
      const src = p[1].toUpperCase();
      const dstHex = p[2].toUpperCase();
      const unicode = decodeUtf16BeHex(dstHex);
      if (!unicode) continue;
      if (src.length === 4) table.map2.set(src, unicode);
      else if (src.length === 2) table.map1.set(src, unicode);
    }
  }

  const bfrangeRegex = /beginbfrange([\s\S]*?)endbfrange/g;
  while ((m = bfrangeRegex.exec(text)) !== null) {
    const body = m[1];
    const simpleRange = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
    let r: RegExpExecArray | null;
    while ((r = simpleRange.exec(body)) !== null) {
      const startHex = r[1].toUpperCase();
      const endHex = r[2].toUpperCase();
      const dstHex = r[3].toUpperCase();
      const start = parseInt(startHex, 16);
      const end = parseInt(endHex, 16);
      const dstStart = parseInt(dstHex, 16);
      if (Number.isNaN(start) || Number.isNaN(end) || Number.isNaN(dstStart)) continue;
      const span = Math.min(end - start, 2048);
      const keyLen = startHex.length;
      for (let i = 0; i <= span; i++) {
        const key = (start + i).toString(16).toUpperCase().padStart(keyLen, '0');
        const ch = String.fromCodePoint(dstStart + i);
        if (keyLen === 4) table.map2.set(key, ch);
        else if (keyLen === 2) table.map1.set(key, ch);
      }
    }

    const arrayRange = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*\[([\s\S]*?)\]/g;
    while ((r = arrayRange.exec(body)) !== null) {
      const startHex = r[1].toUpperCase();
      const endHex = r[2].toUpperCase();
      const arrBody = r[3];
      const start = parseInt(startHex, 16);
      const end = parseInt(endHex, 16);
      if (Number.isNaN(start) || Number.isNaN(end)) continue;
      const keyLen = startHex.length;
      const hexMatches = arrBody.match(/<([0-9A-Fa-f]+)>/g) || [];
      const limit = Math.min(end - start + 1, hexMatches.length, 2048);
      for (let i = 0; i < limit; i++) {
        const key = (start + i).toString(16).toUpperCase().padStart(keyLen, '0');
        const dst = hexMatches[i].slice(1, -1);
        const unicode = decodeUtf16BeHex(dst);
        if (!unicode) continue;
        if (keyLen === 4) table.map2.set(key, unicode);
        else if (keyLen === 2) table.map1.set(key, unicode);
      }
    }
  }
}

function decodePdfLiteralString(raw: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '\\' && i + 1 < raw.length) {
      const next = raw[i + 1];
      if (next === 'n') {
        bytes.push(10);
        i++;
      } else if (next === 'r') {
        bytes.push(13);
        i++;
      } else if (next === 't') {
        bytes.push(9);
        i++;
      } else if (next === 'b') {
        bytes.push(8);
        i++;
      } else if (next === 'f') {
        bytes.push(12);
        i++;
      } else if (next === '\\' || next === '(' || next === ')') {
        bytes.push(next.charCodeAt(0));
        i++;
      } else if (next === '\r') {
        i++;
        if (raw[i + 1] === '\n') i++;
      } else if (next === '\n') {
        i++;
      } else if (next >= '0' && next <= '7') {
        let oct = next;
        i++;
        for (let k = 0; k < 2 && i + 1 < raw.length; k++) {
          const d = raw[i + 1];
          if (d >= '0' && d <= '7') {
            oct += d;
            i++;
          } else {
            break;
          }
        }
        bytes.push(parseInt(oct, 8) & 0xff);
      } else {
        bytes.push(next.charCodeAt(0) & 0xff);
        i++;
      }
    } else {
      bytes.push(ch.charCodeAt(0) & 0xff);
    }
  }

  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return decodeUtf16BeBytes(bytes.slice(2));
  }
  return bytes.map((b) => String.fromCharCode(b)).join('');
}

function decodePdfHexString(hexRaw: string, cmap: CMapTable): string {
  let clean = hexRaw.replace(/\s+/g, '').toUpperCase();
  if (!clean) return '';
  if (clean.length % 2 === 1) clean += '0';

  if (clean.startsWith('FEFF')) {
    return decodeUtf16BeHex(clean.slice(4));
  }

  if (cmap.map2.size > 0 && clean.length % 4 === 0) {
    let mapped = '';
    let hits = 0;
    const total = clean.length / 4;
    for (let i = 0; i < clean.length; i += 4) {
      const code = clean.slice(i, i + 4);
      const hit = cmap.map2.get(code);
      if (hit !== undefined) {
        mapped += hit;
        hits++;
      } else {
        const num = parseInt(code, 16);
        if (num >= 32 && num <= 126) mapped += String.fromCharCode(num);
      }
    }
    if (hits > 0 && hits >= total * 0.3) return mapped;
  }

  if (cmap.map1.size > 0) {
    let mapped = '';
    let hits = 0;
    const total = clean.length / 2;
    for (let i = 0; i < clean.length; i += 2) {
      const code = clean.slice(i, i + 2);
      const hit = cmap.map1.get(code);
      if (hit !== undefined) {
        mapped += hit;
        hits++;
      } else {
        const num = parseInt(code, 16);
        if (num >= 32 && num <= 126) mapped += String.fromCharCode(num);
      }
    }
    if (hits > 0 && hits >= total * 0.3) return mapped;
  }

  let out = '';
  for (let i = 0; i < clean.length; i += 2) {
    const b = parseInt(clean.slice(i, i + 2), 16);
    if (b === 9 || b === 10 || b === 13 || (b >= 32 && b <= 255)) {
      out += String.fromCharCode(b);
    }
  }
  return out;
}

interface TextToken {
  kind: 'lit' | 'hex' | 'num' | 'arr_start' | 'arr_end' | 'op';
  value: string;
}

function tokenizeContentBlock(block: string): TextToken[] {
  const tokens: TextToken[] = [];
  const len = block.length;
  let i = 0;

  while (i < len) {
    const ch = block[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\f' || ch === '\0') {
      i++;
      continue;
    }
    if (ch === '%') {
      while (i < len && block[i] !== '\n' && block[i] !== '\r') i++;
      continue;
    }
    if (ch === '(') {
      i++;
      let depth = 1;
      const start = i;
      while (i < len && depth > 0) {
        if (block[i] === '\\') {
          i += 2;
          continue;
        }
        if (block[i] === '(') depth++;
        else if (block[i] === ')') depth--;
        if (depth > 0) i++;
      }
      tokens.push({ kind: 'lit', value: block.slice(start, i) });
      if (i < len && block[i] === ')') i++;
      continue;
    }
    if (ch === '<') {
      if (block[i + 1] === '<') {
        i += 2;
        continue;
      }
      i++;
      const start = i;
      while (i < len && block[i] !== '>') i++;
      tokens.push({ kind: 'hex', value: block.slice(start, i) });
      if (i < len && block[i] === '>') i++;
      continue;
    }
    if (ch === '>' && block[i + 1] === '>') {
      i += 2;
      continue;
    }
    if (ch === '[') {
      tokens.push({ kind: 'arr_start', value: '[' });
      i++;
      continue;
    }
    if (ch === ']') {
      tokens.push({ kind: 'arr_end', value: ']' });
      i++;
      continue;
    }
    if (ch === '/') {
      i++;
      while (i < len && !/[\s()<>[\]{}/%]/.test(block[i])) i++;
      continue;
    }
    const start = i;
    while (i < len && !/[\s()<>[\]{}/%]/.test(block[i])) i++;
    const word = block.slice(start, i);
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(word)) {
      tokens.push({ kind: 'num', value: word });
    } else {
      tokens.push({ kind: 'op', value: word });
    }
  }
  return tokens;
}

function extractTextFromContentStream(streamText: string, cmap: CMapTable): string {
  const parts: string[] = [];
  const btRegex = /\bBT\b([\s\S]*?)\bET\b/g;
  let m: RegExpExecArray | null;

  while ((m = btRegex.exec(streamText)) !== null) {
    const tokens = tokenizeContentBlock(m[1]);
    const blockOut: string[] = [];
    const stack: TextToken[] = [];
    let inArray = false;
    let arrayItems: TextToken[] = [];

    for (const tok of tokens) {
      if (tok.kind === 'arr_start') {
        inArray = true;
        arrayItems = [];
        continue;
      }
      if (tok.kind === 'arr_end') {
        inArray = false;
        stack.push({ kind: 'arr_end', value: '__ARRAY__' });
        continue;
      }
      if (inArray) {
        arrayItems.push(tok);
        continue;
      }

      if (tok.kind !== 'op') {
        stack.push(tok);
        continue;
      }

      const op = tok.value;
      if (op === 'Tj' || op === "'" || op === '"') {
        if (op === "'" || op === '"') blockOut.push('\n');
        const lastStr = [...stack].reverse().find((t) => t.kind === 'lit' || t.kind === 'hex');
        if (lastStr) {
          const decoded =
            lastStr.kind === 'lit'
              ? decodePdfLiteralString(lastStr.value)
              : decodePdfHexString(lastStr.value, cmap);
          if (decoded) blockOut.push(decoded);
        }
        stack.length = 0;
      } else if (op === 'TJ') {
        for (const item of arrayItems) {
          if (item.kind === 'lit') {
            blockOut.push(decodePdfLiteralString(item.value));
          } else if (item.kind === 'hex') {
            blockOut.push(decodePdfHexString(item.value, cmap));
          } else if (item.kind === 'num') {
            const kerning = parseFloat(item.value);
            if (!Number.isNaN(kerning) && kerning < -120) {
              blockOut.push(' ');
            }
          }
        }
        arrayItems = [];
        stack.length = 0;
      } else if (op === 'T*') {
        blockOut.push('\n');
        stack.length = 0;
      } else if (op === 'Td' || op === 'TD') {
        const nums = stack.filter((t) => t.kind === 'num').map((t) => parseFloat(t.value));
        const ty = nums.length >= 2 ? nums[nums.length - 1] : 0;
        if (Math.abs(ty) > 0.1) blockOut.push('\n');
        stack.length = 0;
      } else {
        stack.length = 0;
      }
    }

    const joined = blockOut.join('').trim();
    if (joined) parts.push(joined);
  }

  return parts.join('\n');
}

function inflateSafe(buf: Buffer): Buffer | null {
  try {
    return zlib.inflateSync(buf);
  } catch {
    try {
      return zlib.inflateRawSync(buf);
    } catch {
      return null;
    }
  }
}

export function extractPdfTextPureJs(buffer: Buffer): string {
  if (!buffer || buffer.length < 8) return '';
  const header = buffer.subarray(0, 16).toString('latin1');
  if (!header.includes('%PDF-')) return '';

  const rawLatin1 = buffer.toString('latin1');
  const cmap: CMapTable = { map1: new Map(), map2: new Map() };
  const decodedStreams: string[] = [];

  const streamKeyword = 'stream';
  const endstreamKeyword = 'endstream';
  let searchPos = 0;

  while (searchPos < rawLatin1.length) {
    const streamIdx = rawLatin1.indexOf(streamKeyword, searchPos);
    if (streamIdx === -1) break;

    const prevCh = streamIdx > 0 ? rawLatin1[streamIdx - 1] : '\n';
    const afterPos = streamIdx + streamKeyword.length;
    const nextCh = rawLatin1[afterPos];
    if (!/[\s>\]/]/.test(prevCh) || (nextCh !== '\n' && nextCh !== '\r')) {
      searchPos = afterPos;
      continue;
    }

    let dataStart = afterPos;
    if (rawLatin1[dataStart] === '\r' && rawLatin1[dataStart + 1] === '\n') dataStart += 2;
    else if (rawLatin1[dataStart] === '\n' || rawLatin1[dataStart] === '\r') dataStart += 1;

    const endIdx = rawLatin1.indexOf(endstreamKeyword, dataStart);
    if (endIdx === -1) break;
    searchPos = endIdx + endstreamKeyword.length;

    const dictSlice = rawLatin1.slice(Math.max(0, streamIdx - 600), streamIdx);
    if (/\/Subtype\s*\/Image\b/.test(dictSlice)) {
      continue;
    }

    let dataEnd = endIdx;
    while (dataEnd > dataStart && (rawLatin1[dataEnd - 1] === '\n' || rawLatin1[dataEnd - 1] === '\r')) {
      dataEnd--;
    }

    const rawSlice = buffer.subarray(dataStart, dataEnd);
    const isFlate = /\/FlateDecode\b/.test(dictSlice);
    const hasUnsupportedFilter = /\/(?:DCTDecode|JPXDecode|JBIG2Decode|CCITTFaxDecode)\b/.test(dictSlice);
    if (hasUnsupportedFilter) continue;

    let streamBytes: Buffer | null = rawSlice;
    if (isFlate) {
      streamBytes = inflateSafe(rawSlice);
      if (!streamBytes) continue;
    }

    const streamStr = streamBytes.toString('latin1');
    if (streamStr.includes('begincmap') || streamStr.includes('beginbfchar') || streamStr.includes('beginbfrange')) {
      parseToUnicodeCMap(streamStr, cmap);
    } else if (streamStr.includes('BT') && streamStr.includes('ET')) {
      decodedStreams.push(streamStr);
    }
  }

  const extractedBlocks: string[] = [];
  for (const s of decodedStreams) {
    const txt = extractTextFromContentStream(s, cmap);
    if (txt) extractedBlocks.push(txt);
  }

  if (extractedBlocks.length === 0 && rawLatin1.includes('BT') && rawLatin1.includes('ET')) {
    const direct = extractTextFromContentStream(rawLatin1, cmap);
    if (direct) extractedBlocks.push(direct);
  }

  return extractedBlocks
    .join('\n\n')
    .replace(/\r\n/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
