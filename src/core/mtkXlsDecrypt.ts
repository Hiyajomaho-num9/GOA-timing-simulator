import * as XLSX from 'xlsx';

const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const GRAFFITO_XOR_KEY = [100, 89, 10, 10, 89, 100]; // ASCII "dY\n\nYd"
const DEFAULT_BIFF8_PASSWORD = 'VelvetSweatshop';

// BIFF8 record IDs whose bodies are NOT encrypted in RC4 mode.
const UNENCRYPTED_RECORDS = new Set<number>([
  0x002f, // FILEPASS
  0x0809, // BOF
  0x00e1, // INTERFACEHDR
  0x00e2, // INTERFACEEND
  0x00c1, // MMS
  0x0194, // (interface metadata)
  0x013d, // TABID
]);

export type DecryptXlsResult = {
  buffer: ArrayBuffer;
  isOle2: boolean;
  wasEncrypted: boolean;
  scheme?: string;
};

export function isOle2Buffer(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < OLE2_MAGIC.length) return false;
  const view = new Uint8Array(buffer, 0, OLE2_MAGIC.length);
  for (let i = 0; i < OLE2_MAGIC.length; i += 1) {
    if (view[i] !== OLE2_MAGIC[i]) return false;
  }
  return true;
}

export type Biff8FilepassInfo = {
  offset: number;
  length: number;
  encType: number;
  vMajor: number;
  vMinor: number;
  salt?: Uint8Array;
};

/**
 * Scan Workbook Globals for a BIFF8 FILEPASS (0x002F) record.
 */
export function findBiff8Filepass(stream: Uint8Array): Biff8FilepassInfo | undefined {
  const dv = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  let pos = 0;
  while (pos + 4 <= stream.length) {
    const recId = dv.getUint16(pos, true);
    const recLen = dv.getUint16(pos + 2, true);
    if (recId === 0x002f) {
      if (pos + 4 + recLen > stream.length || recLen < 22) {
        throw new Error('加密的 .xls FILEPASS 头不完整，无法解密。');
      }
      const encType = dv.getUint16(pos + 4, true);
      const vMajor = dv.getUint16(pos + 6, true);
      const vMinor = dv.getUint16(pos + 8, true);
      const salt =
        encType === 0x0001 && vMajor === 0x0001 && vMinor === 0x0001
          ? Uint8Array.from(stream.subarray(pos + 10, pos + 26))
          : undefined;
      return { offset: pos, length: recLen, encType, vMajor, vMinor, salt };
    }
    if (recId === 0x000a) break;
    pos += 4 + recLen;
  }
  return undefined;
}

/**
 * Symmetric BIFF8 Standard RC4 (VelvetSweatshop) stream transform.
 * Applying once decrypts encrypted record bodies; applying again to a
 * finalized BIFF8 stream with the same salt re-encrypts it identically.
 */
export function transformBiff8Rc4Stream(
  stream: Uint8Array,
  salt: Uint8Array,
  options: { password?: string; neutralizeFilepass?: boolean } = {},
): Uint8Array {
  const password = options.password ?? DEFAULT_BIFF8_PASSWORD;
  const dv = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  const pwdUtf16 = encodeUtf16Le(password);
  const h0 = md5(pwdUtf16);
  const repeated = new Uint8Array(16 * 21);
  for (let i = 0; i < 16; i += 1) {
    repeated.set(h0.subarray(0, 5), i * 21);
    repeated.set(salt, i * 21 + 5);
  }
  const interKey = md5(repeated).subarray(0, 5);

  const xorFull = new Uint8Array(stream.length);
  const blockSeed = new Uint8Array(9);
  blockSeed.set(interKey, 0);
  const blockSeedView = new DataView(blockSeed.buffer);

  const blockCount = Math.ceil(stream.length / 1024);
  for (let blockIdx = 0; blockIdx < blockCount; blockIdx += 1) {
    blockSeedView.setUint32(5, blockIdx, true);
    const blockKey = md5(blockSeed);
    const start = blockIdx * 1024;
    const end = Math.min(stream.length, start + 1024);
    xorFull.set(rc4(blockKey, stream.subarray(start, end)), start);
  }

  const outStream = new Uint8Array(stream);
  const outDv = new DataView(outStream.buffer, outStream.byteOffset, outStream.byteLength);

  let pos = 0;
  while (pos + 4 <= stream.length) {
    const recId = dv.getUint16(pos, true);
    const recLen = dv.getUint16(pos + 2, true);
    const bodyEnd = Math.min(stream.length, pos + 4 + recLen);
    if (recId === 0x002f) {
      if (options.neutralizeFilepass) {
        // Neutralize FILEPASS record ID without shifting BOUNDSHEET byte offsets.
        outDv.setUint16(pos, 0x0000, true);
      }
    } else if (UNENCRYPTED_RECORDS.has(recId)) {
      // Keep plaintext record body intact.
    } else if (recId === 0x0085) {
      // BOUNDSHEET: first 4 bytes (lbPlyPos) are stored unencrypted.
      if (pos + 8 < bodyEnd) {
        outStream.set(xorFull.subarray(pos + 8, bodyEnd), pos + 8);
      }
    } else if (pos + 4 < bodyEnd) {
      outStream.set(xorFull.subarray(pos + 4, bodyEnd), pos + 4);
    }
    pos += 4 + recLen;
  }

  return outStream;
}

/**
 * Transparently decrypt MTK Panel Tool BIFF8 .xls files encrypted with
 * Excel Standard RC4 ("VelvetSweatshop"). Non-OLE2 or unencrypted files
 * are returned untouched.
 */
export function decryptMtkXlsBuffer(
  buffer: ArrayBuffer,
  password = DEFAULT_BIFF8_PASSWORD,
): DecryptXlsResult {
  if (!isOle2Buffer(buffer)) {
    return { buffer, isOle2: false, wasEncrypted: false };
  }

  const cfb = XLSX.CFB.read(new Uint8Array(buffer), { type: 'array' });
  const entry = XLSX.CFB.find(cfb, '/Workbook') ?? XLSX.CFB.find(cfb, '/Book');
  if (!entry || !entry.content) {
    return { buffer, isOle2: true, wasEncrypted: false };
  }

  const stream = Uint8Array.from(entry.content);
  const fp = findBiff8Filepass(stream);
  if (!fp) {
    return { buffer, isOle2: true, wasEncrypted: false };
  }

  if (!fp.salt) {
    // Non-standard RC4 (e.g. XOR or CryptoAPI): return original so SheetJS can try or report.
    return { buffer, isOle2: true, wasEncrypted: true, scheme: `type=${fp.encType},v=${fp.vMajor}.${fp.vMinor}` };
  }

  const outStream = transformBiff8Rc4Stream(stream, fp.salt, {
    password,
    neutralizeFilepass: true,
  });

  entry.content = outStream;
  entry.size = outStream.length;
  const rebuilt = XLSX.CFB.write(cfb, { type: 'array' }) as Uint8Array;
  const outBuf = rebuilt.buffer.slice(rebuilt.byteOffset, rebuilt.byteOffset + rebuilt.byteLength) as ArrayBuffer;

  return { buffer: outBuf, isOle2: true, wasEncrypted: true, scheme: 'RC4-Standard-VelvetSweatshop' };
}

/**
 * Decode MTK Panel Tool Graffito ("**" + decimal bytes XOR "dY\n\nYd" + Big5).
 */
export function decodeGraffitoString(text: string): string {
  if (!text.includes('**')) return text;
  if (text.includes('\n')) {
    return text
      .split(/\r?\n/)
      .map((line) => decodeGraffitoLine(line))
      .join('\n')
      .trim();
  }
  return decodeGraffitoLine(text);
}

function decodeGraffitoLine(line: string): string {
  const trimmed = line.trim();
  if (!trimmed.startsWith('**')) return line;
  const parts = trimmed.split('**').slice(1).filter((p) => p.trim() !== '');
  if (parts.length === 0 || !parts.every((p) => /^\d+$/.test(p.trim()))) return line;
  const bytes = new Uint8Array(parts.length);
  for (let i = 0; i < parts.length; i += 1) {
    bytes[i] = (Number.parseInt(parts[i].trim(), 10) ^ GRAFFITO_XOR_KEY[i % GRAFFITO_XOR_KEY.length]) & 0xff;
  }
  return decodeBig5(bytes).trim();
}

let cachedBig5Decoder: TextDecoder | undefined;
let big5Checked = false;

function decodeBig5(bytes: Uint8Array): string {
  if (!big5Checked) {
    big5Checked = true;
    try {
      cachedBig5Decoder = new TextDecoder('big5');
    } catch {
      cachedBig5Decoder = undefined;
    }
  }
  if (cachedBig5Decoder) return cachedBig5Decoder.decode(bytes);
  try {
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    let out = '';
    for (let i = 0; i < bytes.length; i += 1) out += String.fromCharCode(bytes[i]);
    return out;
  }
}

export function decodeWorkbookGraffito(workbook: XLSX.WorkBook): void {
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    for (const key of Object.keys(sheet)) {
      if (key.startsWith('!')) continue;
      const cell = sheet[key] as XLSX.CellObject | undefined;
      if (!cell || typeof cell.v !== 'string' || !cell.v.includes('**')) continue;
      const decoded = decodeGraffitoString(cell.v);
      if (decoded !== cell.v) {
        cell.v = decoded;
        if (typeof cell.w === 'string') cell.w = decoded;
      }
    }
  }
}

function encodeUtf16Le(text: string): Uint8Array {
  const out = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    out[i * 2] = code & 0xff;
    out[i * 2 + 1] = (code >> 8) & 0xff;
  }
  return out;
}

function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i += 1) s[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i += 1) {
    j = (j + s[i] + key[i % key.length]) & 0xff;
    const tmp = s[i];
    s[i] = s[j];
    s[j] = tmp;
  }
  const out = new Uint8Array(data.length);
  let i = 0;
  j = 0;
  for (let k = 0; k < data.length; k += 1) {
    i = (i + 1) & 0xff;
    j = (j + s[i]) & 0xff;
    const tmp = s[i];
    s[i] = s[j];
    s[j] = tmp;
    out[k] = data[k] ^ s[(s[i] + s[j]) & 0xff];
  }
  return out;
}

// Pure-TS RFC 1321 MD5 (works in Browser, WebView, Worker, and Node).
const MD5_SHIFT = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

const MD5_K = new Uint32Array(64);
for (let i = 0; i < 64; i += 1) {
  MD5_K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
}

export function md5(input: Uint8Array): Uint8Array {
  const bitLen = input.length * 8;
  const paddedLen = (((input.length + 8) >> 6) + 1) << 6;
  const padded = new Uint8Array(paddedLen);
  padded.set(input, 0);
  padded[input.length] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(paddedLen - 8, bitLen >>> 0, true);
  dv.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const m = new Uint32Array(16);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) m[i] = dv.getUint32(offset + i * 4, true);
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;
    for (let i = 0; i < 64; i += 1) {
      let f = 0;
      let g = 0;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) & 15;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) & 15;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) & 15;
      }
      const sum = (a + f + MD5_K[i] + m[g]) >>> 0;
      const shift = MD5_SHIFT[i];
      const rotated = ((sum << shift) | (sum >>> (32 - shift))) >>> 0;
      a = d;
      d = c;
      c = b;
      b = (b + rotated) >>> 0;
    }
    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }

  const out = new Uint8Array(16);
  const outDv = new DataView(out.buffer);
  outDv.setUint32(0, a0, true);
  outDv.setUint32(4, b0, true);
  outDv.setUint32(8, c0, true);
  outDv.setUint32(12, d0, true);
  return out;
}
