import 'dart:async';
import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/foundation.dart';
import 'package:uuid/uuid.dart';
import '../models/dawrak_models.dart';
import 'api_client.dart';
import 'local_storage_service.dart';

class SyncService extends ChangeNotifier {
  final ApiClient api;
  final LocalStorageService storage;
  final Uuid _uuid = const Uuid();

  List<OfflineAction> _actions = [];
  bool _isSyncing = false;
  bool _isOnline = true;
  StreamSubscription<List<ConnectivityResult>>? _connSub;

  SyncService({required this.api, required this.storage}) {
    _actions = storage.loadOfflineQueue();
    _initConnectivity();
  }

  List<OfflineAction> get actions => List.unmodifiable(_actions);
  bool get isSyncing => _isSyncing;
  bool get isOnline => _isOnline;

  int get pendingCount => _actions.where((a) => a.status == 'pending').length;
  int get conflictCount => _actions.where((a) => a.status == 'conflict').length;

  Future<void> _initConnectivity() async {
    try {
      final initial = await Connectivity().checkConnectivity();
      _isOnline = !initial.contains(ConnectivityResult.none);
      notifyListeners();

      _connSub = Connectivity().onConnectivityChanged.listen((results) {
        final nowOnline = !results.contains(ConnectivityResult.none);
        final becameOnline = !_isOnline && nowOnline;
        _isOnline = nowOnline;
        notifyListeners();

        if (becameOnline && pendingCount > 0) {
          syncPendingActions();
        }
      });
    } catch (_) {
      // Fallback if connectivity plugin is unavailable on desktop/test
    }
  }

  Future<void> enqueueAction({
    required String type,
    required String label,
    required Map<String, dynamic> payload,
    String? existingIdempotencyKey,
  }) async {
    final action = OfflineAction(
      id: _uuid.v4(),
      type: type,
      idempotencyKey: existingIdempotencyKey ?? _uuid.v4(),
      label: label,
      payload: payload,
      createdAt: DateTime.now().toIso8601String(),
      status: 'pending',
    );
    _actions = [action, ..._actions];
    await storage.saveOfflineQueue(_actions);
    notifyListeners();
  }

  Future<({int synced, int conflicts, int remaining})> syncPendingActions() async {
    if (_isSyncing) {
      return (synced: 0, conflicts: 0, remaining: pendingCount);
    }
    _isSyncing = true;
    notifyListeners();

    var synced = 0;
    var conflicts = 0;
    // Replay oldest pending actions first so verify_arrival runs before complete_fueling
    final updated = List<OfflineAction>.from(_actions);
    final orderedIndexes = <int>[];
    for (var i = updated.length - 1; i >= 0; i--) {
      if (updated[i].status == 'pending') {
        orderedIndexes.add(i);
      }
    }

    for (final idx in orderedIndexes) {
      final item = updated[idx];
      try {
        if (item.type == 'verify_arrival') {
          await api.verifyArrival(
            code: item.payload['code'].toString(),
            plateNumber: item.payload['plateNumber'].toString(),
          );
        } else if (item.type == 'complete_fueling') {
          await api.completeFueling(
            bookingId: (item.payload['bookingId'] as num).toInt(),
            liters: (item.payload['liters'] as num).toDouble(),
            idempotencyKey: item.idempotencyKey,
            isManualException: item.payload['isManualException'] == true,
            exceptionReason: item.payload['exceptionReason']?.toString(),
          );
        } else if (item.type == 'manual_exception') {
          await api.recordManualException(
            allocationId: (item.payload['allocationId'] as num).toInt(),
            plateNumber: item.payload['plateNumber'].toString(),
            liters: (item.payload['liters'] as num).toDouble(),
            reason: item.payload['reason'].toString(),
          );
        }
        updated[idx] = item.copyWith(status: 'synced', errorMessage: null);
        synced += 1;
      } on NetworkUnavailableException {
        // Network dropped mid-sync; keep remaining items pending
        _isOnline = false;
        break;
      } on ApiException catch (e) {
        // Server enforces rules: record conflict clearly without breaking rules
        updated[idx] = item.copyWith(status: 'conflict', errorMessage: e.message);
        conflicts += 1;
      }
    }

    _actions = updated;
    await storage.saveOfflineQueue(_actions);
    _isSyncing = false;
    notifyListeners();

    return (synced: synced, conflicts: conflicts, remaining: pendingCount);
  }

  Future<void> clearFinishedActions() async {
    _actions = _actions.where((a) => a.status == 'pending').toList();
    await storage.saveOfflineQueue(_actions);
    notifyListeners();
  }

  Future<void> removeAction(String id) async {
    _actions = _actions.where((a) => a.id != id).toList();
    await storage.saveOfflineQueue(_actions);
    notifyListeners();
  }

  @override
  void dispose() {
    _connSub?.cancel();
    super.dispose();
  }
}
