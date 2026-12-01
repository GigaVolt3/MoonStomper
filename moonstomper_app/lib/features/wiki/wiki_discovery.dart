import '../../models/wiki_model.dart';


class WikiDiscovery {
  WikiDiscovery._();



  static List<WikiPageModel> parseSearch(dynamic response) {
    final List<dynamic> rows = response is List<dynamic>
        ? response
        : (response is Map<dynamic, dynamic>
            ? (response['pages'] ?? response['results']) as List<dynamic>? ??
                <dynamic>[]
            : <dynamic>[]);
    return rows
        .whereType<Map<dynamic, dynamic>>()
        .map((Map<dynamic, dynamic> row) =>
            WikiPageModel.fromJson(Map<String, dynamic>.from(row)))
        .toList();
  }



  static List<WikiPageModel> relatedPages(
    WikiPageModel current,
    List<WikiPageModel> all,
  ) {
    final Set<String> currentTags = current.tags
        .map((String tag) => tag.trim().toLowerCase())
        .where((String tag) => tag.isNotEmpty)
        .toSet();
    final String currentCategory = current.category.toLowerCase();
    final List<MapEntry<int, WikiPageModel>> scored = all
        .where((WikiPageModel page) =>
            page.slug != current.slug && page.status == 'published')
        .map((WikiPageModel page) => MapEntry<int, WikiPageModel>(
              _score(page, currentTags, currentCategory, current.pageType),
              page,
            ))
        .where((MapEntry<int, WikiPageModel> entry) => entry.key > 0)
        .toList();
    scored.sort(
      (MapEntry<int, WikiPageModel> a, MapEntry<int, WikiPageModel> b) =>
          b.key.compareTo(a.key),
    );
    return scored
        .take(4)
        .map((MapEntry<int, WikiPageModel> entry) => entry.value)
        .toList();
  }

  static int _score(
    WikiPageModel page,
    Set<String> currentTags,
    String currentCategory,
    String currentPageType,
  ) {
    int score = 0;
    if (page.category.toLowerCase() == currentCategory) score += 3;
    for (final String tag in page.tags) {
      if (currentTags.contains(tag.trim().toLowerCase())) score += 2;
    }
    if (page.pageType == currentPageType && currentPageType.isNotEmpty) {
      score += 1;
    }
    return score;
  }
}
