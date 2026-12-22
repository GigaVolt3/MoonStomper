import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/theme/app_colors.dart';
import '../core/theme/app_spacing.dart';
import 'media_view.dart';
import '../core/theme/app_typography.dart';

class _MdPalette {
  const _MdPalette({
    required this.textPrimary,
    required this.textMuted,
    required this.textSecondary,
    required this.accent,
    required this.goldAccent,
    required this.surface,
    required this.border,
    required this.link,
    required this.strong,
  });

  final Color textPrimary;
  final Color textMuted;
  final Color textSecondary;
  final Color accent;
  final Color goldAccent;
  final Color surface;
  final Color border;
  final Color link;
  final Color strong;

  factory _MdPalette.of(BuildContext context) {
    final bool dark = Theme.of(context).brightness == Brightness.dark;
    return dark
        ? _MdPalette(
            textPrimary: AppColors.text,
            textMuted: AppColors.textMuted,
            textSecondary: AppColors.textSecondary,
            accent: AppColors.goldLight,
            goldAccent: AppColors.gold,
            surface: AppColors.surface,
            border: AppColors.border,
            link: AppColors.cyan,
            strong: AppColors.text,
          )
        : const _MdPalette(
            textPrimary: AppColors.textPrimaryLight,
            textMuted: AppColors.textMutedLight,
            textSecondary: AppColors.textSecondaryLight,
            accent: AppColors.goldOnLight,
            goldAccent: AppColors.goldOnLight,
            surface: AppColors.lightCardHover,
            border: AppColors.lightBorder,
            link: AppColors.focusOnLight,
            strong: AppColors.textPrimaryLight,
          );
  }
}

class MarkdownViewer extends StatefulWidget {
  final String markdown;
  final TextStyle? baseStyle;

  const MarkdownViewer({
    super.key,
    required this.markdown,
    this.baseStyle,
  });

  @override
  State<MarkdownViewer> createState() => _MarkdownViewerState();

  /// Slug for internal wiki links ('/wiki?page=x' or '/wiki/x'), else null.
  static String? wikiSlugFromLink(String raw) {
    final Uri? uri = Uri.tryParse(raw.trim());
    if (uri == null || uri.scheme.isNotEmpty) return null;
    final List<String> segments =
        uri.pathSegments.where((String seg) => seg.isNotEmpty).toList();
    if (segments.isEmpty || segments.first != 'wiki') return null;
    if (segments.length == 1) {
      final String? page = uri.queryParameters['page'];
      return (page == null || page.isEmpty) ? null : page;
    }
    return segments[1];
  }

  static bool isExternalLink(String raw) {
    final Uri? uri = Uri.tryParse(raw.trim());
    return uri != null && (uri.scheme == 'http' || uri.scheme == 'https');
  }

  static Future<void> openMarkdownLink(BuildContext context, String raw) async {
    final String? slug = wikiSlugFromLink(raw);
    if (slug != null) {
      try {
        GoRouter.of(context).go('/wiki?page=${Uri.encodeComponent(slug)}');
      } catch (_) {}
      return;
    }
    if (!isExternalLink(raw)) return;
    final Uri? uri = Uri.tryParse(raw.trim());
    if (uri == null) return;
    try {
      await launchUrl(uri, mode: LaunchMode.externalApplication);
    } catch (_) {}
  }
}

class _MarkdownViewerState extends State<MarkdownViewer> {
  final Map<String, TapGestureRecognizer> _recognizers =
      <String, TapGestureRecognizer>{};

  TapGestureRecognizer? _recognizerFor(String raw) {
    if (MarkdownViewer.wikiSlugFromLink(raw) == null &&
        !MarkdownViewer.isExternalLink(raw)) {
      return null;
    }
    return _recognizers.putIfAbsent(
      raw,
      () => TapGestureRecognizer()
        ..onTap = () {
          if (mounted) MarkdownViewer.openMarkdownLink(context, raw);
        },
    );
  }

  @override
  void dispose() {
    for (final TapGestureRecognizer recognizer in _recognizers.values) {
      recognizer.dispose();
    }
    _recognizers.clear();
    super.dispose();
  }


  @override
  Widget build(BuildContext context) {
    final _MdPalette p = _MdPalette.of(context);
    if (widget.markdown.trim().isEmpty) {
      return Text(
        'No content available for this guide.',
        style: TextStyle(color: p.textMuted, fontStyle: FontStyle.italic),
      );
    }

    final List<String> lines = widget.markdown.split('\n');
    final List<Widget> widgets = <Widget>[];

    bool inCodeBlock = false;
    final List<String> codeLines = <String>[];

    for (int i = 0; i < lines.length; i++) {
      final String rawLine = lines[i];
      final String trimmed = rawLine.trim();


      if (trimmed.startsWith('```')) {
        if (inCodeBlock) {

          widgets.add(_buildCodeBlock(codeLines.join('\n'), p));
          codeLines.clear();
          inCodeBlock = false;
        } else {
          inCodeBlock = true;
        }
        continue;
      }

      if (inCodeBlock) {
        codeLines.add(rawLine);
        continue;
      }

      if (trimmed.isEmpty) {
        widgets.add(const SizedBox(height: 8));
        continue;
      }


      final RegExp imgReg = RegExp(r'^!\[(.*?)\]\(([^\s\)]+)\)$');
      final Match? imgMatch = imgReg.firstMatch(trimmed);
      if (imgMatch != null) {
        final String alt = imgMatch.group(1) ?? '';
        final String url = imgMatch.group(2) ?? '';
        widgets.add(MediaImageView(imageUrl: url, caption: alt.isNotEmpty ? alt : null));
        continue;
      }


      final RegExp htmlImgReg = RegExp(r'<img[^>]+src=["\x27]([^"\x27]+)["\x27]');
      final Match? htmlMatch = htmlImgReg.firstMatch(trimmed);
      if (htmlMatch != null) {
        final String url = htmlMatch.group(1) ?? '';
        widgets.add(MediaImageView(imageUrl: url));
        continue;
      }


      if (MediaImageView.isImageUrl(trimmed)) {
        widgets.add(MediaImageView(imageUrl: trimmed));
        continue;
      }


      if (trimmed.startsWith('# ')) {
        widgets.add(
          Padding(
            padding: const EdgeInsets.only(top: 14, bottom: 6),
            child: Text(
              trimmed.substring(2).trim(),
              style: TextStyle(
                fontSize: 20,
                fontWeight: FontWeight.w800,
                color: p.accent,
                letterSpacing: -0.3,
              ),
            ),
          ),
        );
        continue;
      }


      if (trimmed.startsWith('## ')) {
        widgets.add(
          Padding(
            padding: const EdgeInsets.only(top: 12, bottom: 6),
            child: Text(
              trimmed.substring(3).trim(),
              style: TextStyle(
                fontSize: 18,
                fontWeight: FontWeight.w700,
                color: p.textPrimary,
              ),
            ),
          ),
        );
        continue;
      }


      if (trimmed.startsWith('### ')) {
        widgets.add(
          Padding(
            padding: const EdgeInsets.only(top: 10, bottom: 4),
            child: Text(
              trimmed.substring(4).trim(),
              style: TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.w600,
                color: p.accent,
              ),
            ),
          ),
        );
        continue;
      }


      if (trimmed.startsWith('>')) {
        final String quoteText = trimmed.substring(1).trim();
        widgets.add(
          Container(
            margin: AppSpacing.v6,
            padding: AppSpacing.h14v8,
            decoration: BoxDecoration(
              color: p.goldAccent.withValues(alpha: 0.08),
              borderRadius: BorderRadius.circular(6),
              border: Border(
                left: BorderSide(color: p.goldAccent, width: 3.5),
              ),
            ),
            child: Text.rich(
              _parseInlineMarkdown(
                quoteText,
                context: context,
              recognizerFor: _recognizerFor,
                palette: p,
                defaultStyle: TextStyle(
                  fontSize: 14,
                  height: 1.5,
                  fontStyle: FontStyle.italic,
                  color: p.accent,
                ),
              ),
            ),
          ),
        );
        continue;
      }


      if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
        final String itemText = trimmed.substring(2).trim();
        widgets.add(
          Padding(
            padding: const EdgeInsets.only(left: 8, bottom: 4),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Padding(
                  padding: const EdgeInsets.only(top: 5, right: 8),
                  child: Icon(Icons.circle, size: 6, color: p.goldAccent),
                ),
                Expanded(
                  child: Text.rich(
                    _parseInlineMarkdown(
                      itemText,
                      context: context,
              recognizerFor: _recognizerFor,
                      palette: p,
                      defaultStyle: AppTypography.body14PrimaryHeight
                          .copyWith(color: p.textPrimary),
                    ),
                  ),
                ),
              ],
            ),
          ),
        );
        continue;
      }


      final RegExp numReg = RegExp(r'^(\d+)\.\s+(.*)$');
      final Match? numMatch = numReg.firstMatch(trimmed);
      if (numMatch != null) {
        final String numStr = numMatch.group(1)!;
        final String itemText = numMatch.group(2)!;
        widgets.add(
          Padding(
            padding: const EdgeInsets.only(left: 8, bottom: 4),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '$numStr. ',
                  style: TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.bold,
                    color: p.goldAccent,
                  ),
                ),
                Expanded(
                  child: Text.rich(
                    _parseInlineMarkdown(
                      itemText,
                      context: context,
              recognizerFor: _recognizerFor,
                      palette: p,
                      defaultStyle: AppTypography.body14PrimaryHeight
                          .copyWith(color: p.textPrimary),
                    ),
                  ),
                ),
              ],
            ),
          ),
        );
        continue;
      }


      widgets.add(
        Padding(
          padding: const EdgeInsets.only(bottom: 6),
          child: Text.rich(
            _parseInlineMarkdown(
              trimmed,
              context: context,
              recognizerFor: _recognizerFor,
              palette: p,
              defaultStyle: widget.baseStyle ??
                  TextStyle(
                    fontSize: 14,
                    height: 1.6,
                    color: p.textPrimary,
                  ),
            ),
          ),
        ),
      );
    }

    if (inCodeBlock && codeLines.isNotEmpty) {
      widgets.add(_buildCodeBlock(codeLines.join('\n'), p));
    }

    return SelectionArea(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: widgets,
      ),
    );
  }

  Widget _buildCodeBlock(String code, _MdPalette p) {
    return Container(
      width: double.infinity,
      margin: AppSpacing.v8,
      padding: AppSpacing.all12,
      decoration: BoxDecoration(
        color: p.surface,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: p.border),
      ),
      child: Text(
        code,
        style: TextStyle(
          fontFamily: 'Courier',
          fontSize: 14,
          height: 1.4,
          color: p.link,
        ),
      ),
    );
  }


  static TextSpan _parseInlineMarkdown(
    String text, {
    required BuildContext context,
    required TapGestureRecognizer? Function(String url) recognizerFor,
    required TextStyle defaultStyle,
    required _MdPalette palette,
  }) {
    final _MdPalette p = palette;
    final List<InlineSpan> spans = <InlineSpan>[];
    final RegExp exp = RegExp(
      r'(!\[[^\]]*\]\([^\s\)]+\)|\[[^\]]+\]\([^\s\)]+\)|\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|<a?:[a-zA-Z0-9_]+:\d+>|https?:\/\/[^\s]+)',
    );

    int lastIndex = 0;
    for (final Match match in exp.allMatches(text)) {
      if (match.start > lastIndex) {
        spans.add(TextSpan(text: text.substring(lastIndex, match.start), style: defaultStyle));
      }

      final String matchedText = match.group(0)!;


      if (matchedText.startsWith('![') && matchedText.contains('](') && matchedText.endsWith(')')) {
        final int splitIdx = matchedText.indexOf('](');
        final String alt = matchedText.substring(2, splitIdx);
        final String url = matchedText.substring(splitIdx + 2, matchedText.length - 1);
        spans.add(
          WidgetSpan(
            alignment: PlaceholderAlignment.middle,
            child: Padding(
              padding: AppSpacing.v4,
              child: MediaImageView(
                imageUrl: url,
                caption: alt.isNotEmpty ? alt : null,
                maxHeight: 220,
              ),
            ),
          ),
        );
      }

      else if (matchedText.startsWith('[') && matchedText.contains('](') && matchedText.endsWith(')')) {
        final int splitIdx = matchedText.indexOf('](');
        final String linkText = matchedText.substring(1, splitIdx);
        final String url = matchedText.substring(splitIdx + 2, matchedText.length - 1);

        if (MediaImageView.isImageUrl(url)) {
          spans.add(
            WidgetSpan(
              alignment: PlaceholderAlignment.middle,
              child: Padding(
                padding: AppSpacing.v4,
                child: MediaImageView(
                  imageUrl: url,
                  caption: linkText.isNotEmpty ? linkText : null,
                  maxHeight: 220,
                ),
              ),
            ),
          );
        } else {
          spans.add(
            TextSpan(
              text: '$linkText ↗',
              style: defaultStyle.copyWith(
                color: p.link,
                fontWeight: FontWeight.w600,
                decoration: TextDecoration.underline,
              ),
              recognizer: recognizerFor(url),
            ),
          );
        }
      }

      else if (matchedText.startsWith('**') && matchedText.endsWith('**')) {
        spans.add(
          TextSpan(
            text: matchedText.substring(2, matchedText.length - 2),
            style: defaultStyle.copyWith(fontWeight: FontWeight.bold, color: p.strong),
          ),
        );
      }

      else if (matchedText.startsWith('*') && matchedText.endsWith('*')) {
        spans.add(
          TextSpan(
            text: matchedText.substring(1, matchedText.length - 1),
            style: defaultStyle.copyWith(fontStyle: FontStyle.italic),
          ),
        );
      }

      else if (matchedText.startsWith('`') && matchedText.endsWith('`')) {
        spans.add(
          WidgetSpan(
            alignment: PlaceholderAlignment.middle,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
              margin: AppSpacing.h2,
              decoration: BoxDecoration(
                color: p.surface,
                borderRadius: BorderRadius.circular(4),
                border: Border.all(color: p.border, width: 0.5),
              ),
              child: Text(
                matchedText.substring(1, matchedText.length - 1),
                style: TextStyle(
                  fontFamily: 'Courier',
                  fontSize: 12,
                  color: p.accent,
                ),
              ),
            ),
          ),
        );
      }

      else if (matchedText.startsWith('<') && matchedText.endsWith('>') && matchedText.contains(':')) {
        final RegExp de = RegExp(r'^<a?:([a-zA-Z0-9_]+):(\d+)>$');
        final Match? m = de.firstMatch(matchedText);
        if (m != null) {
          final bool isAnimated = matchedText.startsWith('<a:');
          final String name = m.group(1)!;
          final String id = m.group(2)!;
          final String emojiUrl = 'https://cdn.discordapp.com/emojis/$id.${isAnimated ? "gif" : "png"}?size=48';
          spans.add(
            WidgetSpan(
              alignment: PlaceholderAlignment.middle,
              child: Padding(
                padding: AppSpacing.h2,
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(3),
                  child: Image.network(
                    emojiUrl,
                    width: 18,
                    height: 18,
                    fit: BoxFit.contain,
                    errorBuilder: (context, error, stackTrace) => Text(':$name:', style: AppTypography.caption12),
                  ),
                ),
              ),
            ),
          );
        } else {
          spans.add(TextSpan(text: matchedText, style: defaultStyle));
        }
      }

      else if (matchedText.startsWith('http://') || matchedText.startsWith('https://')) {
        if (MediaImageView.isImageUrl(matchedText)) {
          spans.add(
            WidgetSpan(
              alignment: PlaceholderAlignment.middle,
              child: Padding(
                padding: AppSpacing.v4,
                child: MediaImageView(imageUrl: matchedText, maxHeight: 220),
              ),
            ),
          );
        } else {
          spans.add(
            TextSpan(
              text: '$matchedText ↗',
              style: defaultStyle.copyWith(
                color: p.link,
                fontWeight: FontWeight.w500,
                decoration: TextDecoration.underline,
              ),
              recognizer: recognizerFor(matchedText),
            ),
          );
        }
      }
      lastIndex = match.end;
    }

    if (lastIndex < text.length) {
      spans.add(TextSpan(text: text.substring(lastIndex), style: defaultStyle));
    }

    return TextSpan(children: spans);
  }
}
