/// Shared date ordering helpers for dated lists.
///
/// Historical lists are rendered newest first; upcoming lists soonest first.
/// Dates may arrive as milliseconds, seconds or ISO/date strings, so every
/// comparison goes through [parseListDateMs] before sorting.
int? parseListDateMs(dynamic raw) {
  if (raw == null) return null;
  if (raw is DateTime) return raw.millisecondsSinceEpoch;
  if (raw is num) {
    if (raw.isNaN || raw.isInfinite) return null;
    final num abs = raw.abs();
    // Epoch seconds are 10 digits; milliseconds are 13. Small values stay
    // as-is so fixtures using relative millisecond stamps still compare.
    if (abs >= 1000000000 && abs < 100000000000) {
      return (raw * 1000).round();
    }
    return raw.toInt();
  }
  if (raw is String) {
    final String trimmed = raw.trim();
    if (trimmed.isEmpty) return null;
    final int? asInt = int.tryParse(trimmed);
    if (asInt != null) return parseListDateMs(asInt);
    final num? asNum = num.tryParse(trimmed);
    if (asNum != null) return parseListDateMs(asNum);
    return DateTime.tryParse(trimmed)?.millisecondsSinceEpoch;
  }
  return null;
}

int? listDateFromMap(Map<dynamic, dynamic> row, List<String> keys) {
  for (final String key in keys) {
    final int? ms = parseListDateMs(row[key]);
    if (ms != null) return ms;
  }
  return null;
}

int compareListDateDesc(dynamic a, dynamic b) {
  final int? am = parseListDateMs(a);
  final int? bm = parseListDateMs(b);
  if (am == null && bm == null) return 0;
  if (am == null) return 1;
  if (bm == null) return -1;
  return bm.compareTo(am);
}

int compareListDateAsc(dynamic a, dynamic b) {
  final int? am = parseListDateMs(a);
  final int? bm = parseListDateMs(b);
  if (am == null && bm == null) return 0;
  if (am == null) return 1;
  if (bm == null) return -1;
  return am.compareTo(bm);
}

List<T> sortByDateDesc<T>(
  Iterable<T> items, {
  required dynamic Function(T item) date,
  Object? Function(T item)? id,
}) {
  final List<T> out = items.toList();
  out.sort((T a, T b) {
    final int byDate = compareListDateDesc(date(a), date(b));
    if (byDate != 0) return byDate;
    if (id == null) return 0;
    return '${id(a) ?? ''}'.compareTo('${id(b) ?? ''}');
  });
  return out;
}

List<T> sortByDateAsc<T>(
  Iterable<T> items, {
  required dynamic Function(T item) date,
  Object? Function(T item)? id,
}) {
  final List<T> out = items.toList();
  out.sort((T a, T b) {
    final int byDate = compareListDateAsc(date(a), date(b));
    if (byDate != 0) return byDate;
    if (id == null) return 0;
    return '${id(a) ?? ''}'.compareTo('${id(b) ?? ''}');
  });
  return out;
}

String _mapRowId(Map<String, dynamic> row, List<String> idKeys) {
  for (final String key in idKeys) {
    final dynamic value = row[key];
    if (value != null && '$value'.isNotEmpty) return '$value';
  }
  return '';
}

List<Map<String, dynamic>> sortMapRowsByDateDesc(
  Iterable<Map<String, dynamic>> rows, {
  required List<String> keys,
  List<String> idKeys = const <String>['id'],
}) {
  return sortByDateDesc<Map<String, dynamic>>(
    rows,
    date: (Map<String, dynamic> row) => listDateFromMap(row, keys),
    id: (Map<String, dynamic> row) => _mapRowId(row, idKeys),
  );
}

List<Map<String, dynamic>> sortMapRowsByDateAsc(
  Iterable<Map<String, dynamic>> rows, {
  required List<String> keys,
  List<String> idKeys = const <String>['id'],
}) {
  return sortByDateAsc<Map<String, dynamic>>(
    rows,
    date: (Map<String, dynamic> row) => listDateFromMap(row, keys),
    id: (Map<String, dynamic> row) => _mapRowId(row, idKeys),
  );
}
