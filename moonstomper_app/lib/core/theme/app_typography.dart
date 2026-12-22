import 'package:flutter/material.dart';
import 'app_colors.dart';


class AppTypography {
  AppTypography._();

  static const String fontSans = 'Inter';
  static const String fontDisplay = 'Outfit';
  static const String fontMono = 'JetBrains Mono';


  static TextStyle get displayLargeDark => TextStyle(
    fontSize: 24,
    fontWeight: FontWeight.w700,
    letterSpacing: -0.5,
    color: AppColors.text,
    fontFamily: fontDisplay,
  );

  static TextStyle get titleLargeDark => TextStyle(
    fontSize: 20,
    fontWeight: FontWeight.w600,
    letterSpacing: -0.2,
    color: AppColors.text,
    fontFamily: fontDisplay,
  );

  static TextStyle get titleMediumDark => TextStyle(
    fontSize: 16,
    fontWeight: FontWeight.w600,
    color: AppColors.text,
    fontFamily: fontSans,
  );

  static TextStyle get bodyLargeDark => TextStyle(
    fontSize: 14,
    fontWeight: FontWeight.w400,
    height: 1.5,
    color: AppColors.text,
    fontFamily: fontSans,
  );

  static TextStyle get bodyMediumDark => TextStyle(
    fontSize: 14,
    fontWeight: FontWeight.w400,
    color: AppColors.textSecondary,
    fontFamily: fontSans,
  );

  static TextStyle get bodySmallDark => TextStyle(
    fontSize: 12,
    fontWeight: FontWeight.w400,
    color: AppColors.textMuted,
    fontFamily: fontSans,
  );

  static TextStyle get monoDark => TextStyle(
    fontSize: 14,
    fontWeight: FontWeight.w500,
    fontFamily: fontMono,
    color: AppColors.goldLight,
  );


  static const TextStyle displayLargeLight = TextStyle(
    fontSize: 24,
    fontWeight: FontWeight.w700,
    letterSpacing: -0.5,
    color: AppColors.textPrimaryLight,
    fontFamily: fontDisplay,
  );

  static const TextStyle titleLargeLight = TextStyle(
    fontSize: 20,
    fontWeight: FontWeight.w600,
    letterSpacing: -0.2,
    color: AppColors.textPrimaryLight,
    fontFamily: fontDisplay,
  );

  static const TextStyle titleMediumLight = TextStyle(
    fontSize: 16,
    fontWeight: FontWeight.w600,
    color: AppColors.textPrimaryLight,
    fontFamily: fontSans,
  );

  static const TextStyle bodyLargeLight = TextStyle(
    fontSize: 14,
    fontWeight: FontWeight.w400,
    height: 1.5,
    color: AppColors.textPrimaryLight,
    fontFamily: fontSans,
  );

  static const TextStyle bodyMediumLight = TextStyle(
    fontSize: 14,
    fontWeight: FontWeight.w400,
    color: AppColors.textSecondaryLight,
    fontFamily: fontSans,
  );

  static const TextStyle bodySmallLight = TextStyle(
    fontSize: 12,
    fontWeight: FontWeight.w400,
    color: AppColors.textMutedLight,
    fontFamily: fontSans,
  );

  static const TextStyle monoLight = TextStyle(
    fontSize: 14,
    fontWeight: FontWeight.w500,
    fontFamily: fontMono,
    color: AppColors.goldOnLightStrong,
  );

  static const TextStyle heading18Bold = TextStyle(
    fontFamily: fontDisplay,
    fontSize: 18,
    fontWeight: FontWeight.bold,
  );

  static const TextStyle heading16Bold = TextStyle(
    fontWeight: FontWeight.w700,
    fontSize: 16,
  );

  static const TextStyle heading15Bold = TextStyle(
    fontWeight: FontWeight.w700,
    fontSize: 16,
  );

  static const TextStyle label14SemiBold = TextStyle(
    fontWeight: FontWeight.w600,
    fontSize: 14,
  );

  static const TextStyle label13SemiBold = TextStyle(
    fontWeight: FontWeight.w600,
    fontSize: 14,
  );

  static TextStyle get label12MutedSemiBold => TextStyle(
    fontWeight: FontWeight.w600,
    fontSize: 12,
    color: AppColors.textMuted,
  );

  static const TextStyle bold = TextStyle(
    fontWeight: FontWeight.bold,
  );

  static TextStyle get body14PrimaryHeight => TextStyle(
    fontSize: 14,
    height: 1.5,
    color: AppColors.text,
  );

  static TextStyle get body13Primary => TextStyle(
    fontSize: 14,
    color: AppColors.text,
  );

  static TextStyle get body13PrimaryHeight => TextStyle(
    fontSize: 14,
    height: 1.5,
    color: AppColors.text,
  );

  static TextStyle get body13Secondary => TextStyle(
    fontSize: 14,
    color: AppColors.textSecondary,
  );

  static TextStyle get body13SecondaryHeight => TextStyle(
    fontSize: 14,
    color: AppColors.textSecondary,
    height: 1.4,
  );

  static TextStyle get body13Crimson => TextStyle(
    color: AppColors.crimson,
    fontSize: 14,
  );

  static const TextStyle body13 = TextStyle(
    fontSize: 14,
  );

  static const TextStyle body125 = TextStyle(
    fontSize: 14,
  );

  static const TextStyle caption12 = TextStyle(
    fontSize: 12,
  );

  static TextStyle get caption12Secondary => TextStyle(
    fontSize: 12,
    color: AppColors.textSecondary,
  );

  static TextStyle get caption12Muted => TextStyle(
    fontSize: 12,
    color: AppColors.textMuted,
  );

  static TextStyle get caption12Crimson => TextStyle(
    color: AppColors.crimson,
    fontSize: 12,
  );

  static const TextStyle caption11 = TextStyle(
    fontSize: 12,
  );

  static TextStyle get caption11Muted => TextStyle(
    fontSize: 12,
    color: AppColors.textMuted,
  );

  static TextStyle get secondaryText => TextStyle(
    color: AppColors.textSecondary,
  );

  static TextStyle get mutedText => TextStyle(
    color: AppColors.textMuted,
  );

  static const TextStyle emoji20 = TextStyle(
    fontSize: 20,
  );
}
