import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/models/event_model.dart';

void main() {
  test('old draft status reads as published', () {
    expect(normalizeEventStatus('draft', 'upcoming'), 'published');
    expect(normalizeEventStatus('DRAFT', 'upcoming'), 'published');
    expect(normalizeEventStatus('paused', 'upcoming'), 'paused');
    expect(normalizeEventStatus(null, 'upcoming'), 'upcoming');
    expect(normalizeEventStatus('', 'active'), 'active');
  });
}
