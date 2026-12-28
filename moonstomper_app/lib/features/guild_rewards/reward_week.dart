// One place that decides which week a score or a reward belongs to.
// Mirror of src/dashboard/public/js/reward-week.js on the website.
// Rewards are judged on the points of their own week, so a score may only be
// shown as "this week" or compared with a reward when the weeks are the same.

const List<String> _months = <String>[
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', //
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/// Monday (UTC) of a week key like 2026-W50, or null.
DateTime? weekStart(String? key) {
  final RegExpMatch? m =
      RegExp(r'^(\d{4})-W(\d{2})$').firstMatch(key ?? '');
  if (m == null) return null;
  final DateTime jan4 = DateTime.utc(int.parse(m.group(1)!), 1, 4);
  return jan4.add(Duration(
      days: (int.parse(m.group(2)!) - 1) * 7 - (jan4.weekday - 1)));
}

/// "7–13 Dec", "28 Dec – 3 Jan"; the year is added when it is not this year.
String weekRangeText(String? key, [DateTime? now]) {
  final DateTime? a = weekStart(key);
  if (a == null) return key ?? '';
  final DateTime b = a.add(const Duration(days: 6));
  final int thisYear = (now ?? DateTime.now()).toUtc().year;
  final String year =
      a.year == thisYear || b.year == thisYear ? '' : ' ${b.year}';
  final String end = '${b.day} ${_months[b.month - 1]}$year';
  return a.month == b.month
      ? '${a.day}–$end'
      : '${a.day} ${_months[a.month - 1]} – $end';
}

/// "This week (21–27 Dec)", "Last week (14–20 Dec)", otherwise "7–13 Dec".
String weekText(String? key, String? currentWeek, [DateTime? now]) {
  final String range = weekRangeText(key, now);
  final DateTime? start = weekStart(key);
  final DateTime? current = weekStart(currentWeek);
  if (start == null || current == null) return range;
  final int days = current.difference(start).inDays;
  if (days == 0) return 'This week ($range)';
  if (days == 7) return 'Last week ($range)';
  return range;
}

Object? pointsOfRow(Map<dynamic, dynamic>? row) =>
    row?['last_week_activity'] ?? row?['weekly_activity_table'];

Iterable<Map<dynamic, dynamic>> _savedRows(Map<dynamic, dynamic>? status) =>
    <dynamic>[
      if (status?['saved_weeks'] is List) ...status!['saved_weeks'] as List,
      status?['weekly'],
    ].whereType<Map<dynamic, dynamic>>().where((r) => pointsOfRow(r) != null);

/// The player's own row for one week from the my-status answer, or null.
Map<String, dynamic>? rowForWeek(Map<dynamic, dynamic>? status, String? week) {
  if (week == null || week.isEmpty) return null;
  final dynamic current = status?['current'];
  for (final Map<dynamic, dynamic> r in <Map<dynamic, dynamic>>[
    ..._savedRows(status),
    if (current is Map && pointsOfRow(current) != null) current,
  ]) {
    if ('${r['week_key']}' == week) return Map<String, dynamic>.from(r);
  }
  return null;
}

/// Newest row the player has from before the running week, or null.
Map<String, dynamic>? earlierRow(Map<dynamic, dynamic>? status) {
  final String current = '${status?['current_week'] ?? ''}';
  final List<Map<dynamic, dynamic>> rows = _savedRows(status)
      .where((r) => r['week_key'] != null &&
          '${r['week_key']}'.compareTo(current) < 0)
      .toList()
    ..sort((a, b) => '${b['week_key']}'.compareTo('${a['week_key']}'));
  return rows.isEmpty ? null : Map<String, dynamic>.from(rows.first);
}

/// Did the player send a screenshot that counts, or may still count, this week?
/// One that waits for the player's own "Correct, submit" is not sent yet.
bool uploadedThisWeek(Map<dynamic, dynamic>? status) {
  final String? week = status?['current_week']?.toString();
  if (week == null) return false;
  if (rowForWeek(status, week) != null) return true;
  const Set<String> counts = <String>{
    'queued', 'processing', 'flagged', 'accepted', //
  };
  final dynamic reports = status?['reports'];
  return reports is List &&
      reports.any((dynamic r) =>
          r is Map &&
          '${r['week_key']}' == week &&
          counts.contains('${r['status']}'));
}

/// Claims of rounds that are open now. A reward from an old round is history.
bool hasOpenRoundClaim(Iterable<dynamic> claims) {
  const Set<String> active = <String>{
    'not_eligible', 'applied', 'reserved', 'pending_confirmation', //
    'waitlisted', 'distributed', 'received',
  };
  return claims.any((dynamic c) =>
      c is Map && active.contains('${c['status']}') && c['round_open'] != false);
}

/// What one round means for this player: can they pick a reward, and what
/// should they know. See roundInfo() on the website.
({bool canPick, String note}) roundInfo(
    Map<dynamic, dynamic> campaign, Map<dynamic, dynamic>? row) {
  final String dates = weekRangeText('${campaign['week_key'] ?? ''}');
  final dynamic p = campaign['points'];
  if (p is! Map || p['saved'] == true) {
    return (
      canPick: true,
      note: row != null || p is! Map
          ? ''
          : 'You have no saved points for $dates, so you do not qualify in this round.',
    );
  }
  if (p['upload_open'] == true) {
    return (
      canPick: true,
      note:
          'Points for $dates are still being collected. Results come when the week closes.',
    );
  }
  if (((p['reports'] as num?) ?? 0) > 0) {
    return (
      canPick: true,
      note: 'A leader still has to check the screenshots for $dates.',
    );
  }
  return (
    canPick: false,
    note:
        'Nobody uploaded points for $dates, so these rewards cannot be given. Upload this week\'s screenshot to be in the next round.',
  );
}

/// The same round, told to a leader.
String leaderRoundNote(Map<dynamic, dynamic> campaign) {
  final String dates = weekRangeText('${campaign['week_key'] ?? ''}');
  final dynamic p = campaign['points'];
  if (p is! Map || p['saved'] == true) return 'Judged on the points of $dates.';
  if (p['upload_open'] == true) {
    return 'Judged on the points of $dates. Members can still upload.';
  }
  final int n = ((p['reports'] as num?) ?? 0).toInt();
  if (n > 0) {
    return '$n screenshot${n == 1 ? '' : 's'} for $dates still need${n == 1 ? 's' : ''} your check in All players. Nobody qualifies before that.';
  }
  return 'Nobody uploaded points for $dates, so nobody can get these rewards. The next round opens by itself.';
}

/// "Rewards for 14–20 Dec"; a name the leader chose is kept.
String roundTitle(Map<dynamic, dynamic> campaign) {
  final String title = '${campaign['title'] ?? ''}'.trim();
  final bool automatic = title.isEmpty ||
      <String>{'repeating rewards', 'guild rewards', 'rewards'}
          .contains(title.toLowerCase());
  final String dates = weekRangeText('${campaign['week_key'] ?? ''}');
  final String name = automatic ? 'Rewards' : title;
  return dates.isEmpty ? name : '$name for $dates';
}
