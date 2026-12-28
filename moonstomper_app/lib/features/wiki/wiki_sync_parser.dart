class WikiSyncParser {
  WikiSyncParser._();

  static List<Map<String, dynamic>> pages(dynamic response) {
    if (response is! Map<dynamic, dynamic>) return <Map<String, dynamic>>[];
    final dynamic rows = response['pages'];
    if (rows is! List<dynamic>) return <Map<String, dynamic>>[];
    return rows
        .whereType<Map<dynamic, dynamic>>()
        .map((Map<dynamic, dynamic> p) => Map<String, dynamic>.from(p))
        .toList();
  }

  static int serverTime(dynamic response) {
    if (response is! Map<dynamic, dynamic>) return 0;
    final dynamic value = response['server_time'] ?? response['serverTime'];
    return value is num ? value.toInt() : 0;
  }

  /// All guides this person can open now, or null when the server does not
  /// say (older versions). Saved guides that are not listed were deleted or
  /// hidden.
  static Set<String>? listedSlugs(dynamic response) {
    if (response is! Map<dynamic, dynamic>) return null;
    final dynamic slugs = response['slugs'];
    if (slugs is! List<dynamic>) return null;
    return slugs.map((dynamic slug) => slug.toString()).toSet();
  }

  static List<Map<String, dynamic>> merge(
    List<Map<String, dynamic>> cached,
    List<Map<String, dynamic>> incoming, {
    required bool fullRefresh,
    Set<String>? listed,
  }) {
    if (fullRefresh) return List<Map<String, dynamic>>.from(incoming);
    final Map<String, Map<String, dynamic>> bySlug = <String, Map<String, dynamic>>{};
    for (final Map<String, dynamic> page in cached) {
      final String slug = page['slug']?.toString() ?? '';
      if (slug.isNotEmpty && (listed == null || listed.contains(slug))) {
        bySlug[slug] = page;
      }
    }
    for (final Map<String, dynamic> page in incoming) {
      final String slug = page['slug']?.toString() ?? '';
      if (slug.isNotEmpty) bySlug[slug] = page;
    }
    return bySlug.values.toList();
  }
}
