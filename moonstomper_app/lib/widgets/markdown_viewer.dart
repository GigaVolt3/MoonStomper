import 'package:flutter/material.dart';
import '../core/theme/app_colors.dart';
import 'media_view.dart';

class MarkdownViewer extends StatelessWidget {
  final String markdown;
  final TextStyle? baseStyle;

  const MarkdownViewer({
    super.key,
    required this.markdown,
    this.baseStyle,
  });

  @override
  Widget build(BuildContext context) {
    if (markdown.trim().isEmpty) {
      return const Text(
        'No content available for this guide.',
        style: TextStyle(color: AppColors.textMutedDark, fontStyle: FontStyle.italic),
      );
    }

    final List<String> lines = markdown.split('\n');
    final List<Widget> widgets = <Widget>[];

    bool inCodeBlock = false;
    final List<String> codeLines = <String>[];

    for (int i = 0; i < lines.length; i++) {
      final String rawLine = lines[i];
      final String trimmed = rawLine.trim();


      if (trimmed.startsWith('```')) {
        if (inCodeBlock) {

          widgets.add(_buildCodeBlock(codeLines.join('\n')));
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
              style: const TextStyle(
                fontSize: 22,
                fontWeight: FontWeight.w800,
                color: AppColors.goldLight,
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
              style: const TextStyle(
                fontSize: 18,
                fontWeight: FontWeight.w700,
                color: Colors.white,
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
              style: const TextStyle(
                fontSize: 15,
                fontWeight: FontWeight.w600,
                color: AppColors.gold,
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
            margin: const EdgeInsets.symmetric(vertical: 6),
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
            decoration: BoxDecoration(
              color: AppColors.gold.withValues(alpha: 0.08),
              borderRadius: BorderRadius.circular(6),
              border: const Border(
                left: BorderSide(color: AppColors.gold, width: 3.5),
              ),
            ),
            child: Text.rich(
              _parseInlineMarkdown(
                quoteText,
                defaultStyle: const TextStyle(
                  fontSize: 13.5,
                  height: 1.5,
                  fontStyle: FontStyle.italic,
                  color: AppColors.goldLight,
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
                const Padding(
                  padding: EdgeInsets.only(top: 5, right: 8),
                  child: Icon(Icons.circle, size: 6, color: AppColors.gold),
                ),
                Expanded(
                  child: Text.rich(
                    _parseInlineMarkdown(
                      itemText,
                      defaultStyle: const TextStyle(fontSize: 14, height: 1.5, color: AppColors.textPrimaryDark),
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
                  style: const TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.bold,
                    color: AppColors.gold,
                  ),
                ),
                Expanded(
                  child: Text.rich(
                    _parseInlineMarkdown(
                      itemText,
                      defaultStyle: const TextStyle(fontSize: 14, height: 1.5, color: AppColors.textPrimaryDark),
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
              defaultStyle: baseStyle ??
                  const TextStyle(
                    fontSize: 14.5,
                    height: 1.6,
                    color: AppColors.textPrimaryDark,
                  ),
            ),
          ),
        ),
      );
    }

    if (inCodeBlock && codeLines.isNotEmpty) {
      widgets.add(_buildCodeBlock(codeLines.join('\n')));
    }

    return SelectionArea(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: widgets,
      ),
    );
  }

  Widget _buildCodeBlock(String code) {
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.symmetric(vertical: 8),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: AppColors.darkSurface,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: AppColors.darkBorder),
      ),
      child: Text(
        code,
        style: const TextStyle(
          fontFamily: 'Courier',
          fontSize: 12.5,
          height: 1.4,
          color: AppColors.azure,
        ),
      ),
    );
  }


  static TextSpan _parseInlineMarkdown(String text, {required TextStyle defaultStyle}) {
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
              padding: const EdgeInsets.symmetric(vertical: 4),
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
                padding: const EdgeInsets.symmetric(vertical: 4),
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
                color: AppColors.cyan,
                fontWeight: FontWeight.w600,
                decoration: TextDecoration.underline,
              ),
            ),
          );
        }
      }

      else if (matchedText.startsWith('**') && matchedText.endsWith('**')) {
        spans.add(
          TextSpan(
            text: matchedText.substring(2, matchedText.length - 2),
            style: defaultStyle.copyWith(fontWeight: FontWeight.bold, color: Colors.white),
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
              margin: const EdgeInsets.symmetric(horizontal: 2),
              decoration: BoxDecoration(
                color: AppColors.darkSurface,
                borderRadius: BorderRadius.circular(4),
                border: Border.all(color: AppColors.darkBorder, width: 0.5),
              ),
              child: Text(
                matchedText.substring(1, matchedText.length - 1),
                style: const TextStyle(
                  fontFamily: 'Courier',
                  fontSize: 12,
                  color: AppColors.goldLight,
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
                padding: const EdgeInsets.symmetric(horizontal: 2),
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(3),
                  child: Image.network(
                    emojiUrl,
                    width: 18,
                    height: 18,
                    fit: BoxFit.contain,
                    errorBuilder: (context, error, stackTrace) => Text(':$name:', style: const TextStyle(fontSize: 12)),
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
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: MediaImageView(imageUrl: matchedText, maxHeight: 220),
              ),
            ),
          );
        } else {
          spans.add(
            TextSpan(
              text: '$matchedText ↗',
              style: defaultStyle.copyWith(
                color: AppColors.cyan,
                fontWeight: FontWeight.w500,
                decoration: TextDecoration.underline,
              ),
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
