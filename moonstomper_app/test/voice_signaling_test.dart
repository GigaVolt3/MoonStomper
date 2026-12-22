import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/services/voice_protocol.dart';
import 'package:moonstomper_app/core/services/voice_signaling.dart';

class _Call {
  _Call(this.path, this.body);
  final String path;
  final dynamic body;
}

class _FakeApi implements VoiceApi {
  _FakeApi() {
    _events = StreamController<String>.broadcast();
  }

  final List<_Call> calls = <_Call>[];
  late StreamController<String> _events;
  dynamic Function(String path, dynamic body)? onPost;
  dynamic Function(String path)? onGet;

  @override
  Future<dynamic> get(String path) async {
    calls.add(_Call(path, null));
    return onGet?.call(path);
  }

  @override
  Future<dynamic> post(String path, {dynamic body}) async {
    calls.add(_Call(path, body));
    return onPost?.call(path, body);
  }

  @override
  Stream<String> openEvents(String path) {
    calls.add(_Call(path, null));
    return _events.stream;
  }

  void emit(String data) => _events.add(data);

  List<_Call> callsTo(String fragment) =>
      calls.where((_Call c) => c.path.contains(fragment)).toList();
}

void main() {
  test('join posts canonical room with identity and opens SSE + inbox', () async {
    final _FakeApi api = _FakeApi();
    api.onPost = (String path, dynamic body) {
      if (path.endsWith('/join')) {
        return <String, dynamic>{
          'peerId': 'me',
          'peers': <dynamic>[
            <String, dynamic>{
              'peerId': 'me',
              'username': 'Me',
            },
            <String, dynamic>{
              'peerId': 'them',
              'username': 'Them',
            },
          ],
          'tree': <String, dynamic>{
            'parent': <String, dynamic>{'them': 'me'},
          },
        };
      }
      return <String, dynamic>{'ok': true};
    };
    final List<List<VoiceParticipant>> rosters = <List<VoiceParticipant>>[];
    final VoiceSignalingClient sig = VoiceSignalingClient(
      api: api,
      room: kVoiceRoom,
      inboxInterval: const Duration(days: 1),
      onRoster: (List<VoiceParticipant> p, VoiceTree t) => rosters.add(p),
    );
    final VoiceJoinResult res = await sig.join(
      username: 'Me',
      deviceId: 'fl-1',
      isMobile: false,
      guildId: 'g1',
      channelId: '123',
    );

    expect(res.peerId, 'me');
    expect(res.peers, hasLength(1));
    expect(rosters.last.map((VoiceParticipant p) => p.peerId),
        <String>['them']);
    final _Call join = api.callsTo('/join').single;
    expect(join.path, '/api/beta/voice/vc-beta/join');
    expect((join.body as Map<String, dynamic>)['deviceId'], 'fl-1');
    expect(join.body['username'], 'Me');
    expect(join.body['guildId'], 'g1');
    expect(join.body['channelId'], '123');
    expect(api.callsTo('/events').single.path,
        '/api/beta/voice/vc-beta/events?peerId=me');

    await sig.leave();
  });

  test('inbox and SSE frames are deduped by signal id', () async {
    final _FakeApi api = _FakeApi();
    int seq = 0;
    api.onPost = (String path, dynamic body) {
      if (path.endsWith('/join')) {
        return <String, dynamic>{
          'peerId': 'me',
          'peers': <dynamic>[],
          'tree': <String, dynamic>{},
        };
      }
      return <String, dynamic>{'ok': true};
    };
    api.onGet = (String path) => <String, dynamic>{
          'signals': <dynamic>[
            <String, dynamic>{
              'id': ++seq,
              'from': 'them',
              'to': 'me',
              'type': 'offer',
              'payload': <String, dynamic>{'sdp': 'v=0'},
            },
          ],
          'peers': <dynamic>[],
          'tree': <String, dynamic>{},
        };
    final List<VoiceSignal> got = <VoiceSignal>[];
    final VoiceSignalingClient sig = VoiceSignalingClient(
      api: api,
      room: kVoiceRoom,
      inboxInterval: const Duration(days: 1),
      onSignal: got.add,
    );
    await sig.join(username: 'Me');

    await sig.pollOnce();
    expect(got, hasLength(1));


    api.emit('{"type":"signal","signal":{"id":1,"from":"them",'
        '"to":"me","type":"offer","payload":{"sdp":"v=0"}}}');
    await Future<void>.delayed(Duration.zero);
    expect(got, hasLength(1));


    api.emit('{"type":"signal","signal":{"id":2,"from":"them",'
        '"to":"*","type":"candidate","payload":{"candidate":"c"}}}');
    api.emit('{"type":"signal","signal":{"id":3,"from":"me",'
        '"to":"me","type":"answer","payload":{}}}');
    await Future<void>.delayed(Duration.zero);
    expect(got, hasLength(2));
    expect(got.last.type, 'candidate');
    expect(got.last.id, 2);


    List<VoiceParticipant>? roster;
    final VoiceSignalingClient sig2 = VoiceSignalingClient(
      api: api,
      room: kVoiceRoom,
      inboxInterval: const Duration(days: 1),
      onRoster: (List<VoiceParticipant> p, VoiceTree t) => roster = p,
    );
    await sig2.join(username: 'Me');
    api.emit('{"type":"roster","peers":[{"peerId":"other",'
        '"username":"Other"}],"tree":{"parent":{"other":"me"}}}');
    await Future<void>.delayed(Duration.zero);
    expect(roster, hasLength(1));

    await sig.leave();
    await sig2.leave();
  });

  test('frames and polls landing after leave cannot restore an old room', () async {
    final _FakeApi api = _FakeApi();
    api.onPost = (String path, dynamic body) {
      if (path.endsWith('/join')) {
        return <String, dynamic>{
          'peerId': 'me',
          'peers': <dynamic>[],
          'tree': <String, dynamic>{},
        };
      }
      return <String, dynamic>{'ok': true};
    };
    api.onGet = (String path) => <String, dynamic>{
          'signals': <dynamic>[],
          'peers': <dynamic>[
            <String, dynamic>{'peerId': 'ghost', 'username': 'Old Room'},
          ],
          'tree': <String, dynamic>{},
        };
    final List<VoiceParticipant> rosters = <VoiceParticipant>[];
    final List<VoiceSignal> signals = <VoiceSignal>[];
    final VoiceSignalingClient sig = VoiceSignalingClient(
      api: api,
      room: 'vc-old-channel',
      inboxInterval: const Duration(days: 1),
      onRoster: (List<VoiceParticipant> p, VoiceTree _) => rosters.addAll(p),
      onSignal: signals.add,
    );
    await sig.join(username: 'Me');
    await sig.leave();

    api.emit('{"type":"roster","peers":[{"peerId":"ghost",'
        '"username":"Old Room"}],"tree":{}}');
    api.emit('{"type":"signal","signal":{"id":9,"from":"ghost",'
        '"to":"me","type":"offer","payload":{}}}');
    await sig.pollOnce();
    await Future<void>.delayed(Duration.zero);
    expect(rosters, isEmpty);
    expect(signals, isEmpty);
  });

  test('out-of-order ids: SSE id 7 first, inbox id 6 still delivered', () async {
    final _FakeApi api = _FakeApi();
    api.onPost = (String path, dynamic body) {
      if (path.endsWith('/join')) {
        return <String, dynamic>{
          'peerId': 'me',
          'peers': <dynamic>[],
          'tree': <String, dynamic>{},
        };
      }
      return <String, dynamic>{'ok': true};
    };
    api.onGet = (String path) {
      expect(path, contains('since=0'));
      return <String, dynamic>{
        'signals': <dynamic>[
          <String, dynamic>{
            'id': 6,
            'from': 'them',
            'to': 'me',
            'type': 'offer',
            'payload': <String, dynamic>{'sdp': 'v=0'},
          },
          <String, dynamic>{
            'id': 7,
            'from': 'them',
            'to': 'me',
            'type': 'candidate',
            'payload': <String, dynamic>{'candidate': 'c'},
          },
        ],
        'peers': <dynamic>[],
        'tree': <String, dynamic>{},
      };
    };
    final List<VoiceSignal> got = <VoiceSignal>[];
    final VoiceSignalingClient sig = VoiceSignalingClient(
      api: api,
      room: kVoiceRoom,
      inboxInterval: const Duration(days: 1),
      onSignal: got.add,
    );
    await sig.join(username: 'Me');

    api.emit('{"type":"signal","signal":{"id":7,"from":"them",'
        '"to":"me","type":"candidate","payload":{"candidate":"c"}}}');
    await Future<void>.delayed(Duration.zero);
    expect(got.map((VoiceSignal s) => s.id), <int>[7]);

    await sig.pollOnce();
    expect(got.map((VoiceSignal s) => s.id), containsAll(<int>[6, 7]));
    expect(got, hasLength(2));
    await sig.leave();
  });

  test('404 session loss notifies caller so the peer can rejoin', () async {
    final _FakeApi api = _FakeApi();
    api.onPost = (String path, dynamic body) {
      if (path.endsWith('/join')) {
        return <String, dynamic>{
          'peerId': 'me',
          'peers': <dynamic>[],
          'tree': <String, dynamic>{},
        };
      }
      throw const VoiceSessionGone();
    };
    api.onGet = (String path) => throw const VoiceSessionGone();
    final List<String> lost = <String>[];
    final VoiceSignalingClient sig = VoiceSignalingClient(
      api: api,
      room: kVoiceRoom,
      inboxInterval: const Duration(days: 1),
      onSessionLost: lost.add,
    );
    await sig.join(username: 'Me');
    await sig.pollOnce();
    expect(lost, <String>['me']);
    await sig.send(type: 'offer', to: 'them', payload: const <String, dynamic>{});
    expect(lost, hasLength(1));
    await sig.leave();
  });

  test('send and leave emit the exact server envelope', () async {
    final _FakeApi api = _FakeApi();
    api.onPost = (String path, dynamic body) {
      if (path.endsWith('/join')) {
        return <String, dynamic>{
          'peerId': 'me',
          'peers': <dynamic>[],
          'tree': <String, dynamic>{},
        };
      }
      return <String, dynamic>{'ok': true};
    };
    final VoiceSignalingClient sig = VoiceSignalingClient(
      api: api,
      room: kVoiceRoom,
      inboxInterval: const Duration(days: 1),
    );
    await sig.join(username: 'Me');
    await sig.send(
        type: 'candidate',
        to: 'them',
        payload: <String, dynamic>{'candidate': 'c'});
    final _Call sent = api.callsTo('/signal').single;
    expect(sent.path, '/api/beta/voice/vc-beta/signal');
    expect(sent.body['peerId'], 'me');
    expect(sent.body['to'], 'them');
    expect(sent.body['type'], 'candidate');

    await sig.leave();
    final _Call left = api.callsTo('/leave').single;
    expect(left.body['peerId'], 'me');
  });

  test('SSE session loss triggers the rejoin callback', () async {
    final _FakeApi api = _FakeApi();
    api.onPost = (String path, dynamic body) {
      if (path.endsWith('/join')) {
        return <String, dynamic>{
          'peerId': 'me',
          'peers': <dynamic>[],
          'tree': <String, dynamic>{},
        };
      }
      return <String, dynamic>{'ok': true};
    };
    int lost = 0;
    final VoiceSignalingClient sig = VoiceSignalingClient(
      api: api,
      room: kVoiceRoom,
      inboxInterval: const Duration(days: 1),
      onSessionLost: (String previous) => lost++,
    );
    await sig.join(username: 'Me');


    api._events.addError(const VoiceSessionGone());
    await Future<void>.delayed(Duration.zero);
    expect(lost, 1);
    await sig.leave();
  });
}
