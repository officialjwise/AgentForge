// Which files a call names, and which of them a rule means. Only the names count here. That a name leads
// to the file one thinks of, and not through a link to another one, is up to the workspace.
import { endless, type Work } from "./work.ts";

// Nobody sees these, or a file system leaves them out when it compares names.
const hidden = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Default_Ignorable_Code_Point}]/u;
// Other ways to write ".env": Windows leaves out a dot or a space at the end and gives every long name a
// short one (ENV~1), and a Mac opens a file through a name below it (..namedfork).
const disguised = /^(?: |\.\.)|[ .]$|^[^.]{1,6}~\d{1,6}(?:\.[^.]{0,3})?$/;
// A path in the one spelling that everybody reads the same way. "src/../.env" is refused and not worked
// out, so that nothing else happens in the end than what was judged.
export function plain(path: string) {
  if (path.length > 4096 || hidden.test(path) || /[\\:]/.test(path)) return false;
  const names = path.split("/");
  return names.length <= 64 && names.every((name) => name !== "" && !disguised.test(name));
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
function both<T>(text: string, read: (text: string) => T): Both<T> {
  const exact = read(text),
    other = plainText.test(text) ? text : fold(text);
  return { exact, folded: other === text ? exact : read(other) };
}
// Together with the limits for a path and for a bundle, this one bounds the work for every call.
const mostParts = 16;
// Other signs mean something in other languages of this kind. Nobody should believe that they do here.
export function glob(text: string): Glob | undefined {
  const known = plain(text.replaceAll("*", "x")) && !/[?[\]{}]/.test(text);
  const names = text.split("/");
  if (!known || names.length > mostParts || names.some((n) => n !== "**" && n.includes("**")))
    return undefined;
  return both(text, (text) => {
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
  });
}
// How much there is to compare: its names, and one more for every star in them.
export const size = ({ exact }: Glob) =>
  exact.parts.reduce((sum, part) => sum + (part?.length ?? 0), 0);
export const name = (path: string): Name =>
  both(path, (text) => ({ text, names: text.split("/") }));

// The shortest fit of each piece leaves the most room for the next one, so nothing is tried twice.
function fits(pieces: readonly string[], text: string, work: Work) {
  // At most every character of the text once for the search, and a little for each piece.
  work.spend(pieces.length === 1 ? 5 : pieces.length * 30 + text.length * 2);
  const first = pieces[0]!,
    last = pieces[pieces.length - 1]!;
  if (pieces.length === 1) return text === first;
  const end = text.length - last.length;
  if (first.length > end || !text.startsWith(first) || !text.endsWith(last)) return false;
  let at = first.length;
  for (let i = 1; i < pieces.length - 1; i++) {
    const piece = pieces[i]!,
      found = text.indexOf(piece, at);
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
    work.spend(10);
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
const has = ({ pieces }: Pattern, text: string, work: Work) =>
  pieces.every((piece) => {
    work.spend(20 + text.length);
    return text.includes(piece);
  });
const whole = (g: Pattern, p: Path, work: Work) =>
  has(g, p.text, work) && (reach(g, p, work) & (1 << g.parts.length)) !== 0;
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
export function nearTo(files: readonly Name[]) {
  const together = (form: keyof Name) =>
    [...new Set(files.flatMap((n) => n[form].names))].join("/");
  const exact = together("exact"),
    other = together("folded"),
    same = exact === other;
  return (globs: readonly Glob[], work = endless()) =>
    globs.filter(
      (g) =>
        has(g.exact, exact, work) ||
        (!(same && g.folded === g.exact) && has(g.folded, other, work)),
    );
}
