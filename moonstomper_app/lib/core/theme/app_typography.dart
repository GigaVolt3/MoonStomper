import 'package:flutter/material.dart';
import 'app_colors.dart';


class AppTypography {
  AppTypography._();

  static const String fontSans = 'Segoe UI, Inter, Roboto, Arial, sans-serif';
  static const String fontMono = 'Consolas, JetBrains Mono, monospace';


  static const TextStyle displayLargeDark = TextStyle(
    fontSize: 28,
    fontWeight: FontWeight.w700,
    letterSpacing: -0.5,
    color: AppColors.textPrimaryDark,
    fontFamily: fontSans,
  );

  static const TextStyle titleLargeDark = TextStyle(
    fontSize: 20,
    fontWeight: FontWeight.w600,
    letterSpacing: -0.2,
    color: AppColors.textPrimaryDark,
    fontFamily: fontSans,
  );

  static const TextStyle titleMediumDark = TextStyle(
    fontSize: 16,
    fontWeight: FontWeight.w600,
    color: AppColors.textPrimaryDark,
    fontFamily: fontSans,
  );

  static const TextStyle bodyLargeDark = TextStyle(
    fontSize: 14,
    fontWeight: FontWeight.w400,
    height: 1.5,
    color: AppColors.textPrimaryDark,
    fontFamily: fontSans,
  );

  static const TextStyle bodyMediumDark = TextStyle(
    fontSize: 13,
    fontWeight: FontWeight.w400,
    color: AppColors.textSecondaryDark,
    fontFamily: fontSans,
  );

  static const TextStyle bodySmallDark = TextStyle(
    fontSize: 12,
    fontWeight: FontWeight.w400,
    color: AppColors.textMutedDark,
    fontFamily: fontSans,
  );

  static const TextStyle monoDark = TextStyle(
    fontSize: 13,
    fontWeight: FontWeight.w500,
    fontFamily: fontMono,
    color: AppColors.goldLight,
  );


  static const TextStyle displayLargeLight = TextStyle(
    fontSize: 28,
    fontWeight: FontWeight.w700,
    letterSpacing: -0.5,
    color: AppColors.textPrimaryLight,
    fontFamily: fontSans,
  );

  static const TextStyle titleLargeLight = TextStyle(
    fontSize: 20,
    fontWeight: FontWeight.w600,
    letterSpacing: -0.2,
    color: AppColors.textPrimaryLight,
    fontFamily: fontSans,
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
    fontSize: 13,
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
    fontSize: 13,
    fontWeight: FontWeight.w500,
    fontFamily: fontMono,
    color: AppColors.goldDark,
  );

  // Metric-preserving inline TextStyle tokens (omit fontFamily so text
  // layout and rendering remain byte-identical to inline TextStyle literals).
  static const TextStyle heading18Bold = TextStyle(
    fontSize: 18,
    fontWeight: FontWeight.bold,
  );

  static const TextStyle heading16Bold = TextStyle(
    fontWeight: FontWeight.w700,
    fontSize: 16,
  );

  static const TextStyle heading15Bold = TextStyle(
    fontWeight: FontWeight.w700,
    fontSize: 15,
  );

  static const TextStyle label14SemiBold = TextStyle(
    fontWeight: FontWeight.w600,
    fontSize: 14,
  );

  static const TextStyle label13SemiBold = TextStyle(
    fontWeight: FontWeight.w600,
    fontSize: 13,
  );

  static const TextStyle label12MutedSemiBold = TextStyle(
    fontWeight: FontWeight.w600,
    fontSize: 12,
    color: AppColors.textMutedDark,
  );

  static const TextStyle bold = TextStyle(
    fontWeight: FontWeight.bold,
  );

  static const TextStyle body14PrimaryHeight = TextStyle(
    fontSize: 14,
    height: 1.5,
    color: AppColors.textPrimaryDark,
  );

  static const TextStyle body13Primary = TextStyle(
    fontSize: 13,
    color: AppColors.textPrimaryDark,
  );

  static const TextStyle body13PrimaryHeight = TextStyle(
    fontSize: 13,
    height: 1.5,
    color: AppColors.textPrimaryDark,
  );

  static const TextStyle body13Secondary = TextStyle(
    fontSize: 13,
    color: AppColors.textSecondaryDark,
  );

  static const TextStyle body13SecondaryHeight = TextStyle(
    fontSize: 13,
    color: AppColors.textSecondaryDark,
    height: 1.4,
  );

  static const TextStyle body13Crimson = TextStyle(
    color: AppColors.crimson,
    fontSize: 13,
  );

  static const TextStyle body13 = TextStyle(
    fontSize: 13,
  );

  static const TextStyle body125 = TextStyle(
    fontSize: 12.5,
  );

  static const TextStyle caption12 = TextStyle(
    fontSize: 12,
  );

  static const TextStyle caption12Secondary = TextStyle(
    fontSize: 12,
    color: AppColors.textSecondaryDark,
  );

  static const TextStyle caption12Muted = TextStyle(
    fontSize: 12,
    color: AppColors.textMutedDark,
  );

  static const TextStyle caption12Crimson = TextStyle(
    color: AppColors.crimson,
    fontSize: 12,
  );

  static const TextStyle caption11 = TextStyle(
    fontSize: 11,
  );

  static const TextStyle caption11Muted = TextStyle(
    fontSize: 11,
    color: AppColors.textMutedDark,
  );

  static const TextStyle secondaryText = TextStyle(
    color: AppColors.textSecondaryDark,
  );

  static const TextStyle mutedText = TextStyle(
    color: AppColors.textMutedDark,
  );

  static const TextStyle emoji20 = TextStyle(
    fontSize: 20,
  );
}
