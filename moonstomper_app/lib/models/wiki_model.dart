import 'dart:convert';
import 'wiki_block_model.dart';

class WikiPageModel {
  final String id;
  final String slug;
  final String title;
  final String category;
  final String pageType;
  final String summary;
  final String content;
  final List<WikiBlockModel> contentBlocks;
  final String authorName;
  final String createdBy;
  final DateTime? updatedAt;
  final int views;
  final int likes;
  final List<String> tags;
  final String status;
  final bool isPinned;
  final bool locked;
  final bool needsUpdate;
  final DateTime? lastVerifiedAt;
  final String gameVersion;
  final int version;

  const WikiPageModel({
    this.id = '',
    required this.slug,
    required this.title,
    required this.category,
    this.pageType = 'guide',
    this.summary = '',
    this.content = '',
    this.contentBlocks = const <WikiBlockModel>[],
    this.authorName = 'Editor',
    this.createdBy = '',
    this.updatedAt,
    this.views = 0,
    this.likes = 0,
    this.tags = const <String>[],
    this.status = 'published',
    this.isPinned = false,
    this.locked = false,
    this.needsUpdate = false,
    this.lastVerifiedAt,
    this.gameVersion = '',
    this.version = 1,
  });

  bool get hasBlocks => contentBlocks.isNotEmpty;

  WikiPageModel copyWith({
    String? id,
    String? slug,
    String? title,
    String? category,
    String? pageType,
    String? summary,
    String? content,
    List<WikiBlockModel>? contentBlocks,
    String? authorName,
    String? createdBy,
    DateTime? updatedAt,
    int? views,
    int? likes,
    List<String>? tags,
    String? status,
    bool? isPinned,
    bool? locked,
    bool? needsUpdate,
    DateTime? lastVerifiedAt,
    String? gameVersion,
    int? version,
  }) {
    return WikiPageModel(
      id: id ?? this.id,
      slug: slug ?? this.slug,
      title: title ?? this.title,
      category: category ?? this.category,
      pageType: pageType ?? this.pageType,
      summary: summary ?? this.summary,
      content: content ?? this.content,
      contentBlocks: contentBlocks ?? this.contentBlocks,
      authorName: authorName ?? this.authorName,
      createdBy: createdBy ?? this.createdBy,
      updatedAt: updatedAt ?? this.updatedAt,
      views: views ?? this.views,
      likes: likes ?? this.likes,
      tags: tags ?? this.tags,
      status: status ?? this.status,
      isPinned: isPinned ?? this.isPinned,
      locked: locked ?? this.locked,
      needsUpdate: needsUpdate ?? this.needsUpdate,
      lastVerifiedAt: lastVerifiedAt ?? this.lastVerifiedAt,
      gameVersion: gameVersion ?? this.gameVersion,
      version: version ?? this.version,
    );
  }

  factory WikiPageModel.fromJson(Map<String, dynamic> json) {
    List<String> parsedTags = <String>[];
    final dynamic rawTags = json['tags'];
    if (rawTags is List<dynamic>) {
      parsedTags = rawTags.map((t) => t.toString()).toList();
    } else if (rawTags is String && rawTags.isNotEmpty) {
      if (rawTags.trim().startsWith('[')) {
        try {
          final dynamic decoded = jsonDecode(rawTags);
          if (decoded is List<dynamic>) {
            parsedTags = decoded.map((t) => t.toString()).toList();
          }
        } catch (_) {
          parsedTags = rawTags.split(',').map((t) => t.trim()).where((t) => t.isNotEmpty).toList();
        }
      } else {
        parsedTags = rawTags.split(',').map((t) => t.trim()).where((t) => t.isNotEmpty).toList();
      }
    }

    DateTime? parsedUpdated;
    final dynamic rawUpdated = json['updated_at'] ?? json['updatedAt'] ?? json['created_at'];
    if (rawUpdated is num) {
      parsedUpdated = DateTime.fromMillisecondsSinceEpoch(rawUpdated.toInt());
    } else if (rawUpdated is String) {
      final int? epoch = int.tryParse(rawUpdated);
      if (epoch != null) {
        parsedUpdated = DateTime.fromMillisecondsSinceEpoch(epoch);
      } else {
        parsedUpdated = DateTime.tryParse(rawUpdated);
      }
    }

    DateTime? parsedVerified;
    final dynamic rawVerified = json['last_verified_at'];
    if (rawVerified is num) {
      parsedVerified = DateTime.fromMillisecondsSinceEpoch(rawVerified.toInt());
    }

    List<WikiBlockModel> parsedBlocks = <WikiBlockModel>[];
    if (json['content_blocks'] != null) {
      dynamic rawBlocks = json['content_blocks'];
      if (rawBlocks is String && rawBlocks.trim().startsWith('[')) {
        try { rawBlocks = jsonDecode(rawBlocks); } catch (_) {}
      }
      if (rawBlocks is List) {
        parsedBlocks = rawBlocks
            .whereType<Map<String, dynamic>>()
            .map((b) => WikiBlockModel.fromJson(b))
            .toList();
      }
    }

    String parsedContent = json['content']?.toString() ?? '';
    if (parsedContent.trim().isEmpty && parsedBlocks.isNotEmpty) {
      parsedContent = WikiBlockModel.blocksToMarkdown(parsedBlocks);
    } else if (parsedBlocks.isEmpty && parsedContent.isNotEmpty) {
      parsedBlocks = WikiBlockModel.markdownToBlocks(parsedContent);
    }
    if (parsedContent.isEmpty) {
      parsedContent = json['summary']?.toString() ?? '';
    }

    return WikiPageModel(
      id: json['id']?.toString() ?? json['slug']?.toString() ?? '',
      slug: json['slug']?.toString() ?? '',
      title: json['title']?.toString() ?? 'Untitled Guide',
      category: json['category']?.toString() ?? 'General',
      pageType: json['page_type']?.toString() ?? 'guide',
      summary: json['summary']?.toString() ?? '',
      content: parsedContent,
      contentBlocks: parsedBlocks,
      authorName: json['created_by_name']?.toString() ??
          json['author_name']?.toString() ??
          json['authorName']?.toString() ??
          'Wanderer Scholar',
      createdBy: json['created_by']?.toString() ?? json['author_id']?.toString() ?? '',
      updatedAt: parsedUpdated,
      views: (json['views'] as num?)?.toInt() ?? 0,
      likes: (json['likes'] as num?)?.toInt() ?? 0,
      tags: parsedTags,
      status: json['status']?.toString() ?? 'published',
      isPinned: json['is_pinned'] == 1 || json['is_pinned'] == true,
      locked: json['locked'] == 1 || json['locked'] == true,
      needsUpdate: json['needs_update'] == 1 || json['needs_update'] == true,
      lastVerifiedAt: parsedVerified,
      gameVersion: json['game_version']?.toString() ?? '',
      version: (json['version'] as num?)?.toInt() ?? 1,
    );
  }
}

class WikiCategoryModel {
  final String id;
  final String name;
  final String description;
  final String icon;
  final int pageCount;

  const WikiCategoryModel({
    required this.id,
    required this.name,
    this.description = '',
    this.icon = 'book',
    this.pageCount = 0,
  });

  factory WikiCategoryModel.fromJson(Map<String, dynamic> json) {
    return WikiCategoryModel(
      id: json['id']?.toString() ?? json['slug']?.toString() ?? '',
      name: json['name']?.toString() ?? 'Category',
      description: json['description']?.toString() ?? '',
      icon: json['icon']?.toString() ?? 'book',
      pageCount: (json['page_count'] as num?)?.toInt() ??
          (json['pageCount'] as num?)?.toInt() ??
          0,
    );
  }
}

class WikiCommentModel {
  final String id;
  final String userId;
  final String username;
  final String content;
  final String? parentId;
  final String type;
  final DateTime createdAt;

  const WikiCommentModel({
    required this.id,
    required this.userId,
    required this.username,
    required this.content,
    this.parentId,
    this.type = 'comment',
    required this.createdAt,
  });

  factory WikiCommentModel.fromJson(Map<String, dynamic> json) {
    DateTime parsedDate = DateTime.now();
    final dynamic rawTs = json['created_at'];
    if (rawTs is num) {
      parsedDate = DateTime.fromMillisecondsSinceEpoch(rawTs.toInt());
    } else if (rawTs is String) {
      final int? epoch = int.tryParse(rawTs);
      if (epoch != null) {
        parsedDate = DateTime.fromMillisecondsSinceEpoch(epoch);
      } else {
        parsedDate = DateTime.tryParse(rawTs) ?? DateTime.now();
      }
    }

    return WikiCommentModel(
      id: json['id']?.toString() ?? '',
      userId: json['user_id']?.toString() ?? '',
      username: json['username']?.toString() ?? 'Wanderer',
      content: json['content']?.toString() ?? '',
      parentId: json['parent_id']?.toString(),
      type: json['type']?.toString() ?? 'comment',
      createdAt: parsedDate,
    );
  }
}
