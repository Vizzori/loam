/**
 * Free text as one path segment, in the author's own letters: lowercase, every
 * run of anything that is not a letter, mark or digit one hyphen, edges
 * trimmed. Empty when nothing survives — the caller decides what an unnamed
 * thing is called, because a requirement file and a feature directory answer
 * that differently.
 *
 * Two writers name files after what an author typed — `loam gherkin` a
 * requirement's `.feature` file, `loam new` a feature's directory — and they
 * used to do it two ways, each wrong outside English. `new` kept `[a-z0-9]`
 * only, so `--title "Мій платіж"` slugged to nothing and the directory was the
 * bare id with no word of the title in it. `gherkin` kept letters of every
 * script but folded them through NFKD and dropped every mark it produced,
 * which rewrote letters into other letters (below). One rule now, here, so
 * those two cannot drift again. `loam migrate-openspec` names a migrated
 * change's directory by a rule of its own (`featureSlug`, ASCII, falling back to
 * the OpenSpec change id, which always names the change); it is not this rule.
 *
 * The keep-set is `\p{L}\p{M}\p{N}`, not `[a-z0-9]`, because an ASCII-only slug
 * is not a slug of a non-Latin fleet — it is the empty string.
 *
 * LATIN accents are folded rather than kept, and that is the reason for NFKD
 * first: decomposing splits `é` into `e` + a combining acute, and dropping the
 * mark leaves `e`. Without the fold `émojis` and `emojis` would be two files
 * that look identical in a directory listing — and on a filesystem that
 * normalises names (APFS, and HFS+ before it) they would be one file, silently,
 * with the second write overwriting the first.
 *
 * The fold is Latin-only, and the result is recomposed (NFC), because NFKD
 * splits far more than accents. Dropping every `\p{M}` it produced rewrote
 * Ukrainian `й`/`ї` as `и`/`і` (`Мій платіж` → `міи-платіж`), took the dakuten
 * off Japanese kana (`パスワード` → `ハスワート`), dropped Devanagari vowel signs,
 * and left Hangul as decomposed jamo — a name no author typed, in the one place
 * the mapping is supposed to be legible. So a mark survives exactly when it
 * sits on a letter of a non-Latin script; one on a Latin letter is the accent
 * fold above, and one on no letter at all (an emoji's variation selector, a
 * keycap's enclosing mark) is dropped with the symbol it decorated. Marks that
 * remain are part of the keep-set — a Devanagari vowel sign is not a word
 * break — and NFC puts what NFKD split back together, so the same text always
 * lands on the same bytes.
 *
 * Runs collapse to a SINGLE hyphen, which is what keeps a `--` in a name built
 * around a slug (the gherkin `arch--` axis prefix) unspellable by the slug.
 */
export function pathSlug(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
    .replace(/(^|[^\p{L}\p{M}])\p{M}+/gu, "$1")
    .toLowerCase()
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * `pathSlug`, cut to fit `maxBytes` of UTF-8 — at a hyphen, or inside the first
 * word when that word alone is too long. Bytes, not characters, because that is
 * what ext4 and APFS count a file name in: 255 of them is 127 Cyrillic letters.
 *
 * For a caller whose name is found by something else than its slug, as a
 * feature directory is by its id. `loam gherkin` numbers requirements that slug
 * alike, so cutting ITS slugs would make two requirements one name.
 */
export function pathSlugWithin(text: string, maxBytes: number): string {
  const slug = pathSlug(text);
  if (Buffer.byteLength(slug) <= maxBytes) return slug;
  let kept = "";
  for (const letter of slug) {
    if (Buffer.byteLength(kept + letter) > maxBytes) break;
    kept += letter;
  }
  const wordEnd = kept.lastIndexOf("-");
  return wordEnd > 0 ? kept.slice(0, wordEnd) : kept;
}
