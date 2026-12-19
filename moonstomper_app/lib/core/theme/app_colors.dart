import 'package:flutter/material.dart';

class AppColors {
  AppColors._();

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
  static const Color lightCardHover = Color(0xFFF9FAFB);
  static const Color lightBorder = Color(0xFFE2E8F0);
  static const Color lightBorderLight = Color(0xFFCBD5E1);

  static const Color gold = Color(0xFFF59E0B);
  static const Color goldLight = Color(0xFFFBBF24);
  static const Color goldDark = Color(0xFFD97706);
  static const Color goldGlow = Color(0x33F59E0B);

  /// Accent for the light theme: #F59E0B on white is only 2.15:1, this is 5.0:1.
  static const Color goldOnLight = Color(0xFFB45309);
  static const Color goldOnLightStrong = Color(0xFF92400E);

  /// Foreground on filled accent surfaces (gold, crimson, jade, ...).
  static const Color onAccent = Color(0xFF0B0E14);
  static const Color onAccentLight = Color(0xFFFFFFFF);

  static const Color jade = Color(0xFF10B981);
  static const Color jadeGlow = Color(0x3310B981);
  static const Color crimson = Color(0xFFEF4444);
  static const Color crimsonGlow = Color(0x33EF4444);
  static const Color error = crimson;
  static const Color azure = Color(0xFF3B82F6);
  static const Color azureGlow = Color(0x333B82F6);
  static const Color cyan = Color(0xFF06B6D4);
  static const Color cyanGlow = Color(0x3306B6D4);
  static const Color violet = Color(0xFF8B5CF6);
  static const Color violetGlow = Color(0x338B5CF6);

  // Semantic aliases (DS1 tokens). Light variants meet 4.5:1 on white.
  static const Color success = jade;
  static const Color warning = orange;
  static const Color danger = crimson;
  static const Color info = azure;
  static const Color focus = cyan;
  static const Color successOnLight = Color(0xFF047857);
  static const Color warningOnLight = Color(0xFFC2410C);
  static const Color dangerOnLight = Color(0xFFB91C1C);
  static const Color infoOnLight = Color(0xFF1D4ED8);
  static const Color focusOnLight = Color(0xFF0E7490);
  static const Color rarity = Color(0xFFA78BFA);
  static const Color rarityOnLight = Color(0xFF6D28D9);

  // Where Winds Meet gear star rarities.
  static const Color wwmRarityCommon = Color(0xFFE5E7EB);
  static const Color wwmRarityUncommon = Color(0xFF22C55E);
  static const Color wwmRarityRare = Color(0xFF3B82F6);
  static const Color wwmRarityEpic = Color(0xFFA855F7);

  static const Color textPrimaryDark = Color(0xFFF9FAFB);
  static const Color textSecondaryDark = Color(0xFF9CA3AF);
  static const Color textMutedDark = Color(0xFF9BA3B4);

  static const Color textPrimaryLight = Color(0xFF0F172A);
  static const Color textSecondaryLight = Color(0xFF475569);
  static const Color textMutedLight = Color(0xFF5B6B7F);

  // Chat tokens keep their legacy names but follow the app palette (same as the web chat).
  static const Color discordRail = Color(0xFF0B0E14);
  static const Color discordSidebar = Color(0xFF151922);
  static const Color discordChat = Color(0xFF0F131A);
  static const Color discordChannelHover = Color(0xFF1E2330);
  static const Color discordChannelSelected = Color(0xFF272E3F);
  static const Color discordBlurple = Color(0xFFD97706);
  static const Color discordGreen = Color(0xFF23A55A);
  static const Color discordRed = Color(0xFFF23F43);
  static const Color discordTextMuted = Color(0xFF9BA3B4);
  static const Color discordTextNormal = Color(0xFFDBDEE1);
  static const Color discordTextActive = Color(0xFFF2F3F5);
  static const Color discordInput = Color(0xFF1E2330);
  static const Color discordUserTray = Color(0xFF111620);

  static const Color coral = Color(0xFFFF6B6B);
  static const Color alizarin = Color(0xFFE74C3C);
  static const Color emerald = Color(0xFF2ECC71);
  static const Color orange = Color(0xFFF97316);

  static const Color tournamentAccent = Color(0xFF8B2525);
  static const Color tournamentAccentDeep = Color(0xFF4A1A25);
  static const Color tournamentMaroon = Color(0xFF38151D);
  static const Color bracketInk = Color(0xFF1E1C15);
  static const Color bracketInkWarm = Color(0xFF2E1719);
  static const Color podiumGold = Color(0xFFF1C40F);
  static const Color podiumGoldDeep = Color(0xFF2F2810);
  static const Color podiumSilver = Color(0xFFBDC3C7);
  static const Color podiumSilverDeep = Color(0xFF24272D);
  static const Color podiumBronze = Color(0xFFE67E22);
  static const Color podiumBronzeDeep = Color(0xFF2C1D13);
  static const Color scrimInk = Color(0xFF0D1117);
  static const Color sectionInk = Color(0xFF1C2028);
  static const Color slateDivider = Color(0xFF282E39);

  static const Color eventPausedBg = Color(0xFF281115);
  static const Color eventAcceptedBg = Color(0xFF0D251D);
  static const Color eventHistoryBg = Color(0xFF241D0E);
  static const Color eventOngoingBg = Color(0xFF261F0E);
  static const Color eventScheduledBg = Color(0xFF0E222A);
  static const Color eventNeutralBg = Color(0xFF2B3A4A);
  static const Color eventNeutralDeep = Color(0xFF1B2330);

  static const Color panelInk = Color(0xFF161A22);
  static const Color chatSurface = Color(0xFF2A3245);
  static const Color chatBadge = Color(0xFF384259);
  static const Color mediaInk = Color(0xFF141820);
  static const Color slotInk = Color(0xFF10141D);

  static const Color wikiCalloutInfoBg = Color(0xFF0F1E2E);
  static const Color wikiCalloutWarnBg = Color(0xFF2B1313);
  static const Color wikiCalloutTipBg = Color(0xFF261E0A);
  static const Color wikiCalloutOkBg = Color(0xFF0D251A);
  static const Color wikiCodeBg = Color(0xFF090C10);
  static const Color wikiBlockBar = Color(0xFF131720);
  static const Color wikiRemovedBg = Color(0xFF2C1414);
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

  static const Color wuxiaPlateBg = Color(0xFF131722);
  static const Color wuxiaSealBg = Color(0xFF1B221B);
}
