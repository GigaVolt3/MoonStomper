import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/theme/app_typography.dart';
import '../../models/profile_model.dart';
import '../../models/wiki_model.dart';
import '../../widgets/app_error_state.dart';
import '../../widgets/empty_state.dart';
import '../profile/wuxia_nameplate_card.dart';
import '../wiki/wiki_discovery.dart';

/// SH5 global search: one field over wiki guides and players (A13: the
/// player card is reachable from the results). Debounced at 300 ms with
/// server results capped at 5 per section. Replaces the players-only
/// screen at `/home/search`; the legacy `/search` path still redirects
/// here.
class GlobalSearchScreen extends StatefulWidget {
  const GlobalSearchScreen({super.key});

  @override
  State<GlobalSearchScreen> createState() => _GlobalSearchScreenState();
}

class _GlobalSearchScreenState extends State<GlobalSearchScreen> {
  final TextEditingController _queryController = TextEditingController();
  List<WikiPageModel> _wikiResults = <WikiPageModel>[];
  List<ProfileModel> _playerResults = <ProfileModel>[];
  bool _isSearching = false;
  bool _hasSearched = false;
  bool _hasError = false;
  Timer? _debounceTimer;
  int _searchSeq = 0;

  @override
  void dispose() {
    _debounceTimer?.cancel();
    _queryController.dispose();
    super.dispose();
  }

  void _onSearchChanged(String text) {
    _debounceTimer?.cancel();
    final String term = text.trim();
    if (term.length < 2) {
      _searchSeq++;
      setState(() {
        _wikiResults = <WikiPageModel>[];
        _playerResults = <ProfileModel>[];
        _isSearching = false;
        _hasSearched = false;
        _hasError = false;
      });
      return;
    }
    _debounceTimer = Timer(const Duration(milliseconds: 300), () {
      _performSearch(term);
    });
  }

  Future<List<WikiPageModel>?> _searchWiki(String term) async {
    try {
      final dynamic res = await ApiClient.instance.get(
        ApiEndpoints.wikiSearch,
        queryParams: <String, String>{'q': term},
      );
      return WikiDiscovery.parseSearch(res).take(5).toList();
    } catch (_) {
      return null;
    }
  }

  Future<List<ProfileModel>?> _searchPlayers(String term) async {
    try {
      final dynamic res = await ApiClient.instance.get(
        ApiEndpoints.playerSearch,
        queryParams: <String, String>{'q': term, 'limit': '8'},
      );
      List<dynamic>? rawList;
      if (res is Map<String, dynamic> && res['results'] is List<dynamic>) {
        rawList = res['results'] as List<dynamic>;
      } else if (res is List<dynamic>) {
        rawList = res;
      }
      if (rawList == null) return <ProfileModel>[];
      return rawList
          .whereType<Map<String, dynamic>>()
          .map(ProfileModel.fromJson)
          .take(5)
          .toList();
    } catch (_) {
      return null;
    }
  }

  Future<void> _performSearch(String term) async {
    final int seq = ++_searchSeq;
    setState(() {
      _isSearching = true;
      _hasSearched = true;
      _hasError = false;
    });
    final List<dynamic> results = await Future.wait<dynamic>([
      _searchWiki(term),
      _searchPlayers(term),
    ]);
    if (!mounted || seq != _searchSeq) return;
    final List<WikiPageModel>? wiki = results[0] as List<WikiPageModel>?;
    final List<ProfileModel>? players = results[1] as List<ProfileModel>?;
    setState(() {
      _wikiResults = wiki ?? <WikiPageModel>[];
      _playerResults = players ?? <ProfileModel>[];
      _isSearching = false;
      _hasError = (wiki == null || players == null) &&
          _wikiResults.isEmpty &&
          _playerResults.isEmpty;
    });
  }

  void _openWikiPage(WikiPageModel page) {
    if (page.slug.isEmpty) return;
    context.go('/wiki?page=${Uri.encodeComponent(page.slug)}');
  }

  void _showPlayerDetails(ProfileModel player) {
    showDialog(
      context: context,
      builder: (ctx) => Dialog(
        backgroundColor: Colors.transparent,
        insetPadding: const EdgeInsets.symmetric(horizontal: 24, vertical: 32),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 840),
          child: SingleChildScrollView(
            child: Stack(
              children: [
                WuxiaNameplateCard(
                  profile: player,
                  username: player.discordUsername.isNotEmpty
                      ? player.discordUsername
                      : player.gameUsername,
                  isSelf: false,
                ),
                Positioned(
                  top: 12,
                  right: 12,
                  child: IconButton(
                    icon: Icon(Icons.close, color: AppColors.textSecondary),
                    style: IconButton.styleFrom(backgroundColor: AppColors.surface),
                    onPressed: () => Navigator.pop(ctx),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _sectionHeader(String label) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(4, 20, 4, 8),
      child: Text(
        label,
        style: AppTypography.caption12Secondary.copyWith(
          fontWeight: FontWeight.w700,
          letterSpacing: 0.8,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final bool hasResults = _wikiResults.isNotEmpty || _playerResults.isNotEmpty;
    return SingleChildScrollView(
      padding: AppSpacing.all24,
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 900),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              TextField(
                controller: _queryController,
                decoration: const InputDecoration(
                  labelText: 'Search guides and players',
                  hintText: 'Try a guide title, boss, weapon or player name',
                  prefixIcon: Icon(Icons.search),
                  isDense: true,
                  contentPadding: AppSpacing.h16v12,
                ),
                onChanged: _onSearchChanged,
                onSubmitted: (value) => _performSearch(value.trim()),
              ),
              if (_isSearching) ...[
                const SizedBox(height: 24),
                const Center(child: CircularProgressIndicator()),
              ] else if (_hasError) ...[
                const SizedBox(height: 24),
                AppErrorState(
                  title: 'Search failed',
                  message: 'Could not reach the server. Check your connection and try again.',
                  onRetry: () => _performSearch(_queryController.text.trim()),
                ),
              ] else if (_hasSearched && !hasResults) ...[
                const SizedBox(height: 24),
                EmptyState(
                  icon: Icons.search_off,
                  title: 'No results',
                  message:
                      'No guides or players match "${_queryController.text.trim()}". Check the spelling, or try fewer letters.',
                ),
              ] else if (!hasResults) ...[
                const SizedBox(height: 24),
                const EmptyState(
                  icon: Icons.search,
                  title: 'Search guides and players',
                  message: 'Type at least 2 letters. Tap a player to view their card.',
                ),
              ] else ...[
                if (_wikiResults.isNotEmpty) ...[
                  _sectionHeader('Wiki guides'),
                  for (final WikiPageModel page in _wikiResults)
                    ListTile(
                      leading: const Icon(Icons.menu_book_outlined),
                      title: Text(page.title.isNotEmpty ? page.title : page.slug),
                      subtitle: Text(
                        [page.category, page.summary]
                            .where((String s) => s.isNotEmpty)
                            .join(' · '),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                      trailing: const Icon(Icons.chevron_right),
                      onTap: () => _openWikiPage(page),
                    ),
                ],
                if (_playerResults.isNotEmpty) ...[
                  _sectionHeader('Players'),
                  for (final ProfileModel player in _playerResults)
                    ListTile(
                      leading: const CircleAvatar(child: Icon(Icons.person)),
                      title: Text(player.gameUsername.isNotEmpty
                          ? player.gameUsername
                          : player.discordUsername),
                      subtitle: Text(
                        [
                          if (player.discordUsername.isNotEmpty)
                            '@${player.discordUsername}',
                          if (player.sect.isNotEmpty) player.sect,
                        ].join(' · '),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                      trailing: const Icon(Icons.chevron_right),
                      onTap: () => _showPlayerDetails(player),
                    ),
                ],
              ],
            ],
          ),
        ),
      ),
    );
  }
}
