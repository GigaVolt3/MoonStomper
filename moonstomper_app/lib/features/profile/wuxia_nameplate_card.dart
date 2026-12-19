import 'package:flutter/material.dart';
import '../../core/services/user_resolver_service.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../models/profile_model.dart';
import '../../widgets/app_badge.dart';
import '../../core/theme/app_typography.dart';

class WuxiaNameplateCard extends StatelessWidget {
  final ProfileModel profile;
  final String username;
  final bool isSelf;
  final VoidCallback? onEdit;
  final Map<String, String>? resolvedNames;
  final String? guildTag;

  const WuxiaNameplateCard({
    super.key,
    required this.profile,
    this.username = '',
    this.isSelf = false,
    this.onEdit,
    this.resolvedNames,
    this.guildTag,
  });

  @override
  Widget build(BuildContext context) {
    final int highestTier = profile.highestTier;
    final Color tierColor = profile.tierColor;
    final String realmName = profile.realmName;
    final String resolvedUser = profile.discordUsername.isNotEmpty
        ? profile.discordUsername
        : (username.isNotEmpty && !RegExp(r'^\d{17,21}$').hasMatch(username)
            ? username
            : UserResolverService.resolveIgnOrUsername(
                username.isNotEmpty ? username : profile.userId,
                fallback: profile.gameUsername.isNotEmpty
                    ? profile.gameUsername
                    : 'Wanderer',
              ));
    final String displayUser =
        resolvedUser.startsWith('@') ? resolvedUser.substring(1) : resolvedUser;

    return Container(
      decoration: BoxDecoration(
        color: AppColors.wuxiaPlateBg,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: tierColor.withValues(alpha: 0.6), width: 1.5),
        boxShadow: [
          BoxShadow(
            color: tierColor.withValues(alpha: 0.15),
            blurRadius: 20,
            spreadRadius: 2,
            offset: const Offset(0, 4),
          ),
        ],
      ),
      child: Stack(
        children: [
          Positioned(
              top: 6, left: 6, child: _buildCornerOrnament(tierColor, 0)),
          Positioned(
              top: 6, right: 6, child: _buildCornerOrnament(tierColor, 1)),
          Positioned(
              bottom: 6, left: 6, child: _buildCornerOrnament(tierColor, 2)),
          Positioned(
              bottom: 6, right: 6, child: _buildCornerOrnament(tierColor, 3)),
          Padding(
            padding: AppSpacing.all24,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                LayoutBuilder(
                  builder: (context, headerConstraints) {
                    final bool isNarrowHeader =
                        headerConstraints.maxWidth < 540;

                    final Widget avatarWidget = Container(
                      width: 68,
                      height: 68,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        border: Border.all(color: tierColor, width: 2.5),
                        boxShadow: [
                          BoxShadow(
                            color: tierColor.withValues(alpha: 0.4),
                            blurRadius: 10,
                            spreadRadius: 1,
                          ),
                        ],
                      ),
                      child: ClipOval(
                        child: profile.avatar.isNotEmpty
                            ? Image.network(
                                profile.avatar,
                                fit: BoxFit.cover,
                                errorBuilder: (_, __, ___) =>
                                    _buildFallbackAvatar(displayUser),
                              )
                            : _buildFallbackAvatar(displayUser),
                      ),
                    );

                    final Widget idBlockWidget = Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          'WANDERER REGISTER',
                          style: TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w800,
                            letterSpacing: 1.2,
                            color: AppColors.textSecondaryDark,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          '@$displayUser',
                          style: const TextStyle(
                            fontSize: 13,
                            color: AppColors.textMutedDark,
                          ),
                        ),
                        const SizedBox(height: 4),
                        Row(
                          children: [
                            Flexible(
                              child: Text(
                                profile.gameUsername.isNotEmpty
                                    ? profile.gameUsername
                                    : 'Unregistered IGN',
                                style: const TextStyle(
                                  fontSize: 20,
                                  fontWeight: FontWeight.bold,
                                  color: AppColors.textPrimaryDark,
                                  letterSpacing: -0.3,
                                ),
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                            if (isSelf && onEdit != null) ...[
                              const SizedBox(width: 8),
                              InkWell(
                                onTap: onEdit,
                                borderRadius: BorderRadius.circular(4),
                                child: const Padding(
                                  padding: EdgeInsets.all(4.0),
                                  child: Icon(Icons.edit_note,
                                      size: 18, color: AppColors.goldLight),
                                ),
                              ),
                            ],
                          ],
                        ),
                        const SizedBox(height: 2),
                        Row(
                          children: [
                            const Icon(Icons.badge_outlined,
                                size: 13, color: AppColors.textSecondaryDark),
                            const SizedBox(width: 4),
                            Flexible(
                              child: Text(
                                profile.gameUid.isNotEmpty
                                    ? 'In-Game UID: ${profile.gameUid}'
                                    : 'In-Game UID: Not set',
                                style: const TextStyle(
                                    fontSize: 12,
                                    color: AppColors.textSecondaryDark,
                                    fontFamily: 'Courier'),
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 4),
                        Row(
                          children: [
                            const Icon(Icons.redeem_outlined,
                                size: 13,
                                color: AppColors.textSecondaryDark),
                            const SizedBox(width: 4),
                            Flexible(
                              child: Text(
                                'Redeem codes used: ${profile.redeemCodesUsed}',
                                style: const TextStyle(
                                    fontSize: 12,
                                    color: AppColors.textSecondaryDark),
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                          ],
                        ),
                        if (guildTag != null &&
                            guildTag!.trim().isNotEmpty) ...[
                          const SizedBox(height: 6),
                          Container(
                            padding: AppSpacing.h8v3,
                            decoration: BoxDecoration(
                              color: AppColors.gold.withValues(alpha: 0.12),
                              borderRadius: BorderRadius.circular(999),
                              border: Border.all(
                                  color: AppColors.gold.withValues(alpha: 0.4)),
                            ),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                const Icon(Icons.shield_outlined,
                                    size: 13, color: AppColors.goldLight),
                                const SizedBox(width: 4),
                                ConstrainedBox(
                                  constraints:
                                      const BoxConstraints(maxWidth: 220),
                                  child: Text(
                                    guildTag!,
                                    style: const TextStyle(
                                      fontSize: 11,
                                      fontWeight: FontWeight.w700,
                                      color: AppColors.goldLight,
                                    ),
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ],
                    );

                    final Widget sectMetaWidget = Column(
                      crossAxisAlignment: isNarrowHeader
                          ? CrossAxisAlignment.start
                          : CrossAxisAlignment.end,
                      children: [
                        Text(
                          profile.sect.isNotEmpty && profile.sect != 'None'
                              ? profile.sect
                              : 'Sectless Wanderer',
                          style: const TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.bold,
                            color: AppColors.goldLight,
                          ),
                        ),
                        const SizedBox(height: 6),
                        Container(
                          padding: AppSpacing.h10v4,
                          decoration: BoxDecoration(
                            color: tierColor.withValues(alpha: 0.18),
                            borderRadius: BorderRadius.circular(20),
                            border: Border.all(
                                color: tierColor.withValues(alpha: 0.5)),
                          ),
                          child: Text(
                            '$realmName (Tier $highestTier)',
                            style: TextStyle(
                              fontSize: 11.5,
                              fontWeight: FontWeight.w700,
                              color: tierColor,
                            ),
                          ),
                        ),
                        if (profile.vacation.isOnVacation ||
                            profile.leaveStatus.isOnLeave) ...[
                          const SizedBox(height: 6),
                          Wrap(
                            spacing: 4,
                            children: [
                              if (profile.vacation.isOnVacation)
                                const AppBadge(
                                    label: 'VACATION',
                                    variant: AppBadgeVariant.cyan),
                              if (profile.leaveStatus.isOnLeave)
                                const AppBadge(
                                    label: 'LEAVE',
                                    variant: AppBadgeVariant.violet),
                            ],
                          ),
                        ],
                      ],
                    );

                    if (isNarrowHeader) {
                      return Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            crossAxisAlignment: CrossAxisAlignment.center,
                            children: [
                              avatarWidget,
                              const SizedBox(width: 14),
                              Expanded(child: idBlockWidget),
                            ],
                          ),
                          const SizedBox(height: 14),
                          sectMetaWidget,
                        ],
                      );
                    }

                    return Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        avatarWidget,
                        const SizedBox(width: 16),
                        Expanded(child: idBlockWidget),
                        sectMetaWidget,
                      ],
                    );
                  },
                ),
                const SizedBox(height: 18),
                Divider(
                    color: AppColors.darkBorder.withValues(alpha: 0.8),
                    thickness: 1),
                const SizedBox(height: 16),
                LayoutBuilder(
                  builder: (context, constraints) {
                    final bool isNarrow = constraints.maxWidth < 650;

                    final Widget bioSection = Container(
                      padding: AppSpacing.all14,
                      decoration: BoxDecoration(
                        color: AppColors.darkSurface.withValues(alpha: 0.7),
                        borderRadius: BorderRadius.circular(10),
                        border: Border.all(color: AppColors.darkBorder),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Row(
                            children: [
                              Icon(Icons.auto_stories,
                                  size: 15, color: AppColors.goldLight),
                              SizedBox(width: 6),
                              Expanded(
                                child: Text(
                                  'Biography & Cultivator Creed',
                                  style: TextStyle(
                                      fontSize: 12,
                                      fontWeight: FontWeight.bold,
                                      color: AppColors.goldLight),
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 8),
                          SelectableText(
                            profile.bio.isNotEmpty
                                ? '“${profile.bio}”'
                                : '“This wanderer has not written a creed yet.”',
                            style: const TextStyle(
                              fontSize: 13,
                              fontStyle: FontStyle.italic,
                              height: 1.5,
                              color: AppColors.textPrimaryDark,
                            ),
                          ),
                        ],
                      ),
                    );

                    final Widget loadoutSection = Container(
                      padding: AppSpacing.all14,
                      decoration: BoxDecoration(
                        color: AppColors.darkSurface.withValues(alpha: 0.7),
                        borderRadius: BorderRadius.circular(10),
                        border: Border.all(color: AppColors.darkBorder),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Row(
                            children: [
                              Icon(Icons.sports_martial_arts,
                                  size: 15, color: AppColors.cyan),
                              SizedBox(width: 6),
                              Expanded(
                                child: Text(
                                  'Equipped Martial Loadout',
                                  style: TextStyle(
                                      fontSize: 12,
                                      fontWeight: FontWeight.bold,
                                      color: AppColors.cyan),
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 10),
                          Row(
                            children: [
                              Expanded(
                                child: _buildWeaponTile(
                                  Icons.colorize,
                                  'PRIMARY WEAPON',
                                  profile.primaryWeapon.isNotEmpty
                                      ? profile.primaryWeapon
                                      : 'Sword',
                                ),
                              ),
                              const SizedBox(width: 10),
                              Expanded(
                                child: _buildWeaponTile(
                                  Icons.shield_outlined,
                                  'SECONDARY WEAPON',
                                  profile.secondaryWeapon.isNotEmpty
                                      ? profile.secondaryWeapon
                                      : 'Spear',
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                    );

                    if (isNarrow) {
                      return Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          bioSection,
                          const SizedBox(height: 12),
                          loadoutSection,
                        ],
                      );
                    }

                    return Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Expanded(child: bioSection),
                        const SizedBox(width: 14),
                        Expanded(child: loadoutSection),
                      ],
                    );
                  },
                ),
                const SizedBox(height: 16),
                Container(
                  padding: AppSpacing.all14,
                  decoration: BoxDecoration(
                    color: AppColors.darkSurface.withValues(alpha: 0.7),
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: AppColors.darkBorder),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Row(
                        children: [
                          Icon(Icons.spa_outlined,
                              size: 15, color: AppColors.violet),
                          SizedBox(width: 6),
                          Expanded(
                            child: Text(
                              'Active Inner Ways (Internal Arts)',
                              style: TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.bold,
                                  color: AppColors.violet),
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      LayoutBuilder(
                        builder: (context, constraints) {
                          final int cols = constraints.maxWidth < 600 ? 2 : 4;
                          return GridView.count(
                            crossAxisCount: cols,
                            shrinkWrap: true,
                            physics: const NeverScrollableScrollPhysics(),
                            crossAxisSpacing: 10,
                            mainAxisSpacing: 10,
                            childAspectRatio: cols == 2 ? 0.95 : 1.8,
                            children: [
                              _buildInnerWaySlot('① Primary Art',
                                  profile.innerWaysMap['slot_1']),
                              _buildInnerWaySlot('② Secondary Art',
                                  profile.innerWaysMap['slot_2']),
                              _buildInnerWaySlot('③ Auxiliary Art',
                                  profile.innerWaysMap['slot_3']),
                              _buildInnerWaySlot('④ Cultivation Art',
                                  profile.innerWaysMap['slot_4']),
                            ],
                          );
                        },
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 16),
                Container(
                  padding: AppSpacing.all14,
                  decoration: BoxDecoration(
                    color: AppColors.darkSurface.withValues(alpha: 0.7),
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: AppColors.darkBorder),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Row(
                        children: [
                          Icon(Icons.group_outlined,
                              size: 15, color: AppColors.jade),
                          SizedBox(width: 6),
                          Expanded(
                            child: Text(
                              'Sect Affiliations & Jianghu Ties',
                              style: TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.bold,
                                  color: AppColors.jade),
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      LayoutBuilder(
                        builder: (context, constraints) {
                          final bool isStack = constraints.maxWidth < 480;
                          final Widget partnersBox = _buildRelationshipBlock(
                            'Daoist Partners (${profile.partners.length})',
                            profile.partners,
                            'No partners bound',
                            Icons.favorite_border,
                            AppColors.crimson,
                          );
                          final Widget disciplesBox = _buildRelationshipBlock(
                            'Disciples (${profile.disciples.length})',
                            profile.disciples,
                            'No disciples registered',
                            Icons.school_outlined,
                            AppColors.azure,
                          );

                          if (isStack) {
                            return Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                partnersBox,
                                const SizedBox(height: 10),
                                disciplesBox,
                              ],
                            );
                          }

                          return Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Expanded(child: partnersBox),
                              const SizedBox(width: 12),
                              Expanded(child: disciplesBox),
                            ],
                          );
                        },
                      ),
                    ],
                  ),
                ),
                if (profile.vacation.isOnVacation ||
                    profile.leaveStatus.isOnLeave) ...[
                  const SizedBox(height: 16),
                  Container(
                    padding: AppSpacing.all14,
                    decoration: BoxDecoration(
                      color: AppColors.wuxiaSealBg,
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(
                          color: AppColors.jade.withValues(alpha: 0.4)),
                    ),
                    child: Row(
                      children: [
                        const Icon(Icons.beach_access,
                            color: AppColors.jade, size: 24),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                profile.vacation.isOnVacation
                                    ? 'Currently on Vacation'
                                    : 'Currently on Leave',
                                style: const TextStyle(
                                    fontWeight: FontWeight.bold,
                                    fontSize: 13,
                                    color: AppColors.jade),
                              ),
                              const SizedBox(height: 2),
                              Text(
                                profile.vacation.isOnVacation
                                    ? 'Ends: ${profile.vacation.endDate != null ? profile.vacation.endDate!.toLocal().toString().split(' ')[0] : (profile.vacation.durationRaw.isNotEmpty ? profile.vacation.durationRaw : 'Active')} — Reason: ${profile.vacation.isPrivate ? 'Private' : (profile.vacation.reason.isNotEmpty ? profile.vacation.reason : 'None')}'
                                    : 'Return Date: ${profile.leaveStatus.returnDate.isNotEmpty ? profile.leaveStatus.returnDate : 'N/A'} — Reason: ${profile.leaveStatus.reason.isNotEmpty ? profile.leaveStatus.reason : 'None'}',
                                style: AppTypography.caption12Secondary,
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildFallbackAvatar(String name) {
    return Container(
      color: AppColors.darkCardHover,
      alignment: Alignment.center,
      child: Text(
        name.isNotEmpty ? name[0].toUpperCase() : 'W',
        style: const TextStyle(
            fontWeight: FontWeight.bold,
            fontSize: 26,
            color: AppColors.goldLight),
      ),
    );
  }

  Widget _buildCornerOrnament(Color color, int corner) {
    return Container(
      width: 14,
      height: 14,
      decoration: BoxDecoration(
        border: Border(
          top: (corner == 0 || corner == 1)
              ? BorderSide(color: color, width: 2)
              : BorderSide.none,
          bottom: (corner == 2 || corner == 3)
              ? BorderSide(color: color, width: 2)
              : BorderSide.none,
          left: (corner == 0 || corner == 2)
              ? BorderSide(color: color, width: 2)
              : BorderSide.none,
          right: (corner == 1 || corner == 3)
              ? BorderSide(color: color, width: 2)
              : BorderSide.none,
        ),
      ),
    );
  }

  Widget _buildWeaponTile(IconData icon, String label, String value) {
    return Container(
      padding: AppSpacing.h10v8,
      decoration: BoxDecoration(
        color: AppColors.darkCard,
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: AppColors.darkBorder.withValues(alpha: 0.6)),
      ),
      child: Row(
        children: [
          Icon(icon, size: 16, color: AppColors.goldLight),
          const SizedBox(width: 8),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(label,
                    style: const TextStyle(
                        fontSize: 9.5,
                        fontWeight: FontWeight.bold,
                        color: AppColors.textMutedDark)),
                const SizedBox(height: 2),
                Text(value,
                    style: const TextStyle(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w600,
                        color: AppColors.textPrimaryDark),
                    overflow: TextOverflow.ellipsis),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildInnerWaySlot(String slotLabel, InnerWaySlotModel? slot) {
    final bool isEmpty =
        slot == null || slot.name.isEmpty || slot.name == 'None';

    return Container(
      padding: AppSpacing.all8,
      decoration: BoxDecoration(
        color: isEmpty ? AppColors.slotInk : AppColors.darkCard,
        borderRadius: BorderRadius.circular(6),
        border: Border.all(
          color: isEmpty
              ? AppColors.darkBorder.withValues(alpha: 0.4)
              : AppColors.violet.withValues(alpha: 0.4),
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Text(
            slotLabel,
            style: const TextStyle(
                fontSize: 9,
                fontWeight: FontWeight.bold,
                color: AppColors.textMutedDark),
          ),
          const SizedBox(height: 3),
          Text(
            isEmpty ? 'Empty Slot' : slot.name,
            style: TextStyle(
              fontSize: 12,
              fontWeight: isEmpty ? FontWeight.normal : FontWeight.bold,
              color:
                  isEmpty ? AppColors.textMutedDark : AppColors.textPrimaryDark,
            ),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
          ),
          const SizedBox(height: 2),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
            decoration: BoxDecoration(
              color: isEmpty
                  ? Colors.transparent
                  : AppColors.violet.withValues(alpha: 0.2),
              borderRadius: BorderRadius.circular(3),
            ),
            child: Text(
              isEmpty ? '—' : (slot.tier.isNotEmpty ? slot.tier : 'T0'),
              style: TextStyle(
                fontSize: 10,
                fontWeight: FontWeight.bold,
                color: isEmpty ? AppColors.textMutedDark : AppColors.violet,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildRelationshipBlock(String title, List<String> ids,
      String emptyLabel, IconData icon, Color color) {
    return Container(
      padding: AppSpacing.all10,
      decoration: BoxDecoration(
        color: AppColors.darkCard,
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: AppColors.darkBorder.withValues(alpha: 0.6)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(icon, size: 13, color: color),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  title,
                  style: TextStyle(
                      fontSize: 11, fontWeight: FontWeight.bold, color: color),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          if (ids.isEmpty)
            Text(emptyLabel,
                style: const TextStyle(
                    fontSize: 11.5,
                    color: AppColors.textMutedDark,
                    fontStyle: FontStyle.italic))
          else
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: ids.map((id) {
                final String displayName =
                    resolvedNames?[id] ?? UserResolverService.resolve(id);
                return Container(
                  padding: AppSpacing.h6v2,
                  decoration: BoxDecoration(
                    color: color.withValues(alpha: 0.12),
                    borderRadius: BorderRadius.circular(4),
                    border: Border.all(color: color.withValues(alpha: 0.3)),
                  ),
                  child: Text(
                    displayName,
                    style: TextStyle(
                        fontSize: 11,
                        fontFamily: 'Courier',
                        color: color,
                        fontWeight: FontWeight.w600),
                  ),
                );
              }).toList(),
            ),
        ],
      ),
    );
  }
}
