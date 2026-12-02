import 'package:flutter/material.dart';
import '../../models/chat_message_model.dart';
import '../../core/theme/app_colors.dart';
import '../../widgets/media_view.dart';

// Pure helpers for the chat screen.
//
// PRJ-87 slice 11: moved verbatim from chat_screen.dart.

Color parseRoleColor(String? hex) {
  if (hex == null || hex.isEmpty) return AppColors.textPrimaryDark;
  try {
    final String clean = hex.replaceAll('#', '');
    return Color(int.parse('FF$clean', radix: 16));
  } catch (_) {
    return AppColors.textPrimaryDark;
  }
}

String resolveReplyAuthor(ChatMessageModel msg, List<ChatMessageModel> messages) {
  if (msg.replyAuthor != null &&
      msg.replyAuthor!.trim().isNotEmpty &&
      msg.replyAuthor!.trim().toLowerCase() != 'member') {
    return msg.replyAuthor!.trim();
  }
  if (msg.replyTo != null && msg.replyTo!.isNotEmpty) {
    final String repId = msg.replyTo!.trim();
    for (final ChatMessageModel m in messages) {
      if (m.effectiveId == repId || m.messageId == repId || m.id == repId) {
        if (m.authorName.trim().isNotEmpty &&
            m.authorName.trim().toLowerCase() != 'member') {
          return m.authorName.trim();
        }
      }
    }
  }
  if (msg.replyAuthor != null && msg.replyAuthor!.trim().isNotEmpty) {
    return msg.replyAuthor!.trim();
  }
  return 'Member';
}

String resolveReplyContent(ChatMessageModel msg, List<ChatMessageModel> messages) {
  if (msg.replyContent != null && msg.replyContent!.trim().isNotEmpty) {
    return msg.replyContent!.trim().replaceAll('\n', ' ');
  }
  if (msg.replyTo != null && msg.replyTo!.isNotEmpty) {
    final String repId = msg.replyTo!.trim();
    for (final ChatMessageModel m in messages) {
      if (m.effectiveId == repId || m.messageId == repId || m.id == repId) {
        if (m.content.trim().isNotEmpty) {
          return m.content.trim().replaceAll('\n', ' ');
        }
      }
    }
  }
  return '';
}

List<String> cleanAndDeduplicateMediaUrls(List<String> urls) {
  final Map<String, String> byBasePath = <String, String>{};
  bool hasDirectTenorGiphy = false;

  for (final String u in urls) {
    if (u.contains('media.tenor.com') ||
        u.contains('c.tenor.com') ||
        u.contains('i.giphy.com') ||
        u.contains('media.giphy.com')) {
      hasDirectTenorGiphy = true;
      break;
    }
  }

  for (final String u in urls) {
    if (hasDirectTenorGiphy &&
        (u.contains('tenor.com/view/') || u.contains('giphy.com/gifs/'))) {
      continue;
    }

    final String basePath = u.split('?').first.split('#').first;
    if (byBasePath.containsKey(basePath)) {
      final String existing = byBasePath[basePath]!;
      if (u.contains('?') && !existing.contains('?')) {
        byBasePath[basePath] = u;
      }
    } else {
      byBasePath[basePath] = u;
    }
  }

  return byBasePath.values.toList();
}

/// Collects attachment + inline image URLs and the remaining display text.
class MessageMedia {
  const MessageMedia({required this.mediaUrls, required this.text});

  final List<String> mediaUrls;
  final String text;
}

MessageMedia extractMessageMedia(ChatMessageModel msg) {
  final List<String> rawFound = <String>[...msg.attachments];
  final RegExp urlExp = RegExp(r'''https?://[^\s<>"']+''');
  for (final Match m in urlExp.allMatches(msg.content)) {
    final String u = m.group(0)!;
    if (MediaImageView.isImageUrl(u) && !rawFound.contains(u)) {
      rawFound.add(u);
    }
  }

  final List<String> mediaUrls = cleanAndDeduplicateMediaUrls(rawFound);

  String textToShow = msg.content;
  final List<String> urlsToStrip = <String>[...rawFound]
    ..sort((a, b) => b.length.compareTo(a.length));
  for (final String u in urlsToStrip) {
    textToShow = textToShow.replaceAll(u, '');
  }
  textToShow = textToShow.replaceAll(RegExp(r'''https?://[^\s<>"']+'''), '');
  textToShow = textToShow.replaceAll(
      RegExp(r'\?(?:ex=[0-9a-fA-F]+|[a-zA-Z0-9_=&-]+)+'), '');
  textToShow = textToShow
      .replaceAll(RegExp(r'^[<>&?]+|[<>&?]+$'), '')
      .trim();

  return MessageMedia(mediaUrls: mediaUrls, text: textToShow);
}
