// Which files a call names, and which of them a rule means. Only the names count here. That a name leads
// to the file one thinks of, and not through a link to another one, is up to the workspace.
import { endless, type Work } from "./work.ts";

// Nobody sees these, or a file system leaves them out when it compares names.
const hidden = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Default_Ignorable_Code_Point}]/u;
// Other ways to write ".env": Windows leaves out a dot or a space at the end and gives every long name a
// short one (ENV~1), and a Mac opens a file through a name below it (..namedfork).
const disguised = /^(?: |\.\.)|[ .]$|^[^.]{1,6}~\d{1,6}(?:\.[^.]{0,3})?$/;
// No language puts more than 30 marks on one letter (Unicode, Stream-Safe Text Format). To bring more of
// them into order takes longer and longer.
const marks = /\p{M}{31}/u;
// Together with the limits for a bundle, these bound the work for every call. One character can fold to 18
// others, or to some with a "/" between them. So each limit holds before and after that.
const mostNames = 64,
  longestPath = 4096,
  mostParts = 16,
  longestGlob = 200;
const inside = (text: string, length: number, names: number) =>
  text.length <= length && text.split("/").length <= names;
// A path in the one spelling that everybody reads the same way. "src/../.env" is refused and not worked
// out, so that nothing else happens in the end than what was judged.
export function plain(path: string) {
  if (!inside(path, longestPath, mostNames)) return false;
  if (hidden.test(path) || marks.test(path) || /[\\:]/.test(path)) return false;
  return path.split("/").every((name) => name !== "" && !disguised.test(name));
}
// Upper and lower case make no other file on a Mac or on Windows, and neither do characters that only
// look different. Lower case comes first because of the capital ẞ, which has no other way to "ss".
export const fold = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .toUpperCase()
    .toLowerCase()
    .normalize("NFKC")
    .replaceAll("ς", "σ");

// How often each byte is in a text. The search for a piece jumps from one place that has the piece's first
// byte to the next one, so this says beforehand how long it can take at most.
const byte = (unit: number) => Math.max(unit & 255, unit >> 8);
class Text {
  readonly text: string;
  readonly #often = new Uint32Array(256);
  constructor(text: string, work: Work) {
    work.spend(500 + text.length * 3);
    this.text = text;
    for (let i = 0; i < text.length; i++) {
      const unit = text.charCodeAt(i);
      this.#often[unit & 255]!++;
      if (unit > 255) this.#often[unit >> 8]!++;
    }
  }
  has(piece: string, work: Work) {
    work.spend(50 + piece.length * 3);
    let rare = 0,
      stops = Infinity;
    for (let i = 0; i < piece.length; i++) {
      const often = this.#often[byte(piece.charCodeAt(i))]!;
      if (often < stops) [rare, stops] = [i, often];
    }
    // For most pieces the answer ends here.
    if (!stops) return false;
    // Few characters from the rarest one on, because for longer ones the search changes its way.
    const start = piece.slice(rare, rare + 6);
    work.spend((this.text.length >> 3) + stops * 10);
    for (let from = 0; ; from++) {
      from = this.text.indexOf(start, from);
      if (from < 0) return false;
      work.spend(50 + piece.length);
      if (from >= rare && this.text.startsWith(piece, from - rare)) return true;
    }
  }
}
// A name with stars, cut at the stars. null stands for any number of folders.
type Part = readonly string[] | null;
interface Pattern {
  readonly parts: readonly Part[];
  // Which of them are null, a bit for each.
  readonly stars: number;
  // The texts that all have to be somewhere in the path, the longest first.
  readonly pieces: readonly string[];
}
interface Path {
  readonly text: string;
  readonly names: readonly string[];
}
// Once as it is written and once folded. If both are the same, it is the same object.
interface Both<T> {
  readonly exact: T;
  readonly folded: T;
}
export type Glob = Both<Pattern>;
export type Name = Both<Path>;
// Folding changes nothing in these. Most paths look like this, and it takes much longer than to see it here.
const plainText = /^[ -@[-~]*$/;
function both<T>(text: string, read: (text: string) => T, other: string): Both<T> {
  const exact = read(text);
  return { exact, folded: other === text ? exact : read(other) };
}
// Other signs mean something in other languages of this kind. Nobody should believe that they do here.
export function glob(text: string): Glob | undefined {
  if (!inside(text, longestGlob, mostParts)) return undefined;
  if (!plain(text.replaceAll("*", "x")) || /[?[\]{}]/.test(text)) return undefined;
  if (text.split("/").some((n) => n !== "**" && n.includes("**"))) return undefined;
  const other = fold(text);
  if (!inside(other, longestGlob, mostParts)) return undefined;
  const read = (text: string) => {
    // Two "**" in a row say no more than one.
    const parts = text
      .split("/")
      .filter((part, i, all) => part !== "**" || all[i - 1] !== "**")
      .map((part) => (part === "**" ? null : part.split("*")));
    const pieces = parts.flatMap((part) => part ?? []).filter((piece) => piece !== "");
    return {
      parts,
      stars: parts.reduce((bits, part, i) => (part ? bits : bits | (1 << i)), 0),
      pieces: pieces.sort((a, b) => b.length - a.length),
    };
  };
  return both(text, read, other);
}
// How much there is to compare: its names, and one more for every star in them. Some signs fold to a star.
const pieces = ({ parts }: Pattern) => parts.reduce((sum, part) => sum + (part?.length ?? 0), 0);
export const size = (g: Glob) => Math.max(pieces(g.exact), pieces(g.folded));
// A path or a branch in the form in which it is compared. Nothing if it is not plain, or too long in one of
// the two forms.
export function name(path: string): Name | undefined {
  if (!plain(path)) return undefined;
  const other = plainText.test(path) ? path : fold(path);
  if (!inside(other, longestPath, mostNames)) return undefined;
  return both(path, (text): Path => ({ text, names: text.split("/") }), other);
}
export const length = ({ exact, folded }: Name) => Math.max(exact.text.length, folded.text.length);

// The shortest fit of each piece leaves the most room for the next one, so nothing is tried twice.
function fits(pieces: readonly string[], text: string, work: Work) {
  const first = pieces[0]!,
    last = pieces[pieces.length - 1]!;
  work.spend(20);
  if (pieces.length === 1) return text === first;
  const end = text.length - last.length;
  if (first.length > end) return false;
  work.spend(20 + first.length + last.length);
  if (!text.startsWith(first) || !text.endsWith(last)) return false;
  let at = first.length;
  for (let i = 1; i < pieces.length - 1; i++) {
    const piece = pieces[i]!;
    work.spend(40 + (text.length - at) * 10);
    const found = text.indexOf(piece, at);
    if (found < 0 || found + piece.length > end) return false;
    at = found + piece.length;
  }
  return true;
}
// How far into the glob one can be after these names, in every possible way at once: a bit for each place.
function reach({ parts, stars }: Pattern, { names }: Path, work: Work) {
  // "**" can also stand for no folder at all, so the place after it is reached with it.
  const further = (places: number) => places | ((places & stars) << 1);
  let places = further(1);
  for (const text of names) {
    work.spend(20);
    let next = places & stars;
    for (let rest = places & ~stars; rest; rest &= rest - 1) {
      const i = 31 - Math.clz32(rest & -rest),
        part = parts[i];
      if (part && fits(part, text, work)) next |= 2 << i;
    }
    if (!next) return 0;
    places = further(next);
  }
  return places;
}
const has = (text: Text, { pieces }: Pattern, work: Work) =>
  pieces.every((piece) => text.has(piece, work));
const whole = (g: Pattern, p: Path, work: Work) => {
  const text = work.once(p, () => new Text(p.text, work));
  return has(text, g, work) && (reach(g, p, work) & (1 << g.parts.length)) !== 0;
};
const below = (g: Pattern, p: Path, work: Work) =>
  (reach(g, p, work) & ((1 << g.parts.length) - 1)) !== 0;
const folded = (g: Glob, n: Name) => g.folded !== g.exact || n.folded !== n.exact;
// A rule that holds back catches more than it says. What it leaves out has to be spelled exactly.
export const meansExactly = (g: Glob, n: Name, work = endless()) => whole(g.exact, n.exact, work);
export const means = (g: Glob, n: Name, work = endless()) =>
  meansExactly(g, n, work) || (folded(g, n) && whole(g.folded, n.folded, work));
// Whether it can mean something below this folder.
export const meansBelow = (g: Glob, n: Name, work = endless()) =>
  below(g.exact, n.exact, work) || (folded(g, n) && below(g.folded, n.folded, work));
// Leaves out the globs that cannot mean any of these files. It looks at every different name once and at all
// of them together, which is much faster than path after path. For most globs the answer ends here.
export function nearTo(files: readonly Name[], work = endless()) {
  const together = (form: keyof Name) => {
    const names = files.flatMap((n) => n[form].names);
    work.spend(names.length * 100);
    return new Text([...new Set(names)].join("/"), work);
  };
  const exact = together("exact"),
    same = files.every((n) => n.folded === n.exact),
    other = same ? exact : together("folded");
  return (globs: readonly Glob[], work = endless()) =>
    globs.filter(
      (g) =>
        has(exact, g.exact, work) ||
        (!(same && g.folded === g.exact) && has(other, g.folded, work)),
    );
}
