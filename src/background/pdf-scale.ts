// Reads how large Chrome drew the first page: points per CSS pixel. Chrome's
// page content starts with a device transform and then a CSS-pixel transform;
// together they give 0.75 pt per CSS px. A smaller product means Chrome laid
// the page out wider than the paper and scaled it down to fit.
export const FULL_SCALE_POINTS_PER_CSS_PX = 0.75;

const NUMBER = String.raw`(-?(?:\d+\.?\d*|\.\d+))`;
const MATRIX = new RegExp(`${NUMBER}\\s+${NUMBER}\\s+${NUMBER}\\s+${NUMBER}\\s+${NUMBER}\\s+${NUMBER}\\s+cm`, "g");

// Only the start of the content stream is needed; reading stops there, so
// bytes after the compressed data (an end-of-line before "endstream") are
// never reached.
async function inflateStart(data: Uint8Array, bytes: number): Promise<Uint8Array> {
  const reader = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate")).getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (length < bytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      chunks.push(value);
      length += value.length;
    }
  } catch {
    // Bytes after the compressed data end the stream with an error; what was
    // read before is complete.
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const result = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
  return result;
}

function firstPageContentRange(text: string): [number, number, boolean] | undefined {
  const page = /\/Type\s*\/Page(?![a-zA-Z])/.exec(text);
  if (!page) return undefined;
  const objectStart = text.lastIndexOf(" obj", page.index);
  const objectEnd = text.indexOf("endobj", page.index);
  if (objectStart < 0 || objectEnd < 0) return undefined;
  const contents = /\/Contents\s*\[?\s*(\d+)\s+0\s+R/.exec(text.slice(objectStart, objectEnd));
  if (!contents) return undefined;
  const header = new RegExp(`(?:^|[\\r\\n\\s])${contents[1]}\\s+0\\s+obj`).exec(text);
  if (!header) return undefined;
  const streamKeyword = text.indexOf("stream", header.index);
  if (streamKeyword < 0) return undefined;
  const dictionary = text.slice(header.index, streamKeyword);
  let start = streamKeyword + "stream".length;
  if (text[start] === "\r") start += 1;
  if (text[start] === "\n") start += 1;
  const end = text.indexOf("endstream", start);
  if (end < 0) return undefined;
  return [start, end, /\/FlateDecode/.test(dictionary)];
}

async function firstPageContent(pdf: Uint8Array, bytes: number): Promise<string | undefined> {
  const text = new TextDecoder("latin1").decode(pdf);
  const range = firstPageContentRange(text);
  if (!range) return undefined;
  const [start, end, compressed] = range;
  const raw = pdf.subarray(start, end);
  const content = compressed ? await inflateStart(raw, bytes) : raw;
  return new TextDecoder("latin1").decode(content.subarray(0, bytes));
}

// Whether the first page draws any text or image (a page with only a
// background fill has neither).
export async function pdfFirstPageHasMarks(pdf: Uint8Array): Promise<boolean> {
  try {
    const content = await firstPageContent(pdf, 64 * 1024 * 1024);
    return content === undefined || /(?:\bT[jJ]|\bDo|')\s/.test(content);
  } catch {
    return true;
  }
}

export async function pdfDrawingScale(pdf: Uint8Array): Promise<number | undefined> {
  try {
    const head = await firstPageContent(pdf, 600);
    if (head === undefined) return undefined;
    const matrices = Array.from(head.matchAll(MATRIX)).slice(0, 2).map((match) => Number(match[1]));
    if (matrices.length < 2 || matrices.some((value) => !Number.isFinite(value) || value === 0)) return undefined;
    return Math.abs(matrices[0]! * matrices[1]!);
  } catch {
    return undefined;
  }
}
