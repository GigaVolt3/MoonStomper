import 'package:flutter/material.dart';

class AppColors {
  AppColors._();

  /// Brightness the app is drawn in. [ThemeTokens] keeps it in step with the
  /// active [ThemeData]; every getter below follows it.
  static Brightness brightness = Brightness.dark;
  static bool get _isLight => brightness == Brightness.light;
  static Color _pick(int dark, int light) => Color(_isLight ? light : dark);

  // Use these in screens. The *Dark / *Light constants are for theme set-up
  // and for places that already branch on brightness.
  static Color get text => _isLight ? textPrimaryLight : textPrimaryDark;
  static Color get textSecondary => _isLight ? textSecondaryLight : textSecondaryDark;
  static Color get textMuted => _isLight ? textMutedLight : textMutedDark;
  static Color get canvas => _isLight ? lightCanvas : darkCanvas;
  static Color get surface => _isLight ? lightSurface : darkSurface;
  static Color get card => _isLight ? lightCard : darkCard;
  static Color get cardHover => _isLight ? lightCardHover : darkCardHover;
  static Color get border => _isLight ? lightBorder : darkBorder;
  static Color get borderStrong => _isLight ? lightBorderLight : darkBorderLight;

  /// Accent and red that stay fixed: theme set-up and filled buttons.
  static const Color goldOnDark = Color(0xFFF59E0B);
  static const Color dangerOnDark = Color(0xFFF87171);
  static const Color dangerFill = Color(0xFFDC2626);

  static const Color darkCanvas = Color(0xFF0B0E14);
  static const Color darkBackground = darkCanvas;
  static const Color darkSurface = Color(0xFF151922);
  static const Color darkCard = Color(0xFF1E2330);
  static const Color darkCardHover = Color(0xFF272E3F);
  static const Color darkBorder = Color(0xFF2A3245);
  static const Color darkBorderLight = Color(0xFF384259);

  static const Color lightCanvas = Color(0xFFF4F6F9);
  static const Color lightSurface = Color(0xFFFFFFFF);
  static const Color lightCard = Color(0xFFFFFFFF);
  static const Color lightCardHover = Color(0xFFEEF2F6);
  static const Color lightBorder = Color(0xFFE2E8F0);
  static const Color lightBorderLight = Color(0xFFCBD5E1);

  static Color get gold => _pick(0xFFF59E0B, 0xFFA14A08);
  static Color get goldLight => _pick(0xFFFBBF24, 0xFFA14A08);
  static Color get goldDark => _pick(0xFFD97706, 0xFF92400E);
  static Color get goldGlow => _pick(0x33F59E0B, 0x1FB45309);

  /// Accent for the light theme: #F59E0B on white is only 2.15:1, this is 6.1:1.
  static const Color goldOnLight = Color(0xFFA14A08);
  static const Color goldOnLightStrong = Color(0xFF92400E);

  /// Foreground on filled accent surfaces (gold, crimson, jade, ...).
  static Color get onAccent => _pick(0xFF0B0E14, 0xFFFFFFFF);
  static const Color onAccentLight = Color(0xFFFFFFFF);

  static Color get jade => _pick(0xFF10B981, 0xFF047857);
  static Color get jadeGlow => _pick(0x3310B981, 0x1F047857);
  static Color get crimson => _pick(0xFFF87171, 0xFFB91C1C);
  static Color get crimsonGlow => _pick(0x33EF4444, 0x1FB91C1C);
  static Color get error => crimson;
  static Color get azure => _pick(0xFF60A5FA, 0xFF1D4ED8);
  static Color get azureGlow => _pick(0x333B82F6, 0x1F1D4ED8);
  static Color get cyan => _pick(0xFF06B6D4, 0xFF0E7490);
  static Color get cyanGlow => _pick(0x3306B6D4, 0x1F0E7490);
  static Color get violet => _pick(0xFFA78BFA, 0xFF6D28D9);
  static Color get violetGlow => _pick(0x338B5CF6, 0x1F6D28D9);

  // Semantic aliases (DS1 tokens). Light variants meet 4.5:1 on white.
  static Color get success => jade;
  static Color get warning => orange;
  static Color get danger => crimson;
  static Color get info => azure;
  static Color get focus => cyan;
  static const Color successOnLight = Color(0xFF047857);
  static const Color warningOnLight = Color(0xFFC2410C);
  static const Color dangerOnLight = Color(0xFFB91C1C);
  static const Color infoOnLight = Color(0xFF1D4ED8);
  static const Color focusOnLight = Color(0xFF0E7490);
  static Color get rarity => _pick(0xFFA78BFA, 0xFF6D28D9);
  static const Color rarityOnLight = Color(0xFF6D28D9);

  // Where Winds Meet gear star rarities.
  static Color get wwmRarityCommon => _pick(0xFFE5E7EB, 0xFF475569);
  static Color get wwmRarityUncommon => _pick(0xFF22C55E, 0xFF15803D);
  static Color get wwmRarityRare => _pick(0xFF3B82F6, 0xFF1D4ED8);
  static Color get wwmRarityEpic => _pick(0xFFA855F7, 0xFF7E22CE);

  static const Color textPrimaryDark = Color(0xFFF9FAFB);
  static const Color textSecondaryDark = Color(0xFFA7B0BF);
  static const Color textMutedDark = Color(0xFF9BA3B4);

  static const Color textPrimaryLight = Color(0xFF0F172A);
  static const Color textSecondaryLight = Color(0xFF475569);
  static const Color textMutedLight = Color(0xFF5B6B7F);

  // Chat tokens keep their legacy names but follow the app palette (same as the web chat).
  static Color get discordRail => _pick(0xFF0B0E14, 0xFFEAEEF3);
  static Color get discordSidebar => _pick(0xFF151922, 0xFFF8FAFC);
  static Color get discordChat => _pick(0xFF0F131A, 0xFFFFFFFF);
  static Color get discordChannelHover => _pick(0xFF1E2330, 0xFFEEF2F6);
  static Color get discordChannelSelected => _pick(0xFF272E3F, 0xFFE2E8F0);
  static Color get discordBlurple => _pick(0xFFD97706, 0xFFA14A08);
  static Color get discordGreen => _pick(0xFF23A55A, 0xFF047857);
  static Color get discordRed => _pick(0xFFF23F43, 0xFFB91C1C);
  static Color get discordTextMuted => _pick(0xFF9BA3B4, 0xFF536276);
  static Color get discordTextNormal => _pick(0xFFDBDEE1, 0xFF1E293B);
  static Color get discordTextActive => _pick(0xFFF2F3F5, 0xFF0F172A);
  static Color get discordInput => _pick(0xFF1E2330, 0xFFF1F5F9);
  static Color get discordUserTray => _pick(0xFF111620, 0xFFEEF2F6);

  static Color get coral => _pick(0xFFFF6B6B, 0xFFB91C1C);
  static Color get alizarin => _pick(0xFFE74C3C, 0xFFB91C1C);
  static Color get emerald => _pick(0xFF2ECC71, 0xFF047857);
  static Color get orange => _pick(0xFFF97316, 0xFFC2410C);

  static Color get tournamentAccent => _pick(0xFF8B2525, 0xFFFECACA);
  static Color get tournamentAccentDeep => _pick(0xFF4A1A25, 0xFFFEE2E2);
  static Color get tournamentMaroon => _pick(0xFF38151D, 0xFFFEF2F2);
  static Color get bracketInk => _pick(0xFF1E1C15, 0xFFFFFBEB);
  static Color get bracketInkWarm => _pick(0xFF2E1719, 0xFFFEF2F2);
  static Color get podiumGold => _pick(0xFFF1C40F, 0xFF92400E);
  static Color get podiumGoldDeep => _pick(0xFF2F2810, 0xFFFEF3C7);
  static Color get podiumSilver => _pick(0xFFBDC3C7, 0xFF475569);
  static Color get podiumSilverDeep => _pick(0xFF24272D, 0xFFF1F5F9);
  static Color get podiumBronze => _pick(0xFFE67E22, 0xFF9A3412);
  static Color get podiumBronzeDeep => _pick(0xFF2C1D13, 0xFFFFEDD5);
  static const Color scrimInk = Color(0xFF0D1117);
  static Color get sectionInk => _pick(0xFF1C2028, 0xFFF8FAFC);
  static Color get slateDivider => _pick(0xFF282E39, 0xFFE2E8F0);

  static Color get eventPausedBg => _pick(0xFF281115, 0xFFFEF2F2);
  static Color get eventAcceptedBg => _pick(0xFF0D251D, 0xFFECFDF5);
  static Color get eventHistoryBg => _pick(0xFF241D0E, 0xFFFFFBEB);
  static Color get eventOngoingBg => _pick(0xFF261F0E, 0xFFFFFBEB);
  static Color get eventScheduledBg => _pick(0xFF0E222A, 0xFFECFEFF);
  static Color get eventNeutralBg => _pick(0xFF2B3A4A, 0xFFE2E8F0);
  static Color get eventNeutralDeep => _pick(0xFF1B2330, 0xFFF1F5F9);

  static Color get panelInk => _pick(0xFF161A22, 0xFFF8FAFC);
  static Color get chatSurface => _pick(0xFF2A3245, 0xFFE2E8F0);
  static Color get chatBadge => _pick(0xFF384259, 0xFFCBD5E1);
  static const Color mediaInk = Color(0xFF141820);
  static Color get slotInk => _pick(0xFF10141D, 0xFFF1F5F9);

  static Color get wikiCalloutInfoBg => _pick(0xFF0F1E2E, 0xFFEFF6FF);
  static Color get wikiCalloutWarnBg => _pick(0xFF2B1313, 0xFFFEF2F2);
  static Color get wikiCalloutTipBg => _pick(0xFF261E0A, 0xFFFFFBEB);
  static Color get wikiCalloutOkBg => _pick(0xFF0D251A, 0xFFECFDF5);
  static Color get wikiCodeBg => _pick(0xFF090C10, 0xFFF1F5F9);
  static Color get wikiBlockBar => _pick(0xFF131720, 0xFFE2E8F0);
  static Color get wikiRemovedBg => _pick(0xFF2C1414, 0xFFFEF2F2);
  static const Color wikiMediaBackdrop = Color(0xFF0C0F14);

  // Light-theme counterparts for the wiki block renderer.
  static const Color wikiLightCalloutInfoBg = Color(0xFFEFF6FF);
  static const Color wikiLightCalloutWarnBg = Color(0xFFFEF2F2);
  static const Color wikiLightCalloutTipBg = Color(0xFFFFFBEB);
  static const Color wikiLightCalloutOkBg = Color(0xFFECFDF5);
  static const Color wikiLightCodeBg = Color(0xFFF1F5F9);
  static const Color wikiLightBlockBar = Color(0xFFE2E8F0);
  static const Color wikiLightSlotBg = Color(0xFFF8FAFC);
  static const Color wikiLightRemovedBg = Color(0xFFFEF2F2);

  static Color get wuxiaPlateBg => _pick(0xFF131722, 0xFFFFFFFF);
  static Color get wuxiaSealBg => _pick(0xFF1B221B, 0xFFECFDF5);
}
