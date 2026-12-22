import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/features/chat/chat_logic.dart';
import 'package:moonstomper_app/features/chat/chat_voice_widgets.dart';
import 'package:moonstomper_app/features/messages/messages_models.dart';
import 'package:moonstomper_app/models/chat_message_model.dart';

ChatMessageModel _msg(String content, {List<String> attachments = const []}) {
  return ChatMessageModel(
    id: '1',
    channelId: 'c1',
    authorId: 'u1',
    authorName: 'Sam',
    content: content,
    timestamp: DateTime(2026),
    attachments: attachments,
  );
}

DirectMessageItem _dm(String id, {bool mine = true}) {
  return DirectMessageItem(
    id: id,
    conversationId: 'conv1',
    content: 'hi',
    kind: 'text',
    mine: mine,
    createdAt: int.tryParse(id) ?? 0,
  );
}

void main() {
  group('item 1: user text stays intact', () {
    test('non-media link and question mark are kept', () {
      final MessageMedia r = extractMessageMedia(
        _msg('Read https://example.com/a?x=1&y=2 really?'),
      );
      expect(r.text, contains('https://example.com/a?x=1&y=2'));
      expect(r.text, contains('really?'));
    });

    test('leading question and ex-param text are kept', () {
      final MessageMedia r = extractMessageMedia(_msg('?ex=abc what?'));
      expect(r.text, '?ex=abc what?');
    });

    test('media url shown as attachment is removed from text', () {
      final MessageMedia r = extractMessageMedia(
        _msg('look https://cdn.example.com/pic.png',
            attachments: const ['https://cdn.example.com/pic.png']),
      );
      expect(r.mediaUrls, contains('https://cdn.example.com/pic.png'));
      expect(r.text, 'look');
    });
  });

  group('item 3: receipts update existing messages', () {
    test('seen up to lastRead marks only those, no drop or duplicate', () {
      final List<DirectMessageItem> out = applyReceiptsToMessages(
        [_dm('1'), _dm('2'), _dm('3')],
        lastReadMessageId: 2,
        seen: true,
        marker: 'reader1',
      );
      expect(out.length, 3);
      expect(out.map((m) => m.id), ['1', '2', '3']);
      expect(out[0].seenBy, contains('reader1'));
      expect(out[1].seenBy, contains('reader1'));
      expect(out[2].seenBy, isEmpty);
      expect(out[0].deliveredTo, contains('reader1'));
    });

    test('delivered by id does not mark seen', () {
      final List<DirectMessageItem> out = applyReceiptsToMessages(
        [_dm('5')],
        messageIds: {'5'},
        seen: false,
        marker: 'reader9',
      );
      expect(out.single.deliveredTo, contains('reader9'));
      expect(out.single.seenBy, isEmpty);
      expect(out.length, 1);
    });
  });

  group('item 6: short device ids do not throw', () {
    test('empty, short and long ids', () {
      expect(voiceDeviceFallbackLabel('Microphone', ''), 'Microphone');
      expect(voiceDeviceFallbackLabel('Microphone', 'ab'), 'Microphone ab');
      expect(voiceDeviceFallbackLabel('Speaker', '123456'),
          'Speaker 123456');
      expect(voiceDeviceFallbackLabel('Speaker', '123456789'),
          'Speaker 123456');
    });
  });
}
