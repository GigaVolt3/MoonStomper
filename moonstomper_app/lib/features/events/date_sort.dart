/// Shared date ordering rules for event/tournament lists.
///
/// Upcoming/future items are soonest first; past/historical items are newest
/// first; mixed lists put upcoming items first (soonest first) followed by
/// past items (newest first). Ties fall back to the row id.
library;

/// Parses a raw sort date that may be milliseconds, seconds, or an ISO string.
DateTime? parseSortDate(dynamic raw) {
  if (raw == null) return null;
  if (raw is DateTime) return raw;
  if (raw is num) {
    final int n = raw.toInt();
    // Epoch values below ~1e11 are seconds (year 5138 in seconds); larger
    // values are already milliseconds.
    return DateTime.fromMillisecondsSinceEpoch(n.abs() < 100000000000 ? n * 1000 : n);
  }
  final String s = raw.toString().trim();
  if (s.isEmpty) return null;
  final num? asNum = num.tryParse(s);
  if (asNum != null) return parseSortDate(asNum);
  return DateTime.tryParse(s);
}

/// Compares dates with nulls last. Set [newestFirst] for historical lists.
int compareSortDates(DateTime? a, DateTime? b, {bool newestFirst = false}) {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  final int c = a.compareTo(b);
  return newestFirst ? -c : c;
}

/// Sorts a single-direction list by date with an id tie-break.
void sortByDate<T>(
  List<T> items, {
  required DateTime? Function(T) dateOf,
  String Function(T)? idOf,
  bool newestFirst = false,
}) {
  items.sort((T a, T b) {
    final int c = compareSortDates(
      dateOf(a),
      dateOf(b),
      newestFirst: newestFirst,
    );
    if (c != 0) return c;
    if (idOf != null) return idOf(a).compareTo(idOf(b));
    return 0;
  });
}

/// Sorts a mixed list: upcoming first (soonest first), then past (newest
/// first). Ties fall back to the row id.
void sortMixedByDate<T>(
  List<T> items, {
  required DateTime? Function(T) dateOf,
  required bool Function(T) isPast,
  String Function(T)? idOf,
}) {
  items.sort((T a, T b) {
    final bool aPast = isPast(a);
    final bool bPast = isPast(b);
    if (aPast != bPast) return aPast ? 1 : -1;
    final int c = compareSortDates(
      dateOf(a),
      dateOf(b),
      newestFirst: aPast,
    );
    if (c != 0) return c;
    if (idOf != null) return idOf(a).compareTo(idOf(b));
    return 0;
  });
}
