import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/wiki/wiki_defaults.dart';
import 'package:moonstomper_app/core/api/api_endpoints.dart';
import 'package:moonstomper_app/features/wiki/wiki_discovery.dart';
import 'package:moonstomper_app/models/wiki_model.dart';

void main() {
  group('Wiki discovery parity', () {
    test('search endpoint and edit-request contract match web routes', () {
      expect(ApiEndpoints.wikiSearch, '/api/wiki/search');
      expect(ApiEndpoints.wikiEditPage('p1'), '/api/wiki/pages/p1/edit-request');
    });

    test('parses both wrapped and bare search payloads', () {
      final dynamic wrapped = <String, dynamic>{
        'results': <dynamic>[
          <String, dynamic>{
            'slug': 'combat-basics',
            'title': 'Combat Basics',
            'category': 'Combat',
          },
        ],
      };
      expect(WikiDiscovery.parseSearch(wrapped).single.title, 'Combat Basics');
      expect(WikiDiscovery.parseSearch(<dynamic>[]), isEmpty);
    });

    test('ranks related pages by category, tags and page type', () {
      const WikiPageModel current = WikiPageModel(
        slug: 'current',
        title: 'Current',
        category: 'Combat',
        pageType: 'guide',
        tags: <String>['parry', 'stamina'],
      );
      const WikiPageModel sameCategory = WikiPageModel(
        slug: 'same-category',
        title: 'Same category',
        category: 'Combat',
        status: 'published',
      );
      const WikiPageModel sharedTag = WikiPageModel(
        slug: 'shared-tag',
        title: 'Shared tag',
        category: 'Exploration',
        status: 'published',
        tags: <String>['parry'],
      );
      const WikiPageModel unrelated = WikiPageModel(
        slug: 'unrelated',
        title: 'Unrelated',
        category: 'Lore',
        pageType: 'patch-notes',
        status: 'published',
      );
      const WikiPageModel draft = WikiPageModel(
        slug: 'draft',
        title: 'Draft',
        category: 'Combat',
        status: 'draft',
      );

      final List<WikiPageModel> related = WikiDiscovery.relatedPages(
        current,
        <WikiPageModel>[sameCategory, sharedTag, unrelated, draft],
      );
      expect(related, hasLength(2));
      expect(related.first.slug, 'same-category');
      expect(related.last.slug, 'shared-tag');
    });
  });

  test('every built-in guide belongs to a built-in category', () {
    final Set<String> names =
        wikiDefaultCategories.map((c) => c.name).toSet();
    for (final page in wikiDefaultStarterPages) {
      expect(names, contains(page.category));
    }
  });
}
