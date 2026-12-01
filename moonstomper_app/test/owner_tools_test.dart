import 'package:flutter_test/flutter_test.dart';
import 'package:moonstomper_app/core/api/api_endpoints.dart';
import 'package:moonstomper_app/features/owner/owner_tools_parsers.dart';

void main() {
  group('Owner tools parity', () {
    test('console, export and cluster routes match web contracts', () {
      expect(ApiEndpoints.ownerConsoleExec, '/api/owner/console/exec');
      expect(
        ApiEndpoints.databaseExport('memory', 'events', 'csv'),
        '/api/database/export/memory/events?format=csv',
      );
      expect(ApiEndpoints.clusterTelemetry, '/api/cluster/telemetry');
      expect(
        ApiEndpoints.clusterPower('suspend', 'oregon'),
        '/api/cluster/suspend/oregon',
      );
      expect(
        ApiEndpoints.clusterNodeDetails('oregon'),
        '/api/cluster/nodes/oregon/details',
      );
      expect(
        ApiEndpoints.clusterNodeLogs('oregon', minutes: 5),
        '/api/cluster/nodes/oregon/logs?minutes=5&limit=200',
      );
    });

    test('parses database browser payloads', () {
      final dynamic payload = <String, dynamic>{
        'columns': <dynamic>['id', 'title'],
        'rows': <dynamic>[
          <String, dynamic>{'id': 1, 'title': 'Raid'},
        ],
        'page': 2,
        'totalPages': 4,
      };
      expect(OwnerToolsParsers.columns(payload), equals(<String>['id', 'title']));
      expect(OwnerToolsParsers.rows(payload).single['title'], 'Raid');
      expect(OwnerToolsParsers.page(payload), 2);
      expect(OwnerToolsParsers.totalPages(payload), 4);
      expect(OwnerToolsParsers.columns(null), isEmpty);
    });

    test('accepts list and map cluster node shapes and log lines', () {
      expect(
        OwnerToolsParsers.nodeIds(<String, dynamic>{
          'nodes': <dynamic>[
            <String, dynamic>{'id': 'a'},
            'b',
          ],
        }),
        equals(<String>['a', 'b']),
      );
      expect(
        OwnerToolsParsers.nodeIds(<String, dynamic>{
          'nodes': <String, dynamic>{'c': <String, dynamic>{}},
        }),
        equals(<String>['c']),
      );
      expect(
        OwnerToolsParsers.logLines(<String, dynamic>{
          'logs': <dynamic>[
            <String, dynamic>{
              'timestamp': '2026-11-26T12:34:56.000Z',
              'message': 'deployed',
            },
          ],
        }),
        equals(<String>['12:34:56 deployed']),
      );
    });
  });
}
