import '../../core/utils/formatters.dart';
import 'dart:async';

import 'package:flutter/material.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/storage/local_storage.dart';
import '../../models/wiki_model.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_error_state.dart';
import '../../widgets/app_overlay.dart';
import '../../widgets/app_text_field.dart';
import '../../widgets/empty_state.dart';
import '../../widgets/skeleton_loader.dart';
import '../notifications/date_sort.dart';
import 'wiki_article_detail.dart';
import 'wiki_article_list.dart';
import 'wiki_block_editor_dialog.dart';
import 'wiki_discovery.dart';
import 'wiki_offline_cache.dart';
import 'wiki_screen_logic.dart';
import 'wiki_sync_parser.dart';
import '../../core/theme/app_typography.dart';

class WikiScreen extends StatefulWidget {
  /// SH5: a global-search hit opens `/wiki?page=<slug>`; the shell passes the
  /// slug here so the article opens instead of the first page in the list.
  final String? initialSlug;

  const WikiScreen({super.key, this.initialSlug});

  @override
  State<WikiScreen> createState() => _WikiScreenState();
}

class _WikiScreenState extends State<WikiScreen> {
  final TextEditingController _searchController = TextEditingController();
  final TextEditingController _commentController = TextEditingController();
  final TextEditingController _suggestContentController =
      TextEditingController();
  final TextEditingController _suggestReasonController =
      TextEditingController();
  Timer? _searchDebounce;
  List<WikiPageModel> _remoteSearchResults = <WikiPageModel>[];
  bool _isRemoteSearching = false;
  final Set<String> _bookmarkedSlugs = <String>{};
  List<WikiPageModel> _pages = <WikiPageModel>[];
  List<WikiCategoryModel> _categories = <WikiCategoryModel>[];
  List<WikiCommentModel> _comments = <WikiCommentModel>[];
  String? _selectedCategory;
  WikiPageModel? _selectedPage;
  /// List and guide sit side by side from this width. Below it one of them
  /// is shown at a time and the list comes first.
  static const double _twoPaneWidth = 960;

  bool _isPhone = false;
  String? _missingSlug;
  String? _pendingSlug;
  String? _resolvedSlug;
  String? _slugLoadError;

  bool _isLoading = true;
  bool _isLoadingComments = false;
  bool _isOffline = false;
  DateTime? _offlineSavedAt;
  String? _errorMessage;

  @override
  void initState() {
    super.initState();
    final String? slug = widget.initialSlug;
    if (slug != null && slug.isNotEmpty) _pendingSlug = slug;
    // Saved guides are shown at once, before didChangeDependencies runs, so
    // the width has to be known here already.
    final Size? size =
        context.getInheritedWidgetOfExactType<MediaQuery>()?.data.size;
    _isPhone = size != null && size.width < _twoPaneWidth;
    _loadBookmarks();
    _fetchWikiData();
  }

  @override
  void didUpdateWidget(covariant WikiScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    final String? slug = widget.initialSlug;
    if (slug == oldWidget.initialSlug) return;
    if (slug == null || slug.isEmpty) {
      // From a guide's own link to the plain wiki address, such as "Open
      // wiki" on Home: narrow screens go back to the list.
      _pendingSlug = null;
      _missingSlug = null;
      _slugLoadError = null;
      if (_isPhone) _selectedPage = null;
      return;
    }
    _missingSlug = null;
    _slugLoadError = null;
    _selectPageBySlug(slug);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _isPhone = MediaQuery.sizeOf(context).width < _twoPaneWidth;
  }

  // Opens [slug] when the router hands one in (global search hit). The
  // slug is consumed once: later refreshes do not reopen it. A slug that
  // is not in the loaded list is asked from the server when online.
  void _selectPageBySlug(String slug) {
    _pendingSlug = slug;
    final WikiPageModel? page = findWikiPageBySlug(_pages, slug);
    if (page != null) {
      _consumeSlug(slug);
      _openPage(page);
      return;
    }
    if (_pages.isEmpty || !mounted) return;
    if (_isOffline) {
      setState(() => _markSlugMissing(slug));
    } else {
      _resolveSlugFromServer(slug);
    }
  }

  void _consumeSlug(String slug) {
    _pendingSlug = null;
    _resolvedSlug = slug;
    _slugLoadError = null;
  }

  void _markSlugMissing(String slug) {
    _missingSlug = slug;
    _consumeSlug(slug);
  }

  Future<void> _resolveSlugFromServer(String slug) async {
    if (slug.isEmpty) return;
    _pendingSlug = slug;
    if (_isOffline) {
      if (mounted) setState(() => _markSlugMissing(slug));
      return;
    }
    try {
      final dynamic res =
          await ApiClient.instance.get(ApiEndpoints.wikiPage(slug));
      if (!mounted) return;
      if (res is Map && res.isNotEmpty) {
        final Map<String, dynamic> map = Map<String, dynamic>.from(res);
        final WikiPageModel page = WikiPageModel.fromJson(map);
        if (page.slug.isNotEmpty || page.title.isNotEmpty) {
          try {
            await WikiOfflineCache.saveArticle(
                page.slug.isNotEmpty ? page.slug : slug, map);
          } catch (_) {}
          if (!mounted) return;
          setState(() {
            _consumeSlug(slug);
            _missingSlug = null;
          });
          await _openPage(page);
          return;
        }
      }
      setState(() => _markSlugMissing(slug));
    } on ApiException catch (e) {
      if (!mounted) return;
      if (e.statusCode == 404) {
        setState(() => _markSlugMissing(slug));
      } else {
        setState(() => _slugLoadError =
            'Could not load this guide. Check your connection and try again.');
      }
    } catch (_) {
      if (!mounted) return;
      setState(() => _slugLoadError =
          'Could not load this guide. Check your connection and try again.');
    }
  }

  @override
  void dispose() {
    _searchDebounce?.cancel();
    _searchController.dispose();
    _commentController.dispose();
    _suggestContentController.dispose();
    _suggestReasonController.dispose();
    super.dispose();
  }

  void _loadBookmarks() {
    final String raw =
        LocalStorage.instance.getString('wiki_bookmarks') ?? '';
    _bookmarkedSlugs
      ..clear()
      ..addAll(raw.split(',').where((String slug) => slug.trim().isNotEmpty));
  }

  bool _blockedOffline() {
    if (!_isOffline) return false;
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(
        content: Text(
            'Editing is paused while offline. Your changes are kept on this device.'),
      ),
    );
    return true;
  }

  void _onSearchChanged(String value) {
    _searchDebounce?.cancel();
    setState(() {});
    final String term = value.trim();
    if (term.length < 2) {
      _remoteSearchResults = <WikiPageModel>[];
      _isRemoteSearching = false;
      return;
    }
    _searchDebounce = Timer(const Duration(milliseconds: 300), () {
      _runRemoteSearch(term);
    });
  }

  Future<void> _runRemoteSearch(String term) async {
    if (!mounted) return;
    setState(() => _isRemoteSearching = true);
    try {
      final dynamic res = await ApiClient.instance.get(
        ApiEndpoints.wikiSearch,
        queryParams: <String, String>{'q': term},
      );
      if (!mounted) return;
      setState(() {
        _remoteSearchResults = WikiDiscovery.parseSearch(res);
        _isRemoteSearching = false;
      });
    } catch (_) {
      if (!mounted) return;

      setState(() {
        _remoteSearchResults = <WikiPageModel>[];
        _isRemoteSearching = false;
      });
    }
  }

  Future<void> _toggleBookmark(WikiPageModel page) async {
    if (page.slug.isEmpty) return;
    final bool wasBookmarked = _bookmarkedSlugs.contains(page.slug);
    setState(() {
      if (wasBookmarked) {
        _bookmarkedSlugs.remove(page.slug);
      } else {
        _bookmarkedSlugs.add(page.slug);
      }
    });
    await LocalStorage.instance.setString(
      'wiki_bookmarks',
      _bookmarkedSlugs.join(','),
    );
  }

  Future<void> _suggestEdit(WikiPageModel page) async {
    if (_blockedOffline()) return;
    final String pageId = page.id.isNotEmpty ? page.id : page.slug;
    if (pageId.isEmpty) return;
    _suggestContentController.text = page.content;
    _suggestReasonController.clear();
    final bool? submitted = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Suggest an edit: ${page.title}'),
        content: SizedBox(
          width: 420,
          height: 420,
          child: Column(
            children: <Widget>[
              TextField(
                controller: _suggestReasonController,
                decoration: const InputDecoration(
                  labelText: 'Reason for suggestion',
                  hintText: 'What should be corrected or added?',
                ),
                maxLines: 2,
              ),
              const SizedBox(height: 12),
              Expanded(
                child: TextField(
                  controller: _suggestContentController,
                  decoration: const InputDecoration(
                    labelText: 'Suggested content',
                  ),
                  maxLines: null,
                  expands: true,
                ),
              ),
            ],
          ),
        ),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Cancel'),
          ),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('Send'),
          ),
        ],
      ),
    );
    if (submitted != true || !mounted) return;
    final String reason = _suggestReasonController.text.trim();
    final String content = _suggestContentController.text.trim();
    if (reason.isEmpty || content.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Reason and content are required.')),
      );
      return;
    }
    try {
      await ApiClient.instance.post(
        ApiEndpoints.wikiEditPage(pageId),
        body: <String, dynamic>{
          'new_content': content,
          'reason': reason,
          'sources': '',
        },
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Edit suggestion submitted.')),
      );
    } catch (e) {
          debugPrint(e.toString());
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Failed to submit suggestion. Try again.'),
          backgroundColor: AppColors.crimson,
        ),
      );
    }
  }

  // Runs inside setState. A pending slug is consumed at most once; with
  // no pending slug, phones open nothing and wide screens the first guide.
  void _applyInitialSelection(List<WikiPageModel> pages) {
    if (_selectedPage != null) return;
    final String? pending = _pendingSlug;
    if (pending != null && pending.isNotEmpty) {
      final WikiPageModel? found = findWikiPageBySlug(pages, pending);
      if (found != null) {
        _selectedPage = found;
        _missingSlug = null;
        _consumeSlug(pending);
      }
      // Not in this list: left pending for server/offline resolution.
      return;
    }
    _selectedPage = pickInitialWikiPage(
      pages: pages,
      initialSlug: null,
      isPhone: _isPhone,
    );
    if (_selectedPage != null) _missingSlug = null;
  }

  Future<void> _fetchWikiData() async {
    setState(() {
      _isLoading = true;
      _errorMessage = null;
    });

    final WikiOfflineSnapshot? cached = WikiOfflineCache.loadSnapshot();
    final List<Map<String, dynamic>> cachedPages =
        cached?.pages ?? <Map<String, dynamic>>[];
    final int since = cached?.cursor ?? 0;
    final bool fullRefresh = since <= 0 || cachedPages.isEmpty;

    // Paint the saved copy immediately; the network pass below revalidates it
    // and removes the offline banner on success.
    if (cachedPages.isNotEmpty) {
      final List<WikiPageModel> cachedModels = cachedPages
          .map((Map<String, dynamic> page) => WikiPageModel.fromJson(page))
          .toList();
      setState(() {
        _pages = cachedModels;
        _categories = _deriveCategories(cachedModels);
        _isOffline = true;
        _offlineSavedAt = cached?.savedAt;
        _errorMessage = null;
        _isLoading = false;
        _applyInitialSelection(cachedModels);
      });
      if (_selectedPage != null) {
        await _loadCachedArticle(_selectedPage!);
      }
    }

    try {
      final dynamic pagesRes = await ApiClient.instance.get(
        fullRefresh ? ApiEndpoints.wikiPages : ApiEndpoints.wikiSync(since),
      );
      final List<Map<String, dynamic>> incoming = fullRefresh
          ? WikiOfflineCache.normalizePages(pagesRes)
          : WikiSyncParser.pages(pagesRes);
      final List<Map<String, dynamic>> merged = WikiSyncParser.merge(
        cachedPages,
        incoming,
        fullRefresh: fullRefresh,
        listed: WikiSyncParser.listedSlugs(pagesRes),
      );
      final int serverTime = WikiSyncParser.serverTime(pagesRes);
      final int cursor = serverTime > 0
          ? serverTime
          : DateTime.now().millisecondsSinceEpoch;
      if (merged.isNotEmpty) {
        await WikiOfflineCache.saveSnapshot(pages: merged, cursor: cursor);
      }

      dynamic catsRes;
      try {
        catsRes = await ApiClient.instance.get(ApiEndpoints.wikiCategories);
      } catch (_) {
        catsRes = null;
      }
      final List<WikiPageModel> pages = merged
          .map((Map<String, dynamic> page) => WikiPageModel.fromJson(page))
          .toList();
      final List<WikiCategoryModel> categories =
          _parseCategories(catsRes, pages);

      if (!mounted) return;
      setState(() {
        _pages = pages;
        _categories = categories;
        _isOffline = false;
        _offlineSavedAt = null;
        _errorMessage = null;
        _isLoading = false;
        _applyInitialSelection(pages);
      });
      if (_selectedPage != null) {
        await _openPage(_selectedPage!);
      } else if (_pendingSlug != null) {
        await _resolveSlugFromServer(_pendingSlug!);
      }
    } catch (e) {
      if (!mounted) return;
      if (cachedPages.isNotEmpty) {
        final List<WikiPageModel> pages = cachedPages
            .map((Map<String, dynamic> page) => WikiPageModel.fromJson(page))
            .toList();
        setState(() {
          _pages = pages;
          _categories = _deriveCategories(pages);
          _isOffline = true;
          _offlineSavedAt = cached?.savedAt;
          _errorMessage = null;
          _isLoading = false;
          _applyInitialSelection(pages);
        });
        if (_selectedPage != null) {
          await _loadCachedArticle(_selectedPage!);
        } else if (_pendingSlug != null) {
          setState(() => _markSlugMissing(_pendingSlug!));
        }
      } else {
        setState(() {
          _pages = <WikiPageModel>[];
          _categories = <WikiCategoryModel>[];
          _isOffline = true;
          _offlineSavedAt = null;
          _errorMessage = e.toString();
          _isLoading = false;
          if (_pendingSlug != null) _markSlugMissing(_pendingSlug!);
        });
      }
    }
  }

  List<WikiCategoryModel> _parseCategories(
      dynamic response, List<WikiPageModel> pages) {
    final dynamic rows = response is List<dynamic>
        ? response
        : (response is Map<String, dynamic> ? response['categories'] : null);
    if (rows is List<dynamic>) {
      final List<WikiCategoryModel> parsed = rows
          .whereType<Map<String, dynamic>>()
          .map((Map<String, dynamic> row) => WikiCategoryModel.fromJson(row))
          .toList();
      if (parsed.isNotEmpty) return parsed;
    }
    return _deriveCategories(pages);
  }

  List<WikiCategoryModel> _deriveCategories(List<WikiPageModel> pages) {
    final Map<String, int> counts = <String, int>{};
    for (final WikiPageModel page in pages) {
      final String name =
          page.category.trim().isEmpty ? 'General' : page.category;
      counts[name] = (counts[name] ?? 0) + 1;
    }
    return counts.entries
        .map((MapEntry<String, int> entry) => WikiCategoryModel(
              id: entry.key.toLowerCase().replaceAll(' ', '-'),
              name: entry.key,
              pageCount: entry.value,
            ))
        .toList();
  }

  Future<void> _openPage(WikiPageModel page) async {
    setState(() {
      _selectedPage = page;
      _missingSlug = null;
      _slugLoadError = null;
      _pendingSlug = null;
      _comments = <WikiCommentModel>[];
    });

    if (_isOffline) {
      await _loadCachedArticle(page);
      return;
    }

    try {
      final dynamic res =
          await ApiClient.instance.get(ApiEndpoints.wikiPage(page.slug));
      if (res is Map<String, dynamic>) {
        await WikiOfflineCache.saveArticle(page.slug, res);
        if (mounted) {
          setState(() {
            _selectedPage = WikiPageModel.fromJson(res);
          });
        }
      }
    } catch (_) {
      await _loadCachedArticle(page);
      return;
    }

    await _fetchComments(page.slug);
  }

  Future<void> _loadCachedArticle(WikiPageModel fallback) async {
    final Map<String, dynamic>? cached =
        WikiOfflineCache.loadArticle(fallback.slug);
    if (cached != null && mounted) {
      setState(() {
        _selectedPage = WikiPageModel.fromJson(cached);
      });
    }
  }

  Future<void> _fetchComments(String pageSlug) async {
    if (_isOffline) return;
    setState(() => _isLoadingComments = true);
    try {
      final dynamic res =
          await ApiClient.instance.get(ApiEndpoints.wikiComments(pageSlug));
      if (res is List<dynamic> && mounted) {
        setState(() {
          _comments = sortByDateDesc<WikiCommentModel>(
            res
                .whereType<Map<String, dynamic>>()
                .map((c) => WikiCommentModel.fromJson(c)),
            date: (WikiCommentModel c) => c.createdAt,
            id: (WikiCommentModel c) => c.id,
          );
          _isLoadingComments = false;
        });
        return;
      }
    } catch (_) {}
    if (mounted) {
      setState(() => _isLoadingComments = false);
    }
  }

  Future<void> _postComment() async {
    if (_blockedOffline()) return;
    if (_selectedPage == null) return;
    final String text = _commentController.text.trim();
    if (text.isEmpty) return;

    try {
      await ApiClient.instance.post(
        ApiEndpoints.wikiComments(_selectedPage!.slug),
        body: <String, dynamic>{'content': text},
      );
      _commentController.clear();
      await _fetchComments(_selectedPage!.slug);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Comment posted.')),
        );
      }
    } catch (e) {
          debugPrint(e.toString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to post comment. Try again.')),
        );
      }
    }
  }

  Future<void> _deleteComment(String commentId) async {
    if (_blockedOffline()) return;
    if (_selectedPage == null) return;
    final bool confirmed = await showDestructiveConfirm(
      context,
      title: 'Delete comment',
      message: 'Delete this comment? This cannot be undone.',
      confirmLabel: 'Delete',
    );
    if (!confirmed || !mounted) return;
    try {
      await ApiClient.instance
          .delete(ApiEndpoints.wikiDeleteComment(commentId));
      await _fetchComments(_selectedPage!.slug);
    } catch (_) {}
  }

  Future<void> _verifyGuide(WikiPageModel page) async {
    if (_blockedOffline()) return;
    try {
      await ApiClient.instance.post(ApiEndpoints.wikiPageVerify(page.slug),
          body: <String, dynamic>{});
      await _openPage(page);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Guide marked as up to date.')));
      }
    } catch (_) {}
  }

  Future<void> _toggleLock(WikiPageModel page) async {
    if (_blockedOffline()) return;
    try {
      await ApiClient.instance.post(
        ApiEndpoints.wikiPageLock(page.slug),
        body: <String, dynamic>{'locked': !page.locked},
      );
      await _openPage(page);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(
            content: Text(page.locked ? 'Guide unlocked' : 'Guide locked')));
      }
    } catch (_) {}
  }

  Future<void> _togglePin(WikiPageModel page) async {
    if (_blockedOffline()) return;
    try {
      await ApiClient.instance.post(
        ApiEndpoints.wikiPagePin(page.slug),
        body: <String, dynamic>{'pinned': !page.isPinned},
      );
      await _openPage(page);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(
            content: Text(page.isPinned ? 'Guide unpinned' : 'Guide pinned')));
      }
    } catch (_) {}
  }

  Future<void> _toggleLike(WikiPageModel page) async {
    if (_blockedOffline()) return;
    try {
      await ApiClient.instance.post(
        ApiEndpoints.wikiReactions(page.slug),
        body: <String, String>{'reaction': 'like'},
      );
      await _openPage(page);
    } catch (_) {}
  }

  Future<void> _togglePublishStatus(WikiPageModel page) async {
    if (_blockedOffline()) return;
    final String targetId = page.id.isNotEmpty ? page.id : page.slug;
    final String nextStatus =
        page.status == 'published' ? 'draft' : 'published';
    try {
      await ApiClient.instance.post(
        ApiEndpoints.wikiPageStatus(targetId),
        body: <String, dynamic>{'status': nextStatus},
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
              content:
                  Text('Guide status changed to ${Formatters.sentence(nextStatus)}')),
        );
      }
      await _fetchWikiData();
      if (_selectedPage?.slug == page.slug) {
        await _openPage(page);
      }
    } catch (e) {
          debugPrint(e.toString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to update guide status. Try again.')),
        );
      }
    }
  }

  Future<void> _confirmDeleteGuide(WikiPageModel page) async {
    if (_blockedOffline()) return;
    final bool? confirm = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: Theme.of(ctx).brightness == Brightness.dark
            ? AppColors.darkBackground
            : AppColors.lightSurface,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: BorderSide(
            color: Theme.of(ctx).brightness == Brightness.dark
                ? AppColors.crimson
                : AppColors.dangerOnLight,
          ),
        ),
        title: Row(
          children: [
            Icon(Icons.warning_amber_rounded, color: AppColors.crimson),
            SizedBox(width: 8),
            Text('Delete guide', style: AppTypography.bold),
          ],
        ),
        content: Text(
            'Are you sure you want to permanently delete "${page.title}"?\nThis action cannot be undone.'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: AppColors.crimson),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Delete'),
          ),
        ],
      ),
    );

    if (confirm != true) return;

    final String targetId = page.id.isNotEmpty ? page.id : page.slug;
    try {
      await ApiClient.instance.delete(ApiEndpoints.wikiDeletePage(targetId));
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Guide "${page.title}" deleted')),
        );
      }
      setState(() {
        if (_selectedPage?.slug == page.slug) {
          _selectedPage = null;
        }
      });
      await _fetchWikiData();
    } catch (e) {
          debugPrint(e.toString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to delete guide. Try again.')),
        );
      }
    }
  }

  Future<void> _showAddCategoryDialog(Function(String) onCreated) async {
    if (_blockedOffline()) return;
    final TextEditingController catCtrl = TextEditingController();
    final TextEditingController descCtrl = TextEditingController();
    bool isSubmitting = false;
    String? catError;

    await showDialog(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (context, setSubState) => AlertDialog(
          backgroundColor: Theme.of(context).brightness == Brightness.dark
              ? AppColors.darkBackground
              : AppColors.lightSurface,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
            side: BorderSide(
              color: Theme.of(context).brightness == Brightness.dark
                  ? AppColors.darkBorder
                  : AppColors.lightBorder,
            ),
          ),
          title: const Text('Create new wiki category',
              style: AppTypography.heading16Bold),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (catError != null) ...[
                Text(catError!,
                    style: AppTypography.caption12Crimson),
                const SizedBox(height: 8),
              ],
              AppTextField(
                label: 'Category name *',
                hint: 'e.g. Boss Strategies, Weapon Builds',
                controller: catCtrl,
              ),
              const SizedBox(height: 12),
              AppTextField(
                label: 'Description',
                hint: 'Optional summary of the category',
                controller: descCtrl,
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Cancel'),
            ),
            AppButton(
              label: isSubmitting ? 'Creating...' : 'Create',
              isLoading: isSubmitting,
              onPressed: () async {
                final String name = catCtrl.text.trim();
                if (name.isEmpty) {
                  setSubState(() => catError = 'Name is required');
                  return;
                }
                setSubState(() {
                  isSubmitting = true;
                  catError = null;
                });
                try {
                  await ApiClient.instance.post(
                    ApiEndpoints.wikiCreateCategory,
                    body: <String, dynamic>{
                      'name': name,
                      'description': descCtrl.text.trim(),
                    },
                  );
                  if (context.mounted) Navigator.pop(ctx);
                  await _fetchWikiData();
                  onCreated(name);
                } catch (e) {
                  setSubState(() {
                    catError = 'Error: $e';
                    isSubmitting = false;
                  });
                }
              },
            ),
          ],
        ),
      ),
    );
  }

  void _showArticleEditorDialog({WikiPageModel? editPage}) {
    if (_blockedOffline()) return;
    showDialog(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => WikiBlockEditorDialog(
        editPage: editPage,
        categories: _categories,
        onSaved: _fetchWikiData,
      ),
    );
  }

  Widget _buildArticleListWidget(List<WikiPageModel> filteredPages) {
    return WikiArticleList(
      pages: filteredPages,
      categories: _categories,
      selectedCategory: _selectedCategory,
      selectedPageSlug: _selectedPage?.slug,
      searchController: _searchController,
      isRemoteSearching: _isRemoteSearching,
      onSearchChanged: _onSearchChanged,
      onClearSearch: () {
        _searchController.clear();
        _searchDebounce?.cancel();
        _remoteSearchResults = <WikiPageModel>[];
        setState(() {});
      },
      onCategorySelected: (name) =>
          setState(() => _selectedCategory = name),
      onAddCategory: () => _showAddCategoryDialog(
          (newCat) => setState(() => _selectedCategory = newCat)),
      onOpenPage: _openPage,
      onAuthor: () => _showArticleEditorDialog(),
      isOffline: _isOffline,
    );
  }

  Widget _buildArticleDetailWidget(WikiPageModel page,
      {required bool showBackButton}) {
    return WikiArticleDetail(
      page: page,
      showBackButton: showBackButton,
      bookmarkedSlugs: _bookmarkedSlugs,
      comments: _comments,
      isLoadingComments: _isLoadingComments,
      commentController: _commentController,
      pages: _pages,
      onBack: () => setState(() => _selectedPage = null),
      onToggleLike: _toggleLike,
      onToggleBookmark: _toggleBookmark,
      onSuggestEdit: _suggestEdit,
      onVerify: _verifyGuide,
      onTogglePin: _togglePin,
      onToggleLock: _toggleLock,
      onTogglePublish: _togglePublishStatus,
      onDeleteGuide: _confirmDeleteGuide,
      onEdit: (page) => _showArticleEditorDialog(editPage: page),
      onOpenPage: _openPage,
      onPostComment: _postComment,
      onDeleteComment: _deleteComment,
      onRefreshWiki: _fetchWikiData,
      isOffline: _isOffline,
    );
  }

  @override
  Widget build(BuildContext context) {
    if (_isLoading) {
      return const Center(
        child: Padding(
          padding: EdgeInsets.all(32.0),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              SkeletonLoader(width: double.infinity, height: 28),
              SizedBox(height: 16),
              SkeletonLoader(width: double.infinity, height: 16),
              SizedBox(height: 12),
              SkeletonLoader(width: double.infinity, height: 16),
            ],
          ),
        ),
      );
    }

    if (_slugLoadError != null) {
      return AppErrorState(
        title: 'Could not load guide',
        message: _slugLoadError!,
        onRetry: () {
          final String slug = _pendingSlug ?? _resolvedSlug ?? '';
          if (slug.isNotEmpty) _resolveSlugFromServer(slug);
        },
      );
    }

    if (_missingSlug != null) {
      return EmptyState(
        icon: Icons.search_off,
        title: 'Guide not found',
        message: 'No guide with that link exists. It may have been moved or deleted.',
        actionLabel: 'Back to list',
        onAction: () => setState(() => _missingSlug = null),
      );
    }

    if (_errorMessage != null && _pages.isEmpty) {
      return AppErrorState(
        title: 'Could not load wiki',
        message: _errorMessage!,
        onRetry: _fetchWikiData,
      );
    }

    // Two-pane (list + detail) needs room for the 360px list plus a comfortable
    // article column. Below this width, show a single pane even when the shell
    // is already in its desktop rail layout.
    final bool isCompact = MediaQuery.sizeOf(context).width < _twoPaneWidth;
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final Color accent = isDark ? AppColors.goldLight : AppColors.goldOnLight;

    final String query = _searchController.text.toLowerCase();
    final List<WikiPageModel> filteredPages = filterWikiPages(
      pages: _pages,
      remoteSearchResults: _remoteSearchResults,
      selectedCategory: _selectedCategory,
      query: query,
    );

    Widget content;
    if (isCompact) {

      if (_selectedPage != null) {
        content = _buildArticleDetailWidget(_selectedPage!,
            showBackButton: true);
      } else {
        content = _buildArticleListWidget(filteredPages);
      }
    } else {

      content = Row(
        children: [

          SizedBox(
            width: 360,
            child: _buildArticleListWidget(filteredPages),
          ),
          const VerticalDivider(width: 1),


          Expanded(
            child: _selectedPage != null
                ? _buildArticleDetailWidget(_selectedPage!,
                    showBackButton: false)
                : const EmptyState(
                    icon: Icons.menu_book,
                    title: 'Select a guide',
                    message: 'Pick a guide from the list.',
                  ),
          ),
        ],
      );
    }

    final bool phoneGuideOpen =
        isCompact && _selectedPage != null;

    Widget wrapWithBackHandling(Widget child) {
      if (!phoneGuideOpen) return child;
      return PopScope(
        canPop: false,
        onPopInvokedWithResult: (bool didPop, Object? result) {
          if (!didPop) setState(() => _selectedPage = null);
        },
        child: child,
      );
    }

    if (_isOffline) {
      final String savedTime =
          WikiOfflineCache.formatSavedTime(_offlineSavedAt);
      return wrapWithBackHandling(Column(
        children: [
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
            color: AppColors.gold.withValues(alpha: 0.12),
            child: Row(
              children: [
                Icon(Icons.cloud_off, size: 15, color: accent),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    'You are reading a saved copy. Editing is paused until you reconnect.'
                    '${savedTime.isEmpty ? '' : ' Saved copy from $savedTime.'}',
                    style: TextStyle(fontSize: 12, color: accent),
                  ),
                ),
                InkWell(
                  onTap: _fetchWikiData,
                  child: Padding(
                    padding: AppSpacing.h6v2,
                    child: Text(
                      'Sync',
                      style: TextStyle(
                          fontSize: 12,
                          color: accent,
                          fontWeight: FontWeight.bold),
                    ),
                  ),
                ),
              ],
            ),
          ),
          Expanded(child: content),
        ],
      ));
    }

    return wrapWithBackHandling(content);
  }
}
