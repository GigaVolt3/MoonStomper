import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../core/api/api_client.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../models/guild_model.dart';
import '../../state/guild_controller.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/app_error_state.dart';
import '../../widgets/empty_state.dart';
import '../../core/theme/app_typography.dart';

class ServerDiscoveryDialog extends StatefulWidget {
  const ServerDiscoveryDialog({super.key});

  static Future<void> show(BuildContext context) {
    return showDialog<void>(
      context: context,
      barrierDismissible: true,
      builder: (_) => const ServerDiscoveryDialog(),
    );
  }

  @override
  State<ServerDiscoveryDialog> createState() => _ServerDiscoveryDialogState();
}

class _ServerDiscoveryDialogState extends State<ServerDiscoveryDialog> {
  final TextEditingController _searchCtrl = TextEditingController();
  List<Map<String, dynamic>> _allServers = <Map<String, dynamic>>[];
  List<Map<String, dynamic>> _filteredServers = <Map<String, dynamic>>[];
  bool _isLoading = true;
  String? _error;
  String? _processingGuildId;

  @override
  void initState() {
    super.initState();
    _fetchServers();
    _searchCtrl.addListener(_onSearchChanged);
  }

  @override
  void dispose() {
    _searchCtrl.removeListener(_onSearchChanged);
    _searchCtrl.dispose();
    super.dispose();
  }

  void _onSearchChanged() {
    final String query = _searchCtrl.text.trim().toLowerCase();
    setState(() {
      if (query.isEmpty) {
        _filteredServers = List<Map<String, dynamic>>.from(_allServers);
      } else {
        _filteredServers = _allServers.where((s) {
          final String name = s['name']?.toString().toLowerCase() ?? '';
          return name.contains(query);
        }).toList();
      }
    });
  }

  Future<void> _fetchServers() async {
    setState(() {
      _isLoading = true;
      _error = null;
    });
    try {
      final dynamic res = await ApiClient.instance.get('/api/servers/discover', useCache: false);
      if (res is Map<String, dynamic> && res['servers'] is List<dynamic> && mounted) {
        final List<Map<String, dynamic>> list = (res['servers'] as List<dynamic>)
            .whereType<Map<String, dynamic>>()
            .toList();
        setState(() {
          _allServers = list;
          _filteredServers = List<Map<String, dynamic>>.from(list);
          _isLoading = false;
        });
      } else {
        if (mounted) {
          setState(() {
            _isLoading = false;
            _error = 'Could not load servers. Try again.';
          });
        }
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _isLoading = false;
          _error = e is ApiException ? e.message : 'Could not load servers. Try again.';
        });
      }
    }
  }

  Future<void> _handleJoinRequest(Map<String, dynamic> server) async {
    final String guildId = server['id']?.toString() ?? '';
    final String serverName = server['name']?.toString() ?? 'Server';
    final dynamic policyRaw = server['joiningPolicy'];
    final String policyType = policyRaw is Map
        ? (policyRaw['policy']?.toString() ?? 'request_to_join')
        : (policyRaw?.toString() ?? 'request_to_join');

    String reason = '';

    if (policyType == 'request_to_join') {
      final String? userNote = await showDialog<String>(
        context: context,
        builder: (ctx) {
          final TextEditingController noteCtrl = TextEditingController();
          return AlertDialog(
            backgroundColor: AppColors.surface,
            title: Text('Request to Join $serverName', style: AppTypography.bold),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'This server requires administrator approval. Please provide your In-Game Name (IGN) or why you would like to join.',
                  style: AppTypography.body13Secondary,
                ),
                const SizedBox(height: 14),
                TextField(
                  controller: noteCtrl,
                  maxLines: 3,
                  decoration: const InputDecoration(
                    hintText: 'e.g. IGN: MoonWalker, interested in guild raid events.',
                    border: OutlineInputBorder(),
                  ),
                ),
              ],
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.of(ctx).pop(null),
                child: Text('Cancel', style: AppTypography.mutedText),
              ),
              AppButton(
                label: 'Submit Request',
                variant: AppButtonVariant.primary,
                onPressed: () => Navigator.of(ctx).pop(noteCtrl.text.trim()),
              ),
            ],
          );
        },
      );

      if (userNote == null) return;
      reason = userNote;
    }

    setState(() => _processingGuildId = guildId);

    try {
      final dynamic res = await ApiClient.instance.post(
        '/api/servers/$guildId/join-request',
        body: <String, dynamic>{'reason': reason},
      );

      if (res is Map<String, dynamic> && res['success'] == true) {
        if (mounted) {
          final String status = res['status']?.toString() ?? 'pending';
          if (status == 'approved') {
            final String? invite = res['inviteUrl']?.toString();
            final bool added = res['added'] == true;
            ScaffoldMessenger.of(context).showSnackBar(
              SnackBar(
                content: Text(added
                    ? 'Added to $serverName! You are now a member.'
                    : (invite != null ? 'Approved! Discord invite: $invite' : 'Approved! Check your notifications.')),
              ),
            );
            await GuildController.instance.fetchGuilds();
          } else {
            ScaffoldMessenger.of(context).showSnackBar(
              const SnackBar(content: Text('Membership request submitted. Waiting for guild admin approval.')),
            );
          }
        }
        await _fetchServers();
      } else {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text(res?['error']?.toString() ?? 'Failed to submit join request.')),
          );
        }
      }
    } catch (e) {
          debugPrint(e.toString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Request error. Try again.')),
        );
      }
    } finally {
      if (mounted) setState(() => _processingGuildId = null);
    }
  }

  Future<void> _handleCancelRequest(String requestId) async {
    setState(() => _processingGuildId = requestId);
    try {
      final dynamic res = await ApiClient.instance.post(
        '/api/servers/requests/$requestId/cancel',
        body: <String, dynamic>{},
      );
      if (res is Map<String, dynamic> && res['success'] == true) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Join request cancelled.')),
          );
        }
        await _fetchServers();
      }
    } catch (e) {
          debugPrint(e.toString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to cancel request. Try again.')),
        );
      }
    } finally {
      if (mounted) setState(() => _processingGuildId = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Dialog(
      backgroundColor: AppColors.surface,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      insetPadding: const EdgeInsets.symmetric(horizontal: 24, vertical: 32),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 720, maxHeight: 680),
        child: Padding(
          padding: AppSpacing.all24,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [

              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Row(
                    children: [
                      Icon(Icons.explore, color: AppColors.gold, size: 24),
                      SizedBox(width: 10),
                      Text('Discover Servers', style: TextStyle(fontSize: 20, fontWeight: FontWeight.w700)),
                    ],
                  ),
                  IconButton(
                    icon: Icon(Icons.close, color: AppColors.textMuted),
                    onPressed: () => Navigator.of(context).pop(),
                  ),
                ],
              ),
              const SizedBox(height: 6),
              Text(
                'Browse Discord servers powered by MoonStomper bot. Request membership or join active communities.',
                style: AppTypography.body13Secondary,
              ),
              const SizedBox(height: 16),


              TextField(
                controller: _searchCtrl,
                decoration: InputDecoration(
                  hintText: 'Search servers by name...',
                  prefixIcon: Icon(Icons.search, color: AppColors.gold, size: 20),
                  suffixIcon: _searchCtrl.text.isNotEmpty
                      ? IconButton(
                          icon: const Icon(Icons.clear, size: 18),
                          onPressed: () => _searchCtrl.clear(),
                        )
                      : null,
                  filled: true,
                  fillColor: AppColors.card,
                  border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(10),
                    borderSide: BorderSide.none,
                  ),
                  contentPadding: AppSpacing.h16v12,
                ),
              ),
              const SizedBox(height: 16),


              Expanded(
                child: _isLoading
                    ? const Center(child: CircularProgressIndicator())
                    : _error != null
                        ? AppErrorState(
                            title: 'Could not load servers',
                            message: _error!,
                            onRetry: _fetchServers,
                          )
                        : _filteredServers.isEmpty
                        ? const EmptyState(
                            icon: Icons.search_off,
                            title: 'No Servers Found',
                            message: 'No Discord servers matched your search query.',
                          )
                        : ListView.separated(
                            itemCount: _filteredServers.length,
                            separatorBuilder: (_, __) => const SizedBox(height: 10),
                            itemBuilder: (context, idx) {
                              final Map<String, dynamic> s = _filteredServers[idx];
                              final String guildId = s['id']?.toString() ?? '';
                              final String name = s['name']?.toString() ?? 'Server';
                              final String? icon = s['icon']?.toString();
                              final int memberCount = s['memberCount'] is int ? s['memberCount'] as int : 0;
                              final Map<String, dynamic>? myRequest =
                                  (s['myRequest'] as Map<String, dynamic>?) ??
                                      (s['myRequest'] is Map
                                          ? (s['myRequest'] as Map).cast<String, dynamic>()
                                          : null);
                              final String userStatus = s['userStatus']?.toString() ??
                                  (s['hasJoined'] == true
                                      ? 'member'
                                      : (myRequest?['status']?.toString() ?? 'none'));
                              final String? requestId = s['requestId']?.toString() ??
                                  myRequest?['id']?.toString();
                              final String? inviteUrl = myRequest?['inviteUrl']?.toString();

                              final dynamic policyRaw = s['joiningPolicy'];
                              final String policyType = policyRaw is Map
                                  ? (policyRaw['policy']?.toString() ?? 'request_to_join')
                                  : (policyRaw?.toString() ?? 'request_to_join');

                              final bool isProcessing = _processingGuildId == guildId ||
                                  (_processingGuildId != null && _processingGuildId == requestId);

                              return AppCard(
                                child: LayoutBuilder(
                                  builder: (context, cardConstraints) {
                                    final bool isNarrowCard = cardConstraints.maxWidth < 460;

                                    final Widget avatarWidget = Container(
                                      width: 48,
                                      height: 48,
                                      decoration: BoxDecoration(
                                        borderRadius: BorderRadius.circular(12),
                                        color: AppColors.goldGlow,
                                      ),
                                      child: ClipRRect(
                                        borderRadius: BorderRadius.circular(12),
                                        child: icon != null && icon.isNotEmpty
                                            ? Image.network(
                                                icon,
                                                fit: BoxFit.cover,
                                                errorBuilder: (_, __, ___) => Center(
                                                  child: Text(
                                                    name.isNotEmpty ? name[0].toUpperCase() : 'S',
                                                    style: AppTypography.heading18Bold,
                                                  ),
                                                ),
                                              )
                                            : Center(
                                                child: Text(
                                                  name.isNotEmpty ? name[0].toUpperCase() : 'S',
                                                  style: AppTypography.heading18Bold,
                                                ),
                                              ),
                                      ),
                                    );

                                    final Widget detailsWidget = Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Wrap(
                                          spacing: 8,
                                          runSpacing: 4,
                                          crossAxisAlignment: WrapCrossAlignment.center,
                                          children: [
                                            Text(
                                              name,
                                              style: AppTypography.heading15Bold,
                                              overflow: TextOverflow.ellipsis,
                                            ),
                                            if (userStatus == 'member')
                                              const AppBadge(label: 'Member', variant: AppBadgeVariant.jade)
                                            else if (userStatus == 'pending')
                                              const AppBadge(label: 'Request pending', variant: AppBadgeVariant.gold)
                                            else if (userStatus == 'approved')
                                              const AppBadge(label: 'Approved', variant: AppBadgeVariant.jade)
                                            else if (policyType == 'allow_automatically')
                                              const AppBadge(label: 'Open join', variant: AppBadgeVariant.azure)
                                            else if (policyType == 'disable_joining')
                                              const AppBadge(label: 'Closed', variant: AppBadgeVariant.crimson)
                                            else
                                              const AppBadge(label: 'Request to join', variant: AppBadgeVariant.gold),
                                          ],
                                        ),
                                        const SizedBox(height: 4),
                                        Text(
                                          '$memberCount members • Bot active',
                                          style: AppTypography.caption12Muted,
                                        ),
                                      ],
                                    );

                                    Widget actionButtonWidget;
                                    if (userStatus == 'member') {
                                      actionButtonWidget = AppButton(
                                        label: 'Joined',
                                        icon: Icons.check,
                                        variant: AppButtonVariant.outline,
                                        onPressed: () {
                                          final GuildModel? gm = GuildController.instance.guilds
                                              .cast<GuildModel?>()
                                              .firstWhere((g) => g?.id == guildId, orElse: () => null);
                                          if (gm != null) {
                                            GuildController.instance.selectGuild(gm);
                                          }
                                          Navigator.of(context).pop();
                                        },
                                      );
                                    } else if (userStatus == 'pending') {
                                      actionButtonWidget = AppButton(
                                        label: 'Cancel Request',
                                        icon: Icons.cancel_outlined,
                                        variant: AppButtonVariant.outline,
                                        isLoading: isProcessing,
                                        onPressed: requestId != null ? () => _handleCancelRequest(requestId) : null,
                                      );
                                    } else if (userStatus == 'approved' && inviteUrl != null) {
                                      actionButtonWidget = AppButton(
                                        label: 'Open Invite',
                                        icon: Icons.open_in_new,
                                        variant: AppButtonVariant.primary,
                                        onPressed: () =>
                                            launchUrl(Uri.parse(inviteUrl)),
                                      );
                                    } else if (policyType == 'disable_joining') {
                                      actionButtonWidget = const AppButton(
                                        label: 'Closed',
                                        variant: AppButtonVariant.outline,
                                        onPressed: null,
                                      );
                                    } else if (policyType == 'allow_automatically') {
                                      actionButtonWidget = AppButton(
                                        label: 'Join Server',
                                        icon: Icons.login,
                                        variant: AppButtonVariant.primary,
                                        isLoading: isProcessing,
                                        onPressed: () => _handleJoinRequest(s),
                                      );
                                    } else {
                                      actionButtonWidget = AppButton(
                                        label: 'Request to Join',
                                        icon: Icons.how_to_reg,
                                        variant: AppButtonVariant.primary,
                                        isLoading: isProcessing,
                                        onPressed: () => _handleJoinRequest(s),
                                      );
                                    }

                                    if (isNarrowCard) {
                                      return Column(
                                        crossAxisAlignment: CrossAxisAlignment.stretch,
                                        children: [
                                          Row(
                                            children: [
                                              avatarWidget,
                                              const SizedBox(width: 14),
                                              Expanded(child: detailsWidget),
                                            ],
                                          ),
                                          const SizedBox(height: 12),
                                          actionButtonWidget,
                                        ],
                                      );
                                    }

                                    return Row(
                                      children: [
                                        avatarWidget,
                                        const SizedBox(width: 14),
                                        Expanded(child: detailsWidget),
                                        const SizedBox(width: 12),
                                        actionButtonWidget,
                                      ],
                                    );
                                  },
                                ),
                              );
                            },
                          ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
