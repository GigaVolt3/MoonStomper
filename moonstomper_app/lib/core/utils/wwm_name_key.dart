/// Where Winds Meet name comparison key, kept in step with the server's
/// nameKey() in src/utils/wwmNames.js: ignores case, spacing, punctuation,
/// apostrophe style, "&" vs "and", a trailing tier ("T3", "Tier 3") and
/// fullwidth ASCII forms. Letters and digits of every script are kept.
String wwmNameKey(String value) {
  final String halfwidth = String.fromCharCodes(value.runes.map((int r) =>
      (r >= 0xFF01 && r <= 0xFF5E) ? r - 0xFEE0 : (r == 0x3000 ? 0x20 : r)));
  return halfwidth
      .replaceAll(RegExp(r'\s+'), ' ')
      .trim()
      .replaceAll(
          RegExp(r'\s*\(?\s*(?:tier\s*\d+|t\d+)\s*\)?\s*$',
              caseSensitive: false),
          '')
      .toLowerCase()
      .replaceAll(RegExp("[\u2018\u2019\u201B`\u00B4']"), '')
      .replaceAll('&', 'and')
      .replaceAll(RegExp(r'[^\p{L}\p{N}]+', unicode: true), '');
}
