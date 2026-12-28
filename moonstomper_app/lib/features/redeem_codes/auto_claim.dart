import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:window_manager/window_manager.dart';

import '../../state/auth_controller.dart';
import 'redeem_codes_logic.dart';

enum AutoClaimPhase {
  idle,

  /// Waiting for the answer to the Windows permission question.
  starting,

  /// On the way to the code window in the game.
  finding,
  trying,

  /// The game said "too often"; the same code gets another turn.
  waiting,

  /// The game is not in front.
  paused,
  finished,
}

enum ClaimOutcome { claimed, alreadyUsed, notFound, refused, noAnswer }

/// Talks to the native side. Replaced in tests.
abstract class AutoClaimHost {
  bool get isSupported;
  Future<bool> isGameRunning();

  /// Starts the helper, which then connects to [port] and says [token].
  Future<void> launch({required int port, required String token});
  Future<void> bringAppToFront();
}

class WindowsAutoClaimHost implements AutoClaimHost {
  static const MethodChannel _channel =
      MethodChannel('com.moonstomper.chat/code_helper');

  const WindowsAutoClaimHost();

  @override
  bool get isSupported => !kIsWeb && Platform.isWindows;

  @override
  Future<bool> isGameRunning() async =>
      await _channel.invokeMethod<bool>('gameRunning') ?? false;

  @override
  Future<void> launch({required int port, required String token}) =>
      _channel.invokeMethod<void>(
          'launch', <String, Object>{'port': port, 'token': token});

  @override
  Future<void> bringAppToFront() async {
    await windowManager.show();
    await windowManager.focus();
  }
}

/// Lets the helper enter codes in the running game and marks them as used.
///
/// Lives longer than the codes page, so a run goes on while the page is closed.
class AutoClaimController extends ChangeNotifier {
  static final AutoClaimController instance = AutoClaimController();

  /// Windows takes its question away by itself after about two minutes.
  static const Duration _startTimeout = Duration(minutes: 3);
  static final RegExp _plainCode = RegExp(r'^[A-Za-z0-9]{4,32}$');

  final AutoClaimHost host;
  final String? Function() _accountId;

  AutoClaimController({
    this.host = const WindowsAutoClaimHost(),
    String? Function()? accountId,
  }) : _accountId = accountId ?? (() => AuthController.instance.user?.userId);

  AutoClaimPhase _phase = AutoClaimPhase.idle;
  List<String> _codes = <String>[];
  final Map<String, ClaimOutcome> _outcomes = <String, ClaimOutcome>{};
  final Map<String, int> _refusals = <String, int>{};
  final Map<int, Uint8List> _gameMessages = <int, Uint8List>{};
  String? _currentCode;
  String? _problem;

  RedeemCodesController? _book;
  bool _bookIsOurs = false;
  String? _startedBy;
  final List<Future<void>> _marks = <Future<void>>[];

  ServerSocket? _server;
  Socket? _helper;
  Timer? _startTimer;

  bool get isSupported => host.isSupported;
  AutoClaimPhase get phase => _phase;
  bool get isRunning =>
      _phase != AutoClaimPhase.idle && _phase != AutoClaimPhase.finished;
  String? get currentCode => _currentCode;

  /// Why the run ended early, in words for the player.
  String? get problem => _problem;
  int get total => _codes.length;
  int get done => _outcomes.length;
  int count(ClaimOutcome outcome) =>
      _outcomes.values.where((ClaimOutcome o) => o == outcome).length;
  List<String> codesWith(ClaimOutcome outcome) => <String>[
        for (final MapEntry<String, ClaimOutcome> e in _outcomes.entries)
          if (e.value == outcome) e.key,
      ];

  /// Pictures of answers that the helper could not read, for example in
  /// another language, with the codes that got them.
  Map<Uint8List, List<String>> get unreadAnswers => <Uint8List, List<String>>{
        for (final MapEntry<int, Uint8List> message in _gameMessages.entries)
          message.value: <String>[
            for (final MapEntry<String, int> refusal in _refusals.entries)
              if (refusal.value == message.key) refusal.key,
          ],
      }..removeWhere((Uint8List _, List<String> codes) => codes.isEmpty);

  /// The codes that a run would enter.
  static List<String> codesToClaim(RedeemCodesController book,
          {bool includeUsed = false}) =>
      <String>[
        for (final entry in book.allActiveCodes)
          if (_plainCode.hasMatch(entry.code) &&
              !entry.isReported &&
              !entry.isReportedExpired &&
              (includeUsed || !entry.isUsed))
            entry.code,
      ];

  /// The code list of the current run, so a page that opens now shows the same.
  RedeemCodesController? get activeBook => isRunning ? _book : null;

  /// A page that closes calls this. True: the run still needs the list and
  /// throws it away itself later.
  bool keepBook(RedeemCodesController book) {
    if (!isRunning || !identical(book, _book)) return false;
    _bookIsOurs = true;
    return true;
  }

  /// A page that opens during a run calls this: the page owns the list again.
  void giveBackBook() => _bookIsOurs = false;

  Future<void> start(RedeemCodesController book, {bool includeUsed = false}) async {
    if (isRunning || !isSupported) return;
    _codes = codesToClaim(book, includeUsed: includeUsed);
    if (_codes.isEmpty) return;
    _outcomes.clear();
    _refusals.clear();
    _gameMessages.clear();
    _marks.clear();
    _currentCode = null;
    _problem = null;
    _book = book;
    _bookIsOurs = false;
    _startedBy = _accountId();
    _phase = AutoClaimPhase.starting;
    notifyListeners();

    try {
      if (!await host.isGameRunning()) {
        return _finish(problem: 'Start Where Winds Meet first and enter the game.');
      }
      final ServerSocket server =
          await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
      if (!isRunning) {
        await server.close();
        return;
      }
      _server = server;
      final Random random = Random.secure();
      final String token = <String>[
        for (int i = 0; i < 16; i++)
          random.nextInt(256).toRadixString(16).padLeft(2, '0'),
      ].join();
      server.listen((Socket socket) => _accept(socket, token));
      _startTimer = Timer(_startTimeout,
          () => _finish(problem: 'The helper did not start. Try again.'));
      await host.launch(port: server.port, token: token);
    } catch (err) {
      debugPrint('[AutoClaim] Could not start: $err');
      _finish(problem: 'The helper did not start. Try again.');
    }
  }

  void stop() {
    if (!isRunning) return;
    final Socket? helper = _helper;
    if (helper == null) {
      _finish();
      return;
    }
    helper.write('stop\n');
  }

  void dismiss() {
    if (isRunning) return;
    _phase = AutoClaimPhase.idle;
    notifyListeners();
  }

  /// For answers that only the player can read: "these were already used".
  Future<void> markAsUsed(RedeemCodesController book, List<String> codes) async {
    for (final String code in codes) {
      if (await book.markUsed(code) != null) continue;
      _refusals.remove(code);
      _outcomes[code] = ClaimOutcome.alreadyUsed;
      notifyListeners();
    }
  }

  void _accept(Socket socket, String token) {
    bool known = false;
    socket
        .cast<List<int>>()
        .transform(utf8.decoder)
        .transform(const LineSplitter())
        .listen(
      (String line) {
        if (known) return _onLine(line);
        // Only the helper that we started knows the token.
        if (line != 'hello $token' || _helper != null) {
          socket.destroy();
          return;
        }
        known = true;
        _helper = socket;
        _startTimer?.cancel();
        socket.write('${_codes.map((String c) => 'code $c\n').join()}start\n');
        _setPhase(AutoClaimPhase.finding);
      },
      onError: (Object _) {
        if (known) _finish(problem: 'The helper closed unexpectedly.');
      },
      onDone: () {
        if (known) _finish(problem: 'The helper closed unexpectedly.');
      },
      cancelOnError: true,
    );
  }

  void _setPhase(AutoClaimPhase phase) {
    if (!isRunning || _phase == phase) return;
    _phase = phase;
    notifyListeners();
  }

  void _onLine(String line) {
    if (!isRunning) return;
    final List<String> words = line.split(' ');
    switch (words.first) {
      case 'state':
        _setPhase(switch (words.last) {
          'paused' => AutoClaimPhase.paused,
          'waiting' => AutoClaimPhase.waiting,
          _ => AutoClaimPhase.finding,
        });
      case 'trying' when words.length == 2:
        _currentCode = words[1];
        _phase = AutoClaimPhase.trying;
        notifyListeners();
      case 'message' when words.length == 3:
        final int? id = int.tryParse(words[1]);
        if (id != null) _gameMessages[id] = base64Decode(words[2]);
      case 'result' when words.length >= 3:
        _onResult(words[1], words[2], words.length > 3 ? words[3] : null);
      case 'error':
        _problem = _explain(words.last);
      case 'done':
        _finish();
    }
  }

  void _onResult(String code, String kind, String? messageId) {
    if (!_codes.contains(code)) return;
    final ClaimOutcome outcome = switch (kind) {
      'ok' => ClaimOutcome.claimed,
      'used' => ClaimOutcome.alreadyUsed,
      'notFound' => ClaimOutcome.notFound,
      'refused' => ClaimOutcome.refused,
      _ => ClaimOutcome.noAnswer,
    };
    _outcomes[code] = outcome;
    final int? id = int.tryParse(messageId ?? '');
    if (outcome == ClaimOutcome.refused && id != null) _refusals[code] = id;
    if (outcome == ClaimOutcome.claimed || outcome == ClaimOutcome.alreadyUsed) {
      if (_accountId() == _startedBy) {
        _marks.add(_book!.markUsed(code));
      } else {
        // Someone else signed in. Their list must not get these marks.
        _problem = 'Stopped, because the account in the app changed.';
        stop();
      }
    }
    notifyListeners();
  }

  static String _explain(String reason) => switch (reason) {
        'notAllowed' =>
          'Windows did not get your permission, so nothing was entered.',
        'gameClosed' => 'The game was closed.',
        'corner' => 'Stopped: the mouse was in the corner of the screen.',
        'lost' =>
          'Could not find the way to the code window. Leave cutscenes and fights, '
              'or open Settings, Other, Exchange Code in the game yourself. Then try again.',
        'noAnswers' => 'The game stopped answering. Check your connection and try again.',
        'tooOften' =>
          'The game wants a longer break between codes. Try the rest again later.',
        _ => 'The helper did not start. Try again.',
      };

  void _finish({String? problem}) {
    if (!isRunning) return;
    final bool worked = _helper != null;
    _problem ??= problem;
    _phase = AutoClaimPhase.finished;
    _currentCode = null;
    _startTimer?.cancel();
    _helper?.destroy();
    _helper = null;
    unawaited(_server?.close());
    _server = null;
    final RedeemCodesController? book = _book;
    _book = null;
    if (_bookIsOurs) unawaited(Future.wait(_marks).whenComplete(() => book?.dispose()));
    notifyListeners();
    if (worked) {
      unawaited(host.bringAppToFront().catchError((Object err) {
        debugPrint('[AutoClaim] Could not come to the front: $err');
      }));
    }
  }
}
