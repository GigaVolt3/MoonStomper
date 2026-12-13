import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/api/api_client.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/theme/app_typography.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/app_overlay.dart';
import '../../widgets/empty_state.dart';
import '../../widgets/skeleton_loader.dart';

/// M3/A11: Me > Invitations. Partner and disciple invites are shared with
/// the Discord DM buttons through /api/invitations; guild join approvals
/// reuse the existing join-request endpoints.
class InvitationsScreen extends StatefulWidget {
  const InvitationsScreen({super.key});

  @override
  State<InvitationsScreen> createState() => _InvitationsScreenState();
}

class _InvitationsScreenState extends State<InvitationsScreen> {
  bool _loading = true;
  bool _failed = false;
  Map<String, dynamic> _data = <String, dynamic>{};
  final Set<String> _busy = <String>{};

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _failed = false;
    });
    try {
      final dynamic res =
          await ApiClient.instance.get('/api/invitations', useCache: false);
      if (res is! Map || res['success'] == false) {
        if (mounted) {
          setState(() {
            _loading = false;
            _failed = true;
          });
        }
        return;
      }
      if (!mounted) return;
      setState(() {
        _data = Map<String, dynamic>.from(res);
        _loading = false;
      });
    } catch (_) {
      if (mounted) {
        setState(() {
          _loading = false;
          _failed = true;
        });
      }
    }
  }

  List<Map<String, dynamic>> _list(String key) {
    final dynamic raw = _data[key];
    if (raw is! List) return <Map<String, dynamic>>[];
    return raw
        .whereType<Map>()
        .map((Map e) => Map<String, dynamic>.from(e))
        .toList();
  }

  List<Map<String, dynamic>> _join(String key) {
    final dynamic raw = _data['joinRequests'];
    if (raw is! Map) return <Map<String, dynamic>>[];
    final dynamic rows = raw[key];
    if (rows is! List) return <Map<String, dynamic>>[];
    return rows
        .whereType<Map>()
        .map((Map e) => Map<String, dynamic>.from(e))
        .toList();
  }

  Map<String, dynamic> _counts() {
    final dynamic raw = _data['counts'];
    return raw is Map ? Map<String, dynamic>.from(raw) : <String, dynamic>{};
  }

  String _name(Map<String, dynamic>? who) {
    if (who == null) return 'Member';
    return who['name']?.toString() ?? 'Member';
  }

  String _daysLeft(dynamic timestamp) {
    final int ms = int.tryParse(timestamp?.toString() ?? '') ?? 0;
    if (ms <= 0) return 'Expired';
    final int remaining = ms - DateTime.now().millisecondsSinceEpoch;
    if (remaining <= 0) return 'Expired';
    final int days = (remaining / Duration.millisecondsPerDay).ceil();
    return days <= 1 ? 'Expires today' : 'Expires in $days days';
  }

  String _initials(String name) {
    final String clean = name.trim();
    if (clean.isEmpty) return '?';
    final List<String> parts = clean.split(RegExp(r'\s+'));
    if (parts.length >= 2) {
      return '${parts.first[0]}${parts[1][0]}'.toUpperCase();
    }
    return clean.substring(0, clean.length > 1 ? 2 : 1).toUpperCase();
  }

  Future<bool> _post(String path, String successMessage,
      {Map<String, dynamic>? body}) async {
    if (!mounted) return false;
    setState(() => _busy.add(path));
    try {
      final dynamic res = await ApiClient.instance
          .post(path, body: body ?? <String, dynamic>{});
      if (!mounted) return false;
      if (res is Map && (res['success'] == true || res['status'] != null)) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
              content: Text(successMessage), backgroundColor: AppColors.jade),
        );
        await _load();
        return true;
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(res is Map
              ? (res['error']?.toString() ?? 'That action did not complete.')
              : 'That action did not complete.'),
          backgroundColor: AppColors.crimson,
        ),
      );
      return false;
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
              content: Text('Could not reach the server.'),
              backgroundColor: AppColors.crimson),
        );
      }
      return false;
    } finally {
      if (mounted) setState(() => _busy.remove(path));
    }
  }

  Future<void> _accept(Map<String, dynamic> invite) async {
    final String id = invite['id']?.toString() ?? '';
    final String type = invite['type']?.toString() ?? '';
    final String name = _name(invite['inviter'] is Map
        ? Map<String, dynamic>.from(invite['inviter'] as Map)
        : null);
    final bool? ok = await showAppOverlay<bool>(
      context,
      title: type == 'partner'
          ? 'Accept partner invite from $name'
          : 'Accept disciple invite from $name',
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          Text('This links your profile cards with $name.',
              style: AppTypography.body13Secondary),
          const SizedBox(height: 8),
          Text(
              'Either of you can remove the link later from Profile. It does not change your guild or rewards.',
              style: AppTypography.caption12Muted),
          const SizedBox(height: 16),
          AppButton(
            label: 'Accept invite',
            onPressed: () => Navigator.of(context).pop(true),
          ),
          const SizedBox(height: 8),
          AppButton(
            label: 'Not yet',
            variant: AppButtonVariant.ghost,
            onPressed: () => Navigator.of(context).pop(false),
          ),
        ],
      ),
    );
    if (ok != true) return;
    await _post('/api/invitations/$id/accept', 'Invitation accepted.');
  }

  Future<void> _rejectJoin(Map<String, dynamic> request) async {
    final String name = request['userName']?.toString() ?? 'this player';
    final TextEditingController controller = TextEditingController();
    String? reason = await showAppOverlay<String>(
      context,
      title: 'Decline $name',
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          Text(
              'Tell $name why, or leave it blank. The reason is sent with the decision.',
              style: AppTypography.body13Secondary),
          const SizedBox(height: 12),
          TextField(
            controller: controller,
            maxLength: 200,
            minLines: 2,
            maxLines: 4,
            decoration: const InputDecoration(
              labelText: 'Reason (optional)',
              hintText: 'Roster is full this week',
            ),
          ),
          const SizedBox(height: 12),
          AppButton(
            label: 'Decline request',
            variant: AppButtonVariant.danger,
            onPressed: () => Navigator.of(context).pop(controller.text.trim()),
          ),
          const SizedBox(height: 8),
          AppButton(
            label: 'Keep pending',
            variant: AppButtonVariant.ghost,
            onPressed: () => Navigator.of(context).pop(null),
          ),
        ],
      ),
    );
    controller.dispose();
    if (reason == null) return;
    final String id = request['id']?.toString() ?? '';
    final String guildId = request['guildId']?.toString() ?? '';
    await _post(
      '/api/guild/$guildId/join-requests/$id/reject',
      'Join request declined.',
      body: <String, dynamic>{
        'reason': reason.isEmpty ? 'Declined by administrator' : reason
      },
    );
  }

  Widget _header() {
    final int waiting = int.tryParse(_counts()['total']?.toString() ?? '') ?? 0;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Row(
          children: <Widget>[
            const Expanded(
              child: Text('Invitations',
                  style: TextStyle(fontSize: 24, fontWeight: FontWeight.w700)),
            ),
            AppBadge(
              label: waiting > 0 ? '$waiting waiting' : 'All caught up',
              variant: waiting > 0
                  ? AppBadgeVariant.danger
                  : AppBadgeVariant.success,
            ),
          ],
        ),
        const SizedBox(height: 4),
        Text('Partner, disciple and guild invites waiting for your answer.',
            style: AppTypography.body13Secondary),
      ],
    );
  }

  Widget _section(String title, Widget child, {String? note}) {
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text(title, style: AppTypography.heading15Bold),
          if (note != null) ...<Widget>[
            const SizedBox(height: 4),
            Text(note, style: AppTypography.caption12Muted),
          ],
          const SizedBox(height: 8),
          child,
        ],
      ),
    );
  }

  Widget _empty(String title, String message, {String? label, String? route}) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 12),
      child: Column(
        children: <Widget>[
          Icon(Icons.card_giftcard,
              size: 32, color: AppColors.textSecondaryDark),
          const SizedBox(height: 8),
          Text(title, style: const TextStyle(fontWeight: FontWeight.w600)),
          const SizedBox(height: 4),
          Text(message,
              style: AppTypography.caption12Muted, textAlign: TextAlign.center),
          if (label != null && route != null) ...<Widget>[
            const SizedBox(height: 10),
            AppButton(
              label: label,
              variant: AppButtonVariant.secondary,
              onPressed: () => context.go(route),
            ),
          ],
        ],
      ),
    );
  }

  Widget _incomingRow(Map<String, dynamic> invite) {
    final String id = invite['id']?.toString() ?? '';
    final String type = invite['type']?.toString() ?? '';
    final Map<String, dynamic>? inviter = invite['inviter'] is Map
        ? Map<String, dynamic>.from(invite['inviter'] as Map)
        : null;
    final String name = _name(inviter);
    final bool busy = _busy.contains('/api/invitations/$id/accept') ||
        _busy.contains('/api/invitations/$id/decline');
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          CircleAvatar(
            radius: 18,
            backgroundColor: AppColors.darkCardHover,
            child: Text(_initials(name),
                style: const TextStyle(fontSize: 12, color: AppColors.gold)),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Row(
                  children: <Widget>[
                    Expanded(
                      child: Text(
                        type == 'partner'
                            ? 'Partner invite from $name'
                            : 'Disciple invite from $name',
                        style: const TextStyle(fontWeight: FontWeight.w600),
                      ),
                    ),
                    AppBadge(
                      label: type == 'partner' ? 'Partner' : 'Disciple',
                      variant: type == 'partner'
                          ? AppBadgeVariant.gold
                          : AppBadgeVariant.info,
                    ),
                  ],
                ),
                const SizedBox(height: 2),
                Text(
                    '${_daysLeft(invite['expiresAt'])} - Waiting for your answer',
                    style: AppTypography.caption12Muted),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: <Widget>[
                    AppButton(
                      label: 'Accept',
                      isLoading: _busy.contains('/api/invitations/$id/accept'),
                      onPressed: busy ? null : () => _accept(invite),
                    ),
                    AppButton(
                      label: 'Decline',
                      variant: AppButtonVariant.ghost,
                      onPressed: busy
                          ? null
                          : () => _post('/api/invitations/$id/decline',
                              'Invitation declined.'),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _outgoingRow(Map<String, dynamic> invite) {
    final String id = invite['id']?.toString() ?? '';
    final String type = invite['type']?.toString() ?? '';
    final Map<String, dynamic>? invitee = invite['invitee'] is Map
        ? Map<String, dynamic>.from(invite['invitee'] as Map)
        : null;
    final String name = _name(invitee);
    final bool pending = invite['status'] == 'pending';
    final AppBadgeVariant variant = switch (invite['status']) {
      'accepted' => AppBadgeVariant.success,
      'declined' => AppBadgeVariant.muted,
      'cancelled' => AppBadgeVariant.muted,
      'expired' => AppBadgeVariant.warning,
      _ => AppBadgeVariant.warning,
    };
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          CircleAvatar(
            radius: 18,
            backgroundColor: AppColors.darkCardHover,
            child: Text(_initials(name),
                style: const TextStyle(fontSize: 12, color: AppColors.gold)),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text(
                  type == 'partner'
                      ? 'Partner invite sent to $name'
                      : 'Disciple invite sent to $name',
                  style: const TextStyle(fontWeight: FontWeight.w600),
                ),
                const SizedBox(height: 2),
                Text(
                  pending
                      ? '${_daysLeft(invite['expiresAt'])} - No reply yet'
                      : 'Sent earlier',
                  style: AppTypography.caption12Muted,
                ),
                if (pending) ...<Widget>[
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: <Widget>[
                      AppButton(
                        label: 'Resend',
                        variant: AppButtonVariant.ghost,
                        isLoading:
                            _busy.contains('/api/invitations/$id/resend'),
                        onPressed: _busy.contains('/api/invitations/$id/resend')
                            ? null
                            : () => _post('/api/invitations/$id/resend',
                                'Invitation resent.'),
                      ),
                      AppButton(
                        label: 'Cancel',
                        variant: AppButtonVariant.ghost,
                        onPressed: _busy.contains('/api/invitations/$id/cancel')
                            ? null
                            : () => _post('/api/invitations/$id/cancel',
                                'Invitation cancelled.'),
                      ),
                    ],
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(width: 8),
          AppBadge(
              label: (invite['status']?.toString() ?? 'pending').toUpperCase(),
              variant: variant),
        ],
      ),
    );
  }

  Widget _approvalRow(Map<String, dynamic> request) {
    final String id = request['id']?.toString() ?? '';
    final String guildId = request['guildId']?.toString() ?? '';
    final String name = request['userName']?.toString() ?? 'Member';
    final String path = '/api/guild/$guildId/join-requests/$id/approve';
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          CircleAvatar(
            radius: 18,
            backgroundColor: AppColors.darkCardHover,
            child: Text(_initials(name),
                style: const TextStyle(fontSize: 12, color: AppColors.gold)),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text('Join request from $name',
                    style: const TextStyle(fontWeight: FontWeight.w600)),
                const SizedBox(height: 2),
                Text(
                  '${request['guildName'] ?? 'Guild'}${(request['reason']?.toString() ?? '').isNotEmpty ? ' - ${request['reason']}' : ''}',
                  style: AppTypography.caption12Muted,
                ),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: <Widget>[
                    AppButton(
                      label: 'Approve',
                      isLoading: _busy.contains(path),
                      onPressed: _busy.contains(path)
                          ? null
                          : () => _post(path, 'Join request approved.'),
                    ),
                    AppButton(
                      label: 'Decline',
                      variant: AppButtonVariant.ghost,
                      onPressed: () => _rejectJoin(request),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _myRequestRow(Map<String, dynamic> request) {
    final String status = request['status']?.toString() ?? 'pending';
    final AppBadgeVariant variant = switch (status) {
      'approved' => AppBadgeVariant.success,
      'rejected' => AppBadgeVariant.danger,
      'pending' => AppBadgeVariant.warning,
      _ => AppBadgeVariant.muted,
    };
    final String inviteUrl = request['inviteUrl']?.toString() ?? '';
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        children: <Widget>[
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text(request['guildName']?.toString() ?? 'Guild',
                    style: const TextStyle(fontWeight: FontWeight.w600)),
                const SizedBox(height: 2),
                Text(
                  (request['decisionReason']?.toString() ?? '').isNotEmpty
                      ? request['decisionReason'].toString()
                      : 'Guild join request',
                  style: AppTypography.caption12Muted,
                ),
              ],
            ),
          ),
          if (status == 'approved' && inviteUrl.isNotEmpty)
            AppButton(
              label: 'Open invite',
              variant: AppButtonVariant.secondary,
              onPressed: () async {
                final Uri? uri = Uri.tryParse(inviteUrl);
                if (uri == null) return;
                await launchUrl(uri, mode: LaunchMode.externalApplication);
              },
            ),
          const SizedBox(width: 8),
          AppBadge(label: status.toUpperCase(), variant: variant),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) {
      return ListView(
        padding: AppSpacing.all16,
        children: const <Widget>[
          SkeletonLoader(width: 200, height: 24),
          SizedBox(height: 12),
          SkeletonLoader(width: double.infinity, height: 168),
          SizedBox(height: 12),
          SkeletonLoader(width: double.infinity, height: 120),
        ],
      );
    }
    if (_failed) {
      return EmptyState(
        icon: Icons.error_outline,
        title: 'Could not load invitations',
        message: 'The server did not answer. Nothing was accepted or declined.',
        actionLabel: 'Retry',
        onAction: _load,
      );
    }

    final List<Map<String, dynamic>> incoming = _list('incoming')
        .where((Map<String, dynamic> i) => i['status'] == 'pending')
        .toList();
    final List<Map<String, dynamic>> outgoing = _list('outgoing');
    final List<Map<String, dynamic>> pendingOut = outgoing
        .where((Map<String, dynamic> i) => i['status'] == 'pending')
        .toList();
    final List<Map<String, dynamic>> history = outgoing
        .where((Map<String, dynamic> i) => i['status'] != 'pending')
        .toList();
    final List<Map<String, dynamic>> approvals = _join('approvals');
    final List<Map<String, dynamic>> mine = _join('mine');
    final bool nothing = incoming.isEmpty &&
        outgoing.isEmpty &&
        mine.isEmpty &&
        approvals.isEmpty;

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: AppSpacing.all16,
        children: <Widget>[
          _header(),
          const SizedBox(height: 16),
          if (nothing)
            EmptyState(
              icon: Icons.card_giftcard,
              title: 'No invitations yet',
              message:
                  'Partner, disciple and guild invites appear here, including ones sent to you by Discord DM.',
              actionLabel: 'Open your profile',
              onAction: () => context.go('/me/profile'),
            )
          else ...<Widget>[
            _section(
              'Invites to you',
              incoming.isEmpty
                  ? _empty('No invitations waiting',
                      'Partner and disciple invites from other players appear here.',
                      label: 'Open your profile', route: '/me/profile')
                  : Column(children: incoming.map(_incomingRow).toList()),
            ),
            const SizedBox(height: 12),
            _section(
              'Invites you sent',
              pendingOut.isEmpty && history.isEmpty
                  ? _empty('No pending invites',
                      'Send partner or disciple invites from your profile.',
                      label: 'Open your profile', route: '/me/profile')
                  : Column(
                      children: <Widget>[
                        ...pendingOut.map(_outgoingRow),
                        if (history.isNotEmpty) ...<Widget>[
                          const SizedBox(height: 4),
                          Text('Past invites',
                              style: AppTypography.caption12Muted),
                          ...history.map(_outgoingRow),
                        ],
                      ],
                    ),
            ),
            if (approvals.isNotEmpty) ...<Widget>[
              const SizedBox(height: 12),
              _section(
                'Join approvals',
                Column(children: approvals.map(_approvalRow).toList()),
                note: 'Guild join requests for servers you manage.',
              ),
            ],
            const SizedBox(height: 12),
            _section(
              'Your guild requests',
              mine.isEmpty
                  ? _empty('No guild requests',
                      'Find a guild in Me > My guild and send a join request.',
                      label: 'Find a guild', route: '/me/guild')
                  : Column(children: mine.map(_myRequestRow).toList()),
            ),
          ],
          const SizedBox(height: 16),
          AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text('Invite limits and expiry',
                    style: AppTypography.heading15Bold),
                const SizedBox(height: 6),
                Text(
                  'You can have 1 partner (Velvet Shade members can have up to 5 when every partner is also Velvet Shade) and up to 5 disciples. Invites expire after 7 days. Accepting links both profile cards; either player can remove the link later from Profile.',
                  style: AppTypography.caption12Muted,
                ),
                const SizedBox(height: 12),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: <Widget>[
                    AppButton(
                      label: 'Manage profile links',
                      variant: AppButtonVariant.secondary,
                      onPressed: () => context.go('/me/profile'),
                    ),
                    AppButton(
                      label: 'My guild',
                      variant: AppButtonVariant.ghost,
                      onPressed: () => context.go('/me/guild'),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
