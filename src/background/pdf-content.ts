// Reads what Chrome drew on the pages of a PDF: the scale of the first page,
// where its content ends, and what the pages after it add.
import { BACKGROUND_SHARE } from "../shared/constants";

// Points per CSS pixel. Chrome's page content starts with a device transform and
// then a CSS-pixel transform; together they give 0.75 pt per CSS px. A smaller
// product means Chrome laid the page out wider than the paper and scaled it
// down to fit.
export const FULL_SCALE_POINTS_PER_CSS_PX = 0.75;

const NUMBER = String.raw`(-?(?:\d+\.?\d*|\.\d+))`;
const MATRIX = new RegExp(`${NUMBER}\\s+${NUMBER}\\s+${NUMBER}\\s+${NUMBER}\\s+${NUMBER}\\s+${NUMBER}\\s+cm`, "g");
const MAX_CONTENT_BYTES = 64 * 1024 * 1024;

const decode = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);

interface PdfFile {
  bytes: Uint8Array;
  // One character for each byte.
  text: string;
  // Where objects begin, by their number.
  objects: Map<string, number>;
}

interface PdfStream {
  dictionary: string;
  data: Uint8Array;
}

function openPdf(bytes: Uint8Array): PdfFile {
  const text = decode(bytes);
  const objects = new Map<string, number>();
  const table = text.slice(Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(text.slice(-64))?.[1] ?? text.length));
  if (/^xref\s+0\s/.test(table)) {
    Array.from(table.matchAll(/(\d{10}) \d{5} [nf]/g)).forEach(([, offset], number) => objects.set(String(number), Number(offset)));
  }
  return { bytes, text, objects };
}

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
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const result = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
  return result;
}

function readStream({ bytes, text, objects }: PdfFile, object: string): PdfStream | undefined {
  const header = objects.get(object) ?? new RegExp(`(?:^|\\s)${object}\\s+0\\s+obj`).exec(text)?.index;
  const keyword = header === undefined ? -1 : text.indexOf("stream", header);
  if (keyword < 0) return undefined;
  let start = keyword + "stream".length;
  if (text[start] === "\r") start += 1;
  if (text[start] === "\n") start += 1;
  const dictionary = text.slice(header, keyword);
  // Without the end-of-line before "endstream": decompression fails at a byte
  // after the data, and what was not read by then is lost.
  const length = /\/Length\s+(\d+)(?!\d|\s+\d+\s+R)/.exec(dictionary)?.[1];
  const end = length ? start + Number(length) : text.indexOf("endstream", start);
  return end < start ? undefined : { dictionary, data: bytes.subarray(start, end) };
}

async function readCommands({ dictionary, data }: PdfStream, limit = MAX_CONTENT_BYTES): Promise<string> {
  const content = dictionary.includes("/FlateDecode") ? await inflateStart(data, limit) : data;
  return decode(content.subarray(0, limit));
}

const pageHeight = ({ text }: PdfFile): number => Number(/\/MediaBox\s*\[\s*0\s+0\s+[\d.]+\s+([\d.]+)/.exec(text)?.[1]);

// The drawing commands of every page, in order.
function pageStreams(file: PdfFile): Array<PdfStream | undefined> {
  return Array.from(file.text.matchAll(/\/Type\s*\/Page(?![a-zA-Z])/g), ({ index }) => {
    const page = file.text.slice(file.text.lastIndexOf(" obj", index), file.text.indexOf("endobj", index));
    const contents = /\/Contents\s*\[?\s*(\d+)\s+0\s+R/.exec(page)?.[1];
    return contents ? readStream(file, contents) : undefined;
  });
}

export async function pdfDrawingScale(pdf: Uint8Array): Promise<number | undefined> {
  try {
    const [page] = pageStreams(openPdf(pdf));
    if (!page) return undefined;
    const head = await readCommands(page, 600);
    const matrices = Array.from(head.matchAll(MATRIX)).slice(0, 2).map((match) => Number(match[1]));
    if (matrices.length < 2 || matrices.some((value) => !Number.isFinite(value) || value === 0)) return undefined;
    return Math.abs(matrices[0]! * matrices[1]!);
  } catch {
    return undefined;
  }
}

type Matrix = [number, number, number, number, number, number];

// Applies one transform and then another.
const combine = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]
];

interface Mark {
  kind: "text" | "image" | "shape" | "box";
  // Fonts and glyphs of a line, the name of an image or group, or the size of an
  // outline.
  look: string;
  place: string;
  // Where it ends, in points from the lower edge of the page, and how tall it is.
  bottom: number;
  height: number;
  // What a group is drawn with.
  matrix: Matrix;
  clip: number;
}

const TOKEN = /\((?:\\.|[^\\()])*\)|<<|>>|<[^<>]*>|[[\]{}]|\/[^\s()<>[\]{}/%]*|[^\s()<>[\]{}/%]+/g;

const at = (...values: number[]) => values.map((value) => value.toFixed(1)).join(" ");
// Sizes and places differ by up to so many points between two sheets.
const PAPER_ROUNDING = 1.5;
// How far text reaches below its line, as a share of its size.
const DESCENT = 0.3;

// Texts, images, outlines and plain rectangles that a page or a group draws, and
// where.
function readMarks(commands: string, start: Matrix = [1, 0, 0, 1, 0, 0], startClip = Number.NEGATIVE_INFINITY): Mark[] {
  const marks: Mark[] = [];
  const saved: Array<[Matrix, number]> = [];
  let matrix = start;
  // The lower edge of what is cut out.
  let clip = startClip;
  // The present line of text, which can be drawn letter by letter.
  let line = matrix;
  let font = "";
  let size = 0;
  let letters: string[] = [];
  let origin: [number, number] = [0, 0];
  let foot = Number.POSITIVE_INFINITY;
  // The present path: its outline without the starting points, its rectangles,
  // its lowest and its highest point.
  let outline: number[] = [];
  let boxes: number[] = [];
  let lowest = Number.POSITIVE_INFINITY;
  let highest = Number.NEGATIVE_INFINITY;
  let isClip = false;
  let operands: string[] = [];
  const add = (kind: Mark["kind"], look: string, top: number, bottom: number, ...place: number[]) =>
    marks.push({ kind, look, place: at(...place), bottom: Math.max(bottom, clip), height: top - bottom, matrix, clip });
  const transform = (x: number, y: number): [number, number] => {
    const point: [number, number] = [x * matrix[0] + y * matrix[2] + matrix[4], x * matrix[1] + y * matrix[3] + matrix[5]];
    [lowest, highest] = [Math.min(lowest, point[1]), Math.max(highest, point[1])];
    return point;
  };
  const endPath = () => {
    if (isClip) clip = Math.max(clip, lowest);
    [outline, boxes, lowest, highest, isClip] = [[], [], Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, false];
  };
  const numbers = (count: number) => operands.slice(-count).map(Number);
  for (const [token] of commands.matchAll(TOKEN)) {
    if (!/^[A-Za-z'"]/.test(token)) {
      operands.push(token);
      continue;
    }
    switch (token) {
      case "q": saved.push([matrix, clip]); break;
      case "Q": [matrix, clip] = saved.pop() ?? [matrix, clip]; break;
      case "cm": matrix = combine(numbers(6) as Matrix, matrix); break;
      case "BT":
        line = [1, 0, 0, 1, 0, 0];
        letters = [];
        foot = Number.POSITIVE_INFINITY;
        break;
      case "ET": if (letters.length > 0) add("text", letters.join(" "), origin[1], foot, ...origin); break;
      case "Tm": line = numbers(6) as Matrix; break;
      case "Td": case "TD": line = combine([1, 0, 0, 1, ...numbers(2)] as Matrix, line); break;
      case "Tf": font = operands.at(-2) ?? ""; size = Number(operands.at(-1)); break;
      case "Tj": case "TJ": case "'": case "\"": {
        const [, , slant, height, x, y] = combine(line, matrix);
        if (letters.length === 0) origin = [x, y];
        letters.push(font, ...operands);
        foot = Math.min(foot, y - DESCENT * size * Math.hypot(slant, height));
        break;
      }
      case "Do": {
        const [, slant, , height, , y] = matrix;
        const corners = [0, slant, height, slant + height].map((distance) => y + distance);
        add("image", operands.at(-1) ?? "", Math.max(...corners), Math.min(...corners), ...matrix);
        break;
      }
      case "m": transform(...numbers(2) as [number, number]); break;
      case "l": case "c": case "v": case "y": outline.push(...transform(...numbers(2) as [number, number])); break;
      case "re": {
        const [x, y, width, height] = numbers(4) as [number, number, number, number];
        boxes.push(...transform(x, y), ...transform(x + width, y + height));
        break;
      }
      case "W": case "W*": isClip = true; break;
      case "f": case "F": case "f*": case "B": case "B*": case "b": case "b*": case "S": case "s":
        if (outline.length > 0) add("shape", String(outline.length), highest, lowest, ...outline.slice(0, 2), ...outline.slice(-2));
        else if (boxes.length > 0) add("box", "", highest, lowest, ...boxes);
        endPath();
        break;
      case "n": endPath(); break;
    }
    operands = [];
  }
  return marks;
}

// Whether two images, patterns or groups are the same. Chrome names them by the
// number of their object, and draws a group (a box with a shadow or some
// transparency) again for every page, with graphics states of its own and, in
// some versions, with the page's numbers for screen readers.
async function isAlike(file: PdfFile, one: string, other: string): Promise<boolean> {
  if (one === other) return true;
  const [a, b] = [one, other].map((name) => readStream(file, name.replace(/\D/g, "")));
  if (!a || !b) return false;
  if (a.data.length === b.data.length && a.data.every((byte, index) => byte === b.data[index])) return true;
  if (![a, b].every(({ dictionary }) => /\/Subtype\s*\/Form|\/PatternType\s*1/.test(dictionary))) return false;
  const [left, right] = await Promise.all([a, b].map(async (stream) => (await readCommands(stream)).replace(/\/MCID \d+/g, "").match(TOKEN) ?? []));
  if (left!.length !== right!.length) return false;
  for (const [index, token] of left!.entries()) {
    const counterpart = right![index]!;
    const kind = /^\/[GPX](?=\d+$)/.exec(token)?.[0];
    if (token === counterpart || (kind === "/G" && counterpart.startsWith(kind))) continue;
    if (!kind || !counterpart.startsWith(kind) || !await isAlike(file, token, counterpart)) return false;
  }
  return true;
}

export type Rest = "nothing" | "boxes" | "shapes" | "content";
// Boxes that reach less far into a page are the end of one that was printed.
const SLIVER = 9;

// What the pages after the planned ones draw themselves: text and images, only
// shapes, or only plain rectangles, which are backgrounds and borders. What is
// fixed to the window comes again in the same place on every page and does not
// count.
export async function pdfRest(pdf: Uint8Array, plannedPages = 1): Promise<Rest> {
  try {
    const file = openPdf(pdf);
    const [first, ...others] = pageStreams(file);
    const rest = await Promise.all(others.slice(plannedPages - 1).map((stream) => readCommands(stream!)));
    const marks = rest.flatMap((commands) => readMarks(commands));
    if (marks.length === 0) return "nothing";
    const height = pageHeight(file);
    const before = new Map<string, Set<string>>();
    for (const { kind, look, place } of readMarks(await readCommands(first!))) {
      const key = `${kind} ${place}`;
      before.set(key, (before.get(key) ?? new Set<string>()).add(look));
    }
    let found: Rest = "nothing";
    for (const { kind, look, place, bottom } of marks) {
      const inPlace = before.get(`${kind} ${place}`);
      let isRepeated = inPlace?.has(look) ?? false;
      if (kind === "image") for (const other of inPlace ?? []) isRepeated ||= await isAlike(file, look, other);
      if (isRepeated) continue;
      if (kind === "text" || kind === "image") return "content";
      if (kind === "shape") found = "shapes";
      else if (found === "nothing" && height - bottom > SLIVER) found = "boxes";
    }
    return found;
  } catch {
    // Better a longer PDF than a part of it.
    return "content";
  }
}

// Everything that a page draws, with the contents of its groups.
async function readPage(file: PdfFile, page: PdfStream): Promise<Mark[]> {
  const expand = async (marks: Mark[]): Promise<Mark[]> => {
    const all: Mark[] = [];
    for (const mark of marks) {
      const group = mark.kind === "image" ? readStream(file, mark.look.replace(/\D/g, "")) : undefined;
      if (!group || !/\/Subtype\s*\/Form/.test(group.dictionary)) all.push(mark);
      else for (const inner of await expand(readMarks(await readCommands(group), mark.matrix, mark.clip))) all.push(inner);
    }
    return all;
  };
  return expand(readMarks(await readCommands(page)));
}

// Whether a mark is among others, at another height. Chrome rounds the paper and
// the edges of pictures, and names fonts and pictures differently in every file.
function isAmong(marks: Mark[], { kind, look, place }: Mark, bottom: number): boolean {
  const textOf = (text: string) => (kind === "text" ? text.replace(/\/\S+/g, "") : "");
  const across = (text: string) => text.split(" ").filter((_, index) => (kind === "image" ? index % 4 === 0 : index % 2 === 0)).map(Number);
  const own = across(place);
  return marks.some((other) => other.kind === kind && Math.abs(other.bottom - bottom) <= PAPER_ROUNDING && textOf(other.look) === textOf(look) &&
    across(other.place).every((value, index) => Math.abs(value - own[index]!) <= PAPER_ROUNDING));
}

// Where the content of the first page ends, in points from its upper edge, going
// by a print on a shorter sheet as well. What reaches the lower edge is a
// background, and so is what is nearly as tall as the web page. What hangs on
// the window is as far from that edge on both sheets, and nothing that moved
// down with the longer one explains it.
export async function pdfContentEnd(pdf: Uint8Array, shorter: Uint8Array, webPageHeight: number): Promise<number | undefined> {
  try {
    const [file, before] = [openPdf(pdf), openPdf(shorter)];
    const [height, shorterHeight] = [pageHeight(file), pageHeight(before)];
    const marks = await readPage(file, pageStreams(file)[0]!);
    const earlier: Mark[] = [];
    for (const page of pageStreams(before).slice(0, 2)) for (const mark of await readPage(before, page!)) earlier.push(mark);
    const isHanging = (mark: Mark) => isAmong(earlier, mark, mark.bottom) && !isAmong(marks, mark, mark.bottom + height - shorterHeight);
    const isBackground = (mark: Mark) => mark.bottom <= 1 || mark.height > webPageHeight * BACKGROUND_SHARE;
    const last = marks.sort((a, b) => a.bottom - b.bottom).find((mark) => !isBackground(mark) && !isHanging(mark));
    const end = height - (last?.bottom ?? Number.NaN);
    return Number.isFinite(end) ? end : undefined;
  } catch {
    return undefined;
  }
}
