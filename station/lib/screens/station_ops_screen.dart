import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_tts/flutter_tts.dart';
import 'package:uuid/uuid.dart';
import '../models/dawrak_models.dart';
import '../services/api_client.dart';
import '../services/fcm_service.dart';
import '../services/local_storage_service.dart';
import '../services/sync_service.dart';
import '../theme/dawrak_theme.dart';
import 'qr_scanner_screen.dart';
import 'settings_screen.dart';

class StationOpsScreen extends StatefulWidget {
  final AuthUser user;
  final LocalStorageService storage;
  final ApiClient api;
  final SyncService syncService;
  final FcmService? fcmService;
  final bool nightMode;
  final VoidCallback onToggleNightMode;
  final VoidCallback onLogout;

  const StationOpsScreen({
    super.key,
    required this.user,
    required this.storage,
    required this.api,
    required this.syncService,
    this.fcmService,
    required this.nightMode,
    required this.onToggleNightMode,
    required this.onLogout,
  });

  @override
  State<StationOpsScreen> createState() => _StationOpsScreenState();
}

class _StationOpsScreenState extends State<StationOpsScreen> {
  final Uuid _uuid = const Uuid();
  final FlutterTts _tts = FlutterTts();

  int _tabIndex = 0;
  bool _loading = true;
  bool _voiceEnabled = true;
  String? _error;

  StationOverview? _overview;
  List<BroadcastItem> _broadcasts = [];
  final Set<int> _dismissedBroadcastIds = {};
  final Set<int> _notifyingBookingIds = {};
  BookingDetail? _lastVerifiedBooking;
  String _batchVehicleFilter = 'all'; // all | car | motorcycle

  final _verifyCodeCtrl = TextEditingController();
  final _verifyPlateCtrl = TextEditingController();
  bool _verifying = false;

  Timer? _pollTimer;
  Timer? _tickerTimer;
  StreamSubscription<FcmPushPayload>? _fcmSub;

  @override
  void initState() {
    super.initState();
    _voiceEnabled = widget.storage.voiceEnabled;
    _initTts();
    widget.syncService.addListener(_onSyncChanged);
    _refreshOverview();
    _pollTimer = Timer.periodic(const Duration(seconds: 25), (_) {
      if (mounted) _refreshOverview(silent: true);
    });
    _tickerTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted) return;
      final hasCalledBatch =
          (_overview?.batches ?? []).any((b) => (b.status == 'called' || b.status == 'receiving') && b.graceEndsAt != null);
      if (hasCalledBatch) {
        setState(() {});
      }
    });
    _fcmSub = widget.fcmService?.foregroundMessages.listen((push) {
      if (!mounted) return;
      HapticFeedback.heavyImpact();
      _showSnack(
        push.body.isNotEmpty ? '${push.title}: ${push.body}' : push.title,
        isError: push.type.contains('emergency'),
      );
      _refreshOverview(silent: true);
    });
  }

  @override
  void dispose() {
    _fcmSub?.cancel();
    _pollTimer?.cancel();
    _tickerTimer?.cancel();
    widget.syncService.removeListener(_onSyncChanged);
    _verifyCodeCtrl.dispose();
    _verifyPlateCtrl.dispose();
    _tts.stop();
    super.dispose();
  }

  Future<void> _initTts() async {
    try {
      await _tts.setLanguage('ar');
      await _tts.setSpeechRate(0.46);
      await _tts.setPitch(1.0);
    } catch (_) {
      // Ignore TTS initialization errors on unsupported devices
    }
  }

  Future<void> _speakPlate(String plate) async {
    if (!_voiceEnabled || plate.trim().isEmpty) return;
    try {
      await _tts.stop();
      await _tts.speak('تم التحقق. لوحة رقم $plate');
    } catch (_) {
      // Ignore TTS playback error
    }
  }

  void _onSyncChanged() {
    if (mounted) setState(() {});
  }

  Future<void> _refreshOverview({bool silent = false}) async {
    if (!silent) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }
    try {
      final results = await Future.wait([
        widget.api.fetchStationOverview(),
        widget.api.fetchBroadcasts().catchError((_) => <BroadcastItem>[]),
      ]);
      if (!mounted) return;
      setState(() {
        _overview = results[0] as StationOverview;
        _broadcasts = results[1] as List<BroadcastItem>;
        _loading = false;
        _error = null;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = silent ? null : e.toString();
      });
    }
  }

  void _showSnack(String msg, {bool isError = false}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(msg, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w600)),
        backgroundColor: isError ? DawrakColors.danger : DawrakColors.primaryTeal,
      ),
    );
  }

  void _openSettingsScreen() {
    Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => SettingsScreen(
          user: widget.user,
          storage: widget.storage,
          api: widget.api,
          fcmService: widget.fcmService,
          nightMode: widget.nightMode,
          onToggleNightMode: widget.onToggleNightMode,
          onLogout: widget.onLogout,
          voiceEnabled: _voiceEnabled,
          onVoiceChanged: (v) {
            if (mounted) setState(() => _voiceEnabled = v);
          },
        ),
      ),
    );
  }

  // ---------------------------------------------------------------------------
  // Step 1: Allocation Controls & Emergency Stop
  // ---------------------------------------------------------------------------

  Future<void> _triggerAllocationAction(String action, String title, String prompt) async {
    final alloc = _overview?.activeAllocation;
    if (alloc == null) return;
    final reasonCtrl = TextEditingController();

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(title),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(prompt),
            const SizedBox(height: 12),
            TextField(
              controller: reasonCtrl,
              decoration: const InputDecoration(
                labelText: 'السبب (اختياري ويُسجّل في التدقيق)',
              ),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('تراجع')),
          ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: action == 'emergency-stop' || action == 'close'
                  ? DawrakColors.danger
                  : DawrakColors.primaryTeal,
              foregroundColor: Colors.white,
            ),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('تأكيد'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;

    try {
      await HapticFeedback.heavyImpact();
      final msg = await widget.api.controlAllocation(
        allocationId: alloc.id,
        action: action,
        reason: reasonCtrl.text.trim(),
      );
      _showSnack(msg);
      await _refreshOverview();
    } catch (e) {
      _showSnack(e.toString(), isError: true);
    }
  }

  Future<void> _openCreateAllocationSheet() async {
    final ov = _overview;
    final totalLitersCtrl = TextEditingController(text: '4000');
    final carShareCtrl = TextEditingController(text: '${ov?.defaultCarSharePercent ?? 75}');
    final maxCarCtrl = TextEditingController(text: '${ov?.defaultMaxLitersCar ?? 40}');
    final maxMotoCtrl = TextEditingController(text: '${ov?.defaultMaxLitersMotorcycle ?? 12}');
    final pumpsCarCtrl = TextEditingController(text: '2');
    final pumpsMotoCtrl = TextEditingController(text: '1');
    final durationHoursCtrl = TextEditingController(text: '6');
    var fuelType = 'petrol';
    Map<String, dynamic>? previewPlan;
    var busy = false;

    Map<String, dynamic> buildPayload() {
      final now = DateTime.now();
      final hours = int.tryParse(durationHoursCtrl.text.trim()) ?? 6;
      return {
        'fuelType': fuelType,
        'totalLiters': int.tryParse(totalLitersCtrl.text.trim()) ?? 4000,
        'carSharePercent': int.tryParse(carShareCtrl.text.trim()) ?? 75,
        'maxLitersCar': int.tryParse(maxCarCtrl.text.trim()) ?? 40,
        'maxLitersMotorcycle': int.tryParse(maxMotoCtrl.text.trim()) ?? 12,
        'pumpsCar': int.tryParse(pumpsCarCtrl.text.trim()) ?? 2,
        'pumpsMotorcycle': int.tryParse(pumpsMotoCtrl.text.trim()) ?? 1,
        'avgMinutesCar': 3,
        'avgMinutesMotorcycle': 2,
        'batchDurationMinutes': ov?.defaultBatchDurationMinutes ?? 15,
        'safetyCapPerBatch': 12,
        'startsAt': now.toIso8601String(),
        'endsAt': now.add(Duration(hours: hours.clamp(1, 24))).toIso8601String(),
      };
    }

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(24))),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) {
          return Padding(
            padding: EdgeInsets.fromLTRB(20, 16, 20, 20 + MediaQuery.of(ctx).viewInsets.bottom),
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text('فتح حصة وقود جديدة', style: Theme.of(ctx).textTheme.titleLarge),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Expanded(
                        child: ChoiceChip(
                          label: const Center(child: Text('بترول')),
                          selected: fuelType == 'petrol',
                          onSelected: (_) => setModalState(() => fuelType = 'petrol'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: ChoiceChip(
                          label: const Center(child: Text('ديزل')),
                          selected: fuelType == 'diesel',
                          onSelected: (_) => setModalState(() => fuelType = 'diesel'),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: totalLitersCtrl,
                          keyboardType: TextInputType.number,
                          decoration: const InputDecoration(labelText: 'الكمية الكلية (لتر)'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: durationHoursCtrl,
                          keyboardType: TextInputType.number,
                          decoration: const InputDecoration(labelText: 'ساعات العمل'),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: carShareCtrl,
                          keyboardType: TextInputType.number,
                          decoration: const InputDecoration(labelText: 'نسبة السيارات (%)'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: pumpsCarCtrl,
                          keyboardType: TextInputType.number,
                          decoration: const InputDecoration(labelText: 'طرمبات السيارات'),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: maxCarCtrl,
                          keyboardType: TextInputType.number,
                          decoration: const InputDecoration(labelText: 'سقف السيارة (لتر)'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: maxMotoCtrl,
                          keyboardType: TextInputType.number,
                          decoration: const InputDecoration(labelText: 'سقف الدراجة (لتر)'),
                        ),
                      ),
                    ],
                  ),
                  if (previewPlan != null) ...[
                    const SizedBox(height: 12),
                    Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: DawrakColors.softSuccessBg(ctx),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: DawrakColors.softSuccessFg(ctx)),
                      ),
                      child: Text(
                        'معاينة الدفعات: ${previewPlan!['totalBatches']} دفعة · '
                        'سيارات: ${(previewPlan!['car']?['totalVehicles'] ?? 0)} · '
                        'دراجات: ${(previewPlan!['motorcycle']?['totalVehicles'] ?? 0)} · '
                        'احتياطي الطوارئ: ${(previewPlan!['emergency']?['reserveLiters'] ?? 0)} لتر',
                        style: TextStyle(
                          color: DawrakColors.softSuccessFg(ctx),
                          fontWeight: FontWeight.w700,
                          fontSize: 13,
                        ),
                      ),
                    ),
                  ],
                  const SizedBox(height: 16),
                  Row(
                    children: [
                      Expanded(
                        child: OutlinedButton(
                          onPressed: busy
                              ? null
                              : () async {
                                  setModalState(() => busy = true);
                                  try {
                                    final plan = await widget.api.previewAllocation(buildPayload());
                                    setModalState(() {
                                      previewPlan = plan;
                                      busy = false;
                                    });
                                  } catch (e) {
                                    _showSnack(e.toString(), isError: true);
                                    setModalState(() => busy = false);
                                  }
                                },
                          child: const Text('معاينة الدفعات'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: ElevatedButton(
                          onPressed: busy
                              ? null
                              : () async {
                                  setModalState(() => busy = true);
                                  try {
                                    final msg = await widget.api.createAllocation(buildPayload());
                                    if (ctx.mounted) Navigator.pop(ctx);
                                    await HapticFeedback.mediumImpact();
                                    _showSnack(msg);
                                    await _refreshOverview();
                                  } catch (e) {
                                    _showSnack(e.toString(), isError: true);
                                    setModalState(() => busy = false);
                                  }
                                },
                          child: const Text('نشر وفتح الحصة'),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }

  // ---------------------------------------------------------------------------
  // Step 3: Camera QR Scan & Plate Verification
  // ---------------------------------------------------------------------------

  Future<void> _openCameraScanner() async {
    final scanned = await Navigator.of(context).push<String>(
      MaterialPageRoute(builder: (_) => const QrScannerScreen()),
    );
    if (scanned == null || scanned.trim().isEmpty || !mounted) return;

    final clean = scanned.trim().toUpperCase();
    _verifyCodeCtrl.text = clean;

    final match = _overview?.activeBatchBookings
        .cast<StationBatchBooking?>()
        .firstWhere(
          (b) => b != null && (b.qrToken.toUpperCase() == clean || b.manualCode == clean),
          orElse: () => null,
        );
    await HapticFeedback.mediumImpact();
    if (match != null) {
      _verifyPlateCtrl.text = match.plateNumber;
      await _speakPlate(match.plateNumber);
      _showSnack('تم التقاط الرمز — طابق اللوحة فعلياً (${match.plateNumber}) ثم اضغط تأكيد الوصول.');
    } else {
      _showSnack('تم التقاط رمز QR. أدخل رقم اللوحة الفعلية للمطابقة.');
    }
  }

  void _pickBookingForVerification(StationBatchBooking bk) {
    _verifyCodeCtrl.text = bk.manualCode;
    _verifyPlateCtrl.text = bk.plateNumber;
    HapticFeedback.selectionClick();
    _speakPlate(bk.plateNumber);
    setState(() => _tabIndex = 2);
  }

  Future<void> _submitVerifyArrival() async {
    final code = _verifyCodeCtrl.text.trim();
    final plate = _verifyPlateCtrl.text.trim();
    if (code.isEmpty || plate.isEmpty) {
      _showSnack('يرجى مسح QR أو إدخال الرمز اليدوي مع رقم اللوحة.', isError: true);
      return;
    }

    setState(() => _verifying = true);
    try {
      final res = await widget.api.verifyArrival(code: code, plateNumber: plate);
      if (!mounted) return;
      await HapticFeedback.mediumImpact();
      setState(() {
        _lastVerifiedBooking = res.booking;
        _verifyCodeCtrl.clear();
        _verifyPlateCtrl.clear();
      });
      await _speakPlate(res.booking.plateNumber);
      _showSnack(res.message);
      await _refreshOverview(silent: true);
    } on NetworkUnavailableException {
      await _offerOfflineQueue(
        type: 'verify_arrival',
        label: 'تحقق وصول للوحة $plate (رمز: $code)',
        payload: {'code': code, 'plateNumber': plate},
      );
    } catch (e) {
      _showSnack(e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _verifying = false);
    }
  }

  // ---------------------------------------------------------------------------
  // Step 4: Rapid Pump Logger, Manual Exceptions & Offline Queue
  // ---------------------------------------------------------------------------

  Future<void> _openFuelingDialog({
    required int bookingId,
    required String plateNumber,
    required int maxLiters,
  }) async {
    final litersCtrl = TextEditingController(text: '$maxLiters');
    final exceptionCtrl = TextEditingController();
    var isException = false;
    var submitting = false;

    final presets = <int>{10, 20, 30, maxLiters}.where((v) => v <= maxLiters || v == maxLiters).toList()..sort();

    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlgState) => AlertDialog(
          title: Text('تسجيل تعبئة · $plateNumber'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text('السقف المعتمد للمركبة: $maxLiters لتر', style: const TextStyle(fontWeight: FontWeight.w700)),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: presets
                      .map(
                        (liters) => ActionChip(
                          label: Text(liters == maxLiters ? 'السقف ($liters لتر)' : '$liters لتر'),
                          onPressed: () {
                            HapticFeedback.selectionClick();
                            setDlgState(() => litersCtrl.text = '$liters');
                          },
                        ),
                      )
                      .toList(),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: litersCtrl,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  decoration: const InputDecoration(labelText: 'الكمية الفعلية (لتر)'),
                ),
                const SizedBox(height: 8),
                CheckboxListTile(
                  contentPadding: EdgeInsets.zero,
                  value: isException,
                  onChanged: (v) => setDlgState(() => isException = v ?? false),
                  title: const Text('استثناء تجاوز السقف (يتطلب سبباً)'),
                ),
                if (isException)
                  TextField(
                    controller: exceptionCtrl,
                    decoration: const InputDecoration(labelText: 'سبب الاستثناء (يظهر لشركة النفط)'),
                  ),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('إلغاء')),
            ElevatedButton(
              onPressed: submitting
                  ? null
                  : () async {
                      final liters = double.tryParse(litersCtrl.text.trim()) ?? 0;
                      if (liters <= 0) {
                        _showSnack('أدخل كمية صحيحة.', isError: true);
                        return;
                      }
                      final idempKey = _uuid.v4();
                      setDlgState(() => submitting = true);
                      try {
                        final msg = await widget.api.completeFueling(
                          bookingId: bookingId,
                          liters: liters,
                          idempotencyKey: idempKey,
                          isManualException: isException,
                          exceptionReason: exceptionCtrl.text.trim(),
                        );
                        if (ctx.mounted) Navigator.pop(ctx);
                        await HapticFeedback.mediumImpact();
                        if (mounted && _lastVerifiedBooking?.id == bookingId) {
                          setState(() => _lastVerifiedBooking = null);
                        }
                        _showSnack(msg);
                        await _refreshOverview(silent: true);
                      } on NetworkUnavailableException {
                        if (ctx.mounted) Navigator.pop(ctx);
                        await _offerOfflineQueue(
                          type: 'complete_fueling',
                          label: 'تعبئة $liters لتر للوحة $plateNumber',
                          idempotencyKey: idempKey,
                          payload: {
                            'bookingId': bookingId,
                            'liters': liters,
                            'isManualException': isException,
                            'exceptionReason': exceptionCtrl.text.trim(),
                          },
                        );
                      } catch (e) {
                        _showSnack(e.toString(), isError: true);
                        setDlgState(() => submitting = false);
                      }
                    },
              child: const Text('تأكيد التعبئة وإغلاق الدور'),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _openManualExceptionSheet() async {
    final alloc = _overview?.activeAllocation;
    if (alloc == null) {
      _showSnack('لا توجد حصة نشطة لتسجيل استثناء عليها.', isError: true);
      return;
    }

    final plateCtrl = TextEditingController();
    final litersCtrl = TextEditingController(text: '20');
    final reasonCtrl = TextEditingController();
    var submitting = false;

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(24))),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) => Padding(
          padding: EdgeInsets.fromLTRB(20, 16, 20, 20 + MediaQuery.of(ctx).viewInsets.bottom),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text('تعبئة استثنائية خارج الدور (تُبلّغ للإدارة)', style: Theme.of(ctx).textTheme.titleLarge),
              const SizedBox(height: 6),
              Text(
                'قاعدة «لا تعبئة خارج النظام»: يُسجل الاستثناء فوراً في سجل التدقيق ويظهر لشركة النفط.',
                style: Theme.of(ctx).textTheme.bodyMedium,
              ),
              const SizedBox(height: 14),
              TextField(
                controller: plateCtrl,
                decoration: const InputDecoration(labelText: 'رقم اللوحة'),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: litersCtrl,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                decoration: const InputDecoration(labelText: 'الكمية باللتر'),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: reasonCtrl,
                maxLines: 2,
                decoration: const InputDecoration(labelText: 'السبب المكتوب (إلزامي، 5 أحرف على الأقل)'),
              ),
              const SizedBox(height: 16),
              ElevatedButton(
                style: ElevatedButton.styleFrom(
                  backgroundColor: DawrakColors.warning,
                  foregroundColor: Colors.white,
                ),
                onPressed: submitting
                    ? null
                    : () async {
                        final plate = plateCtrl.text.trim();
                        final liters = double.tryParse(litersCtrl.text.trim()) ?? 0;
                        final reason = reasonCtrl.text.trim();
                        if (plate.isEmpty || liters <= 0 || reason.length < 5) {
                          _showSnack('أكمل رقم اللوحة والكمية وسبباً واضحاً.', isError: true);
                          return;
                        }
                        setModalState(() => submitting = true);
                        try {
                          final msg = await widget.api.recordManualException(
                            allocationId: alloc.id,
                            plateNumber: plate,
                            liters: liters,
                            reason: reason,
                          );
                          if (ctx.mounted) Navigator.pop(ctx);
                          await HapticFeedback.mediumImpact();
                          _showSnack(msg);
                          await _refreshOverview(silent: true);
                        } on NetworkUnavailableException {
                          if (ctx.mounted) Navigator.pop(ctx);
                          await _offerOfflineQueue(
                            type: 'manual_exception',
                            label: 'استثناء يدوي للوحة $plate ($liters لتر)',
                            payload: {
                              'allocationId': alloc.id,
                              'plateNumber': plate,
                              'liters': liters,
                              'reason': reason,
                            },
                          );
                        } catch (e) {
                          _showSnack(e.toString(), isError: true);
                          setModalState(() => submitting = false);
                        }
                      },
                child: const Text('تسجيل الاستثناء وخصم الكمية'),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Future<void> _offerOfflineQueue({
    required String type,
    required String label,
    required Map<String, dynamic> payload,
    String? idempotencyKey,
  }) async {
    if (!mounted) return;
    final save = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('انقطع الاتصال بالسيرفر'),
        content: Text(
          'تعذر إرسال العملية الآن:\n$label\n\nهل تريد حفظها في طابور المزامنة المحلي بمفتاح منع التكرار (Idempotency) لإرسالها تلقائياً فور عودة الإنترنت؟',
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
          ElevatedButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('حفظ للمزامنة')),
        ],
      ),
    );
    if (save == true) {
      await widget.syncService.enqueueAction(
        type: type,
        label: label,
        payload: payload,
        existingIdempotencyKey: idempotencyKey,
      );
      _showSnack('تم حفظ العملية في طابور المزامنة وستُرسل فور عودة الإنترنت.');
    }
  }

  Future<void> _runManualSync() async {
    final result = await widget.syncService.syncPendingActions();
    if (!mounted) return;
    _showSnack(
      'المزامنة: نُفّذت ${result.synced} · تعارضات ${result.conflicts} · متبقية ${result.remaining}',
      isError: result.conflicts > 0,
    );
    if (result.synced > 0) {
      await _refreshOverview(silent: true);
    }
  }

  BroadcastItem? get _pinnedBroadcast {
    return _broadcasts
        .cast<BroadcastItem?>()
        .firstWhere((b) => b != null && (b.isUrgent || !_dismissedBroadcastIds.contains(b.id)), orElse: () => null);
  }

  @override
  Widget build(BuildContext context) {
    final stationTitle = _overview?.stationName ?? widget.user.stationName ?? 'تشغيل المحطة';
    final pendingSync = widget.syncService.pendingCount;
    final pinned = _pinnedBroadcast;

    return Scaffold(
      appBar: AppBar(
        title: Row(
          children: [
            Container(
              width: 34,
              height: 34,
              padding: const EdgeInsets.all(2),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(9),
                border: Border.all(color: DawrakColors.border(context)),
              ),
              child: ClipRRect(
                borderRadius: BorderRadius.circular(7),
                child: Image.asset('assets/ypc_logo.png', fit: BoxFit.contain),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(stationTitle, overflow: TextOverflow.ellipsis),
                  Text(
                    '${widget.user.roleLabel} · ${widget.user.name}',
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(fontSize: 11.5),
                  ),
                ],
              ),
            ),
          ],
        ),
        actions: [
          IconButton(
            tooltip: widget.nightMode ? 'الوضع النهاري الساطع (للشمس)' : 'الوضع الليلي للمحطة',
            onPressed: widget.onToggleNightMode,
            icon: Icon(
              widget.nightMode ? Icons.wb_sunny_outlined : Icons.dark_mode_outlined,
              color: DawrakColors.accent(context),
            ),
          ),
          IconButton(
            tooltip: 'تحديث',
            onPressed: () => _refreshOverview(),
            icon: const Icon(Icons.refresh),
          ),
          IconButton(
            tooltip: 'الإعدادات',
            onPressed: _openSettingsScreen,
            icon: const Icon(Icons.settings_outlined),
          ),
        ],
      ),
      body: Column(
        children: [
          if (!widget.syncService.isOnline || pendingSync > 0)
            Material(
              color: !widget.syncService.isOnline ? DawrakColors.softWarningBg(context) : DawrakColors.primaryTeal,
              child: InkWell(
                onTap: () => setState(() => _tabIndex = 3),
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                  child: Row(
                    children: [
                      Icon(
                        !widget.syncService.isOnline ? Icons.wifi_off : Icons.sync,
                        size: 18,
                        color: !widget.syncService.isOnline ? DawrakColors.softWarningFg(context) : Colors.white,
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          !widget.syncService.isOnline
                              ? 'لا يوجد اتصال بالإنترنت · عمليات محفوظة للمزامنة: $pendingSync'
                              : 'توجد $pendingSync عمليات بانتظار المزامنة — اضغط للمزامنة الآن',
                          style: TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w700,
                            color: !widget.syncService.isOnline ? DawrakColors.softWarningFg(context) : Colors.white,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          if (pinned != null) _buildBroadcastBanner(pinned),
          if (_error != null)
            Container(
              width: double.infinity,
              color: DawrakColors.softDangerBg(context),
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
              child: Text(
                _error!,
                style: TextStyle(color: DawrakColors.softDangerFg(context), fontSize: 13),
              ),
            ),
          Expanded(
            child: _loading && _overview == null
                ? const Center(child: CircularProgressIndicator())
                : RefreshIndicator(
                    onRefresh: _refreshOverview,
                    child: IndexedStack(
                      index: _tabIndex,
                      children: [
                        _buildAllocationControlTab(),
                        _buildBatchesTab(),
                        _buildVerifyScannerTab(),
                        _buildFuelingAndSyncTab(),
                      ],
                    ),
                  ),
          ),
        ],
      ),
      bottomNavigationBar: Container(
        decoration: BoxDecoration(
          color: DawrakColors.chrome(context),
          border: Border(
            top: BorderSide(color: DawrakColors.border(context), width: 1),
          ),
        ),
        child: NavigationBar(
          selectedIndex: _tabIndex,
          onDestinationSelected: (i) => setState(() => _tabIndex = i),
          destinations: [
            const NavigationDestination(
              icon: Icon(Icons.shield_outlined),
              selectedIcon: Icon(Icons.shield),
              label: '1. الحصة',
            ),
            const NavigationDestination(
              icon: Icon(Icons.campaign_outlined),
              selectedIcon: Icon(Icons.campaign),
              label: '2. النداء',
            ),
            const NavigationDestination(
              icon: Icon(Icons.qr_code_scanner_outlined),
              selectedIcon: Icon(Icons.qr_code_scanner),
              label: '3. المسح',
            ),
            NavigationDestination(
              icon: Badge(
                isLabelVisible: pendingSync > 0,
                label: Text('$pendingSync'),
                child: const Icon(Icons.local_gas_station_outlined),
              ),
              selectedIcon: const Icon(Icons.local_gas_station),
              label: '4. التعبئة',
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildBroadcastBanner(BroadcastItem b) {
    final bg = b.isUrgent ? DawrakColors.danger : DawrakColors.primaryTealDark;
    return Material(
      color: bg,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(
              b.isUrgent ? Icons.campaign_rounded : Icons.verified_outlined,
              color: b.isUrgent ? Colors.white : DawrakColors.amberAccent,
              size: 20,
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '${b.isUrgent ? 'توجيه عاجل من شركة النفط' : 'تعميم للمحطات'} · ${b.title}',
                    style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 13),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    b.message,
                    style: TextStyle(color: Colors.white.withValues(alpha: 0.92), fontSize: 12.2),
                  ),
                ],
              ),
            ),
            if (!b.isUrgent)
              IconButton(
                padding: EdgeInsets.zero,
                constraints: const BoxConstraints(minWidth: 28, minHeight: 28),
                onPressed: () => setState(() => _dismissedBroadcastIds.add(b.id)),
                icon: Icon(Icons.close, size: 17, color: Colors.white.withValues(alpha: 0.85)),
              ),
          ],
        ),
      ),
    );
  }

  // ---------------------------------------------------------------------------
  // Step 1 Tab: Live Quota Telemetry Gauge & Emergency Control
  // ---------------------------------------------------------------------------

  Widget _buildAllocationControlTab() {
    final alloc = _overview?.activeAllocation;
    final records = _overview?.fuelingRecords ?? [];
    final activeBatch = _overview?.activeBatchBookings ?? [];
    final dispensedRecordsLiters = records.fold<double>(0, (sum, r) => sum + r.liters);
    final manualExceptionCount = records.where((r) => r.isManualException).length;

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        if (widget.user.isStationManager) ...[
          ElevatedButton.icon(
            onPressed: _openCreateAllocationSheet,
            icon: const Icon(Icons.add_circle_outline),
            label: const Text('فتح حصة وقود جديدة'),
          ),
          const SizedBox(height: 14),
        ],
        if (alloc == null)
          const Card(
            child: Padding(
              padding: EdgeInsets.all(24),
              child: Text('لا توجد حصة مفتوحة حالياً في هذه المحطة.', textAlign: TextAlign.center),
            ),
          )
        else ...[
          // Live Shift KPI Strip
          Row(
            children: [
              Expanded(
                child: _OpsKpiTile(
                  label: 'تعبئات مسجلة',
                  value: '${records.length}',
                  sub: '${dispensedRecordsLiters.toStringAsFixed(0)} لتر',
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: _OpsKpiTile(
                  label: 'مركبات بالدور',
                  value: '${activeBatch.length}',
                  sub: '${activeBatch.where((b) => b.status == 'arrived').length} واصلة',
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: _OpsKpiTile(
                  label: 'استثناءات يدوية',
                  value: '$manualExceptionCount',
                  sub: 'مراقبة آلياً',
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),

          Card(
            child: Padding(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text('الحصة الحالية (${alloc.fuelLabel})', style: Theme.of(context).textTheme.titleLarge),
                      Text(
                        alloc.statusLabel,
                        style: TextStyle(
                          fontSize: 13.5,
                          fontWeight: FontWeight.w700,
                          color: alloc.status == 'open'
                              ? DawrakColors.success
                              : alloc.status == 'emergency_stopped'
                                  ? DawrakColors.danger
                                  : DawrakColors.warning,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 14),
                  // Fuel Tank Burn Bar
                  _QuotaBurnGauge(alloc: alloc),
                  const Divider(height: 24),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      _StatBlock(label: 'المعتمد', value: '${alloc.totalLiters} لتر'),
                      _StatBlock(label: 'المتبقي', value: '${alloc.remainingLiters.toStringAsFixed(0)} لتر'),
                      _StatBlock(
                        label: 'طوارئ ${alloc.emergencyPercent.toStringAsFixed(0)}%',
                        value:
                            '${alloc.emergencyUsedLiters.toStringAsFixed(0)} / ${alloc.emergencyReserveLiters.toStringAsFixed(0)}',
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  Text(
                    'سقف السيارة: ${alloc.maxLitersCar} لتر · سقف الدراجة: ${alloc.maxLitersMotorcycle} لتر · نسبة السيارات: ${alloc.carSharePercent}%',
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(fontSize: 13),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 14),

          if (alloc.status != 'closed' && alloc.status != 'emergency_stopped')
            SizedBox(
              height: 58,
              child: ElevatedButton.icon(
                style: ElevatedButton.styleFrom(
                  backgroundColor: DawrakColors.danger,
                  foregroundColor: Colors.white,
                ),
                onPressed: () => _triggerAllocationAction(
                  'emergency-stop',
                  'تأكيد الإيقاف الطارئ',
                  'سيتم تجميد جميع الدفعات فوراً وإرسال تنبيه عاجل «لا تتحركوا» لجميع المنتظرين.',
                ),
                icon: const Icon(Icons.emergency_outlined, size: 26),
                label: const Text('إيقاف طارئ فوري — لا تتحركوا', style: TextStyle(fontSize: 16)),
              ),
            ),
          const SizedBox(height: 10),
          Row(
            children: [
              if (alloc.status == 'open')
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: () => _triggerAllocationAction(
                      'pause',
                      'إيقاف مؤقت للمحطة',
                      'تتوقف المناداة مؤقتاً وتبقى حجوزات السائقين محفوظة.',
                    ),
                    icon: const Icon(Icons.pause_circle_outline),
                    label: const Text('إيقاف مؤقت'),
                  ),
                ),
              if (alloc.status == 'paused' || alloc.status == 'emergency_stopped')
                Expanded(
                  child: ElevatedButton.icon(
                    style: ElevatedButton.styleFrom(
                      backgroundColor: DawrakColors.success,
                      foregroundColor: Colors.white,
                    ),
                    onPressed: () => _triggerAllocationAction(
                      'resume',
                      'استئناف العمل',
                      'سيتم إعادة فتح الحصة والدفعات المجمدة وإشعار المنتظرين.',
                    ),
                    icon: const Icon(Icons.play_arrow),
                    label: const Text('استئناف العمل'),
                  ),
                ),
              if (widget.user.isStationManager && alloc.status != 'closed') ...[
                const SizedBox(width: 10),
                Expanded(
                  child: OutlinedButton.icon(
                    style: OutlinedButton.styleFrom(
                      foregroundColor: DawrakColors.danger,
                      side: const BorderSide(color: DawrakColors.danger),
                    ),
                    onPressed: () => _triggerAllocationAction(
                      'close',
                      'إغلاق الحصة نهائياً',
                      'سيتم إنهاء جميع الحجوزات المتبقية وإشعار السائقين بانتهاء الحصة.',
                    ),
                    icon: const Icon(Icons.lock_outline),
                    label: const Text('إغلاق الحصة'),
                  ),
                ),
              ],
            ],
          ),
        ],
      ],
    );
  }

  // ---------------------------------------------------------------------------
  // Step 2 Tab: Batches, Live Grace Countdown & Calling
  // ---------------------------------------------------------------------------

  Widget _buildBatchesTab() {
    final allBatches = _overview?.batches ?? [];
    final allocOpen = _overview?.activeAllocation?.status == 'open';
    final batches = _batchVehicleFilter == 'all'
        ? allBatches
        : allBatches.where((b) => b.vehicleType == _batchVehicleFilter).toList();

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Row(
          children: [
            Expanded(
              child: ChoiceChip(
                label: const Center(child: Text('الكل')),
                selected: _batchVehicleFilter == 'all',
                onSelected: (_) => setState(() => _batchVehicleFilter = 'all'),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: ChoiceChip(
                label: const Center(child: Text('سيارات')),
                selected: _batchVehicleFilter == 'car',
                onSelected: (_) => setState(() => _batchVehicleFilter = 'car'),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: ChoiceChip(
                label: const Center(child: Text('دراجات')),
                selected: _batchVehicleFilter == 'motorcycle',
                onSelected: (_) => setState(() => _batchVehicleFilter = 'motorcycle'),
              ),
            ),
          ],
        ),
        const SizedBox(height: 14),
        if (batches.isEmpty)
          const Card(
            child: Padding(
              padding: EdgeInsets.all(24),
              child: Center(child: Text('لا توجد دفعات مجدولة حالياً.')),
            ),
          ),
        ...batches.map((b) {
          final fillRatio = b.capacity > 0 ? (b.bookedCount / b.capacity).clamp(0.0, 1.0) : 0.0;
          final graceRem = (b.status == 'called' || b.status == 'receiving')
              ? _remainingDuration(b.graceEndsAt)
              : null;

          return Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: Card(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'دفعة #${b.batchNumber} · ${b.vehicleLabel}',
                                style: Theme.of(context).textTheme.titleMedium,
                              ),
                              const SizedBox(height: 3),
                              Text(
                                'المحجوز: ${b.bookedCount} / ${b.capacity} · ${b.statusLabel}',
                                style: Theme.of(context).textTheme.bodyMedium,
                              ),
                            ],
                          ),
                        ),
                        if (graceRem != null)
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                            decoration: BoxDecoration(
                              color: graceRem.inSeconds <= 180
                                  ? DawrakColors.softDangerBg(context)
                                  : DawrakColors.softSuccessBg(context),
                              borderRadius: BorderRadius.circular(10),
                            ),
                            child: Text(
                              graceRem.inSeconds <= 0 ? 'انتهت المهلة' : 'مهلة ${_formatMmSs(graceRem)}',
                              style: DawrakTheme.monoTabular(
                                fontSize: 13,
                                color: graceRem.inSeconds <= 180
                                    ? DawrakColors.softDangerFg(context)
                                    : DawrakColors.softSuccessFg(context),
                              ),
                            ),
                          ),
                        if (b.canBeCalled && allocOpen)
                          ElevatedButton.icon(
                            onPressed: () async {
                              try {
                                await HapticFeedback.mediumImpact();
                                final msg = await widget.api.callBatch(b.id);
                                _showSnack(msg);
                                await _refreshOverview(silent: true);
                              } catch (e) {
                                _showSnack(e.toString(), isError: true);
                              }
                            },
                            icon: const Icon(Icons.campaign, size: 18),
                            label: const Text('نداء الدفعة'),
                          ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    ClipRRect(
                      borderRadius: BorderRadius.circular(6),
                      child: LinearProgressIndicator(
                        value: fillRatio,
                        minHeight: 6,
                        backgroundColor: DawrakColors.softSurface(context),
                        color: b.status == 'called' || b.status == 'receiving'
                            ? DawrakColors.success
                            : DawrakColors.accent(context),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          );
        }),
      ],
    );
  }

  // ---------------------------------------------------------------------------
  // Step 3 Tab: Camera QR Scanner, Quick-Pick Called Vehicles & Voice Readout
  // ---------------------------------------------------------------------------

  Widget _buildVerifyScannerTab() {
    final verified = _lastVerifiedBooking;
    final waitingArrival = (_overview?.activeBatchBookings ?? []).where((b) => b.status == 'called').toList();

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        SizedBox(
          height: 58,
          child: ElevatedButton.icon(
            onPressed: _openCameraScanner,
            icon: const Icon(Icons.qr_code_scanner, size: 28),
            label: const Text('فتح كاميرا مسح QR السريع', style: TextStyle(fontSize: 16)),
          ),
        ),
        const SizedBox(height: 12),
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Text('نطق رقم اللوحة صوتياً بالعربية', style: Theme.of(context).textTheme.bodyLarge),
            Switch(
              value: _voiceEnabled,
              onChanged: (v) {
                setState(() => _voiceEnabled = v);
                widget.storage.setVoiceEnabled(v);
              },
            ),
          ],
        ),

        if (waitingArrival.isNotEmpty) ...[
          const SizedBox(height: 8),
          Text(
            'اختيار سريع من الدفعة المُناداة (${waitingArrival.length})',
            style: Theme.of(context).textTheme.titleMedium,
          ),
          const SizedBox(height: 8),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(
              children: waitingArrival.map((bk) {
                return Padding(
                  padding: const EdgeInsetsDirectional.only(end: 8),
                  child: ActionChip(
                    avatar: Icon(
                      bk.vehicleType == 'car' ? Icons.directions_car : Icons.two_wheeler,
                      size: 16,
                      color: bk.isEmergencyPriority
                          ? DawrakColors.softDangerFg(context)
                          : DawrakColors.accent(context),
                    ),
                    label: Text('#${bk.queueNumber} · ${bk.plateNumber} (${bk.manualCode})'),
                    onPressed: () => _pickBookingForVerification(bk),
                  ),
                );
              }).toList(),
            ),
          ),
        ],

        const SizedBox(height: 12),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text('مطابقة الرمز مع اللوحة الفعلية', style: Theme.of(context).textTheme.titleMedium),
                const SizedBox(height: 12),
                TextField(
                  controller: _verifyCodeCtrl,
                  decoration: const InputDecoration(
                    labelText: 'رمز QR أو الرمز اليدوي (6 أرقام)',
                    prefixIcon: Icon(Icons.confirmation_number_outlined),
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _verifyPlateCtrl,
                  decoration: const InputDecoration(
                    labelText: 'رقم اللوحة الفعلية على المركبة',
                    prefixIcon: Icon(Icons.directions_car_outlined),
                  ),
                ),
                const SizedBox(height: 14),
                ElevatedButton.icon(
                  onPressed: _verifying ? null : _submitVerifyArrival,
                  icon: _verifying
                      ? const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                        )
                      : const Icon(Icons.verified_user_outlined),
                  label: const Text('تأكيد الوصول ومطابقة اللوحة'),
                ),
              ],
            ),
          ),
        ),

        if (verified != null) ...[
          const SizedBox(height: 16),
          Container(
            padding: const EdgeInsets.all(20),
            decoration: BoxDecoration(
              color: DawrakColors.success,
              borderRadius: BorderRadius.circular(18),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text(
                      verified.isEmergencyPriority
                          ? 'مطابقة ناجحة · أولوية طوارئ 5%'
                          : 'مطابقة ناجحة — جاهز للتعبئة',
                      style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 15),
                    ),
                    IconButton(
                      tooltip: 'إعادة نطق اللوحة',
                      onPressed: () => _speakPlate(verified.plateNumber),
                      icon: const Icon(Icons.volume_up, color: Colors.white),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                Container(
                  padding: const EdgeInsets.symmetric(vertical: 16, horizontal: 12),
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: Text(
                    verified.plateNumber,
                    style: DawrakTheme.displayTitle(fontSize: 30, color: DawrakColors.primaryTealDark),
                    textAlign: TextAlign.center,
                  ),
                ),
                const SizedBox(height: 10),
                Text(
                  'دور #${verified.queueNumber} · ${verified.vehicleTypeLabel} · السقف: ${verified.maxAllowedLiters} لتر',
                  style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w600),
                  textAlign: TextAlign.center,
                ),
                const SizedBox(height: 14),
                ElevatedButton.icon(
                  style: ElevatedButton.styleFrom(
                    backgroundColor: DawrakColors.amberAccent,
                    foregroundColor: DawrakColors.primaryTealDark,
                  ),
                  onPressed: () => _openFuelingDialog(
                    bookingId: verified.id,
                    plateNumber: verified.plateNumber,
                    maxLiters: verified.maxAllowedLiters,
                  ),
                  icon: const Icon(Icons.local_gas_station),
                  label: const Text('تسجيل الكمية الفعلية الآن'),
                ),
              ],
            ),
          ),
        ],
      ],
    );
  }

  // ---------------------------------------------------------------------------
  // Step 4 Tab: Fueling List, Manual Exception & Offline Sync Queue
  // ---------------------------------------------------------------------------

  Widget _buildFuelingAndSyncTab() {
    final activeList = _overview?.activeBatchBookings ?? [];
    final records = _overview?.fuelingRecords ?? [];
    final queue = widget.syncService.actions;
    final alloc = _overview?.activeAllocation;

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        OutlinedButton.icon(
          onPressed: _openManualExceptionSheet,
          icon: Icon(Icons.edit_note, color: DawrakColors.softWarningFg(context)),
          label: const Text('تسجيل استثناء يدوي خارج الدور (بسبب مكتوب)'),
        ),
        const SizedBox(height: 16),

        if (queue.isNotEmpty) ...[
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text('طابور المزامنة المحلي (${queue.length})', style: Theme.of(context).textTheme.titleMedium),
                      TextButton.icon(
                        onPressed: widget.syncService.isSyncing ? null : _runManualSync,
                        icon: widget.syncService.isSyncing
                            ? const SizedBox(width: 14, height: 14, child: CircularProgressIndicator(strokeWidth: 2))
                            : const Icon(Icons.sync, size: 18),
                        label: const Text('مزامنة الآن'),
                      ),
                    ],
                  ),
                  const Divider(height: 16),
                  ...queue.map(
                    (a) => ListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text(a.label, style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600)),
                      subtitle: Text(
                        a.status == 'pending'
                            ? 'بانتظار الإنترنت للمزامنة'
                            : a.status == 'synced'
                                ? 'تمت المزامنة بنجاح'
                                : 'تعارض من السيرفر: ${a.errorMessage ?? ''}',
                        style: TextStyle(
                          fontSize: 12.5,
                          color: a.status == 'synced'
                              ? DawrakColors.softSuccessFg(context)
                              : a.status == 'conflict'
                                  ? DawrakColors.softDangerFg(context)
                                  : DawrakColors.softWarningFg(context),
                        ),
                      ),
                      trailing: IconButton(
                        icon: const Icon(Icons.close, size: 18),
                        onPressed: () => widget.syncService.removeAction(a.id),
                      ),
                    ),
                  ),
                  if (queue.any((a) => a.status != 'pending'))
                    Align(
                      alignment: AlignmentDirectional.centerEnd,
                      child: TextButton(
                        onPressed: widget.syncService.clearFinishedActions,
                        child: const Text('تنظيف السجلات المكتملة'),
                      ),
                    ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 16),
        ],

        Text('مركبات الدفعة الحالية الجاهزة للتعبئة (${activeList.length})', style: Theme.of(context).textTheme.titleMedium),
        const SizedBox(height: 10),
        if (activeList.isEmpty)
          const Card(
            child: Padding(
              padding: EdgeInsets.all(20),
              child: Text('لا توجد مركبات مُناداة أو واصلة حالياً.', textAlign: TextAlign.center),
            ),
          ),
        ...activeList.map((bk) {
          final cap = bk.vehicleType == 'car'
              ? (alloc?.maxLitersCar ?? 40)
              : (alloc?.maxLitersMotorcycle ?? 12);
          return Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: Card(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(bk.plateNumber, style: DawrakTheme.displayTitle(fontSize: 18)),
                        Text(
                          bk.status == 'arrived'
                              ? 'واصل — جاهز'
                              : bk.status == 'called'
                                  ? 'مُنادى'
                                  : 'غائب',
                          style: TextStyle(
                            fontWeight: FontWeight.w700,
                            color: bk.status == 'arrived'
                                ? DawrakColors.softSuccessFg(context)
                                : bk.status == 'called'
                                    ? DawrakColors.softWarningFg(context)
                                    : DawrakColors.softDangerFg(context),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Text(
                      '${bk.driverName} · دور #${bk.queueNumber} · رمز ${bk.manualCode}${bk.isEmergencyPriority ? ' · أولوية طوارئ 5%' : ''}',
                      style: Theme.of(context).textTheme.bodyMedium?.copyWith(fontSize: 13),
                    ),
                    if (bk.status == 'arrived' || bk.status == 'called') ...[
                      const SizedBox(height: 10),
                      Row(
                        children: [
                          if (bk.status == 'called')
                            Expanded(
                              child: OutlinedButton(
                                onPressed: () => _pickBookingForVerification(bk),
                                child: const Text('تحقق من الوصول'),
                              ),
                            ),
                          if (bk.status == 'called') const SizedBox(width: 8),
                          Expanded(
                            child: ElevatedButton(
                              onPressed: () => _openFuelingDialog(
                                bookingId: bk.id,
                                plateNumber: bk.plateNumber,
                                maxLiters: cap,
                              ),
                              child: const Text('تسجيل التعبئة'),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 8),
                      OutlinedButton.icon(
                        onPressed: _notifyingBookingIds.contains(bk.id)
                            ? null
                            : () async {
                                setState(() => _notifyingBookingIds.add(bk.id));
                                try {
                                  await HapticFeedback.selectionClick();
                                  final msg = await widget.api.notifySingleBooking(bk.id);
                                  _showSnack(msg);
                                } catch (e) {
                                  _showSnack(e.toString(), isError: true);
                                } finally {
                                  if (mounted) {
                                    setState(() => _notifyingBookingIds.remove(bk.id));
                                  }
                                }
                              },
                        icon: Icon(
                          _notifyingBookingIds.contains(bk.id)
                              ? Icons.hourglass_top
                              : Icons.notifications_active_outlined,
                          size: 18,
                        ),
                        label: Text(
                          _notifyingBookingIds.contains(bk.id)
                              ? 'جارٍ إرسال إشعار الحضور...'
                              : 'إرسال إشعار حضور للسائق',
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          );
        }),

        if (records.isNotEmpty) ...[
          const SizedBox(height: 18),
          Text('آخر التعبئات المسجلة', style: Theme.of(context).textTheme.titleMedium),
          const SizedBox(height: 8),
          ...records.take(10).map(
                (r) => Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: Card(
                    child: ListTile(
                      leading: CircleAvatar(
                        backgroundColor: r.isManualException
                            ? DawrakColors.softWarningBg(context)
                            : r.isEmergencyPriority
                                ? DawrakColors.softDangerBg(context)
                                : DawrakColors.softSuccessBg(context),
                        child: Icon(
                          r.isManualException
                              ? Icons.edit_note
                              : r.isEmergencyPriority
                                  ? Icons.emergency
                                  : Icons.local_gas_station,
                          size: 18,
                          color: r.isManualException
                              ? DawrakColors.softWarningFg(context)
                              : r.isEmergencyPriority
                                  ? DawrakColors.softDangerFg(context)
                                  : DawrakColors.softSuccessFg(context),
                        ),
                      ),
                      title: Text('${r.plateNumber} · ${r.liters} لتر', style: const TextStyle(fontWeight: FontWeight.w700)),
                      subtitle: Text(
                        'الموظف: ${r.staffName}${r.isManualException ? ' · استثناء يدوي: ${r.exceptionReason ?? ''}' : ''}${r.isEmergencyPriority ? ' · طوارئ 5%' : ''}',
                      ),
                    ),
                  ),
                ),
              ),
        ],
      ],
    );
  }

  Duration? _remainingDuration(String? iso) {
    if (iso == null || iso.isEmpty) return null;
    final target = DateTime.tryParse(iso);
    if (target == null) return null;
    return target.toLocal().difference(DateTime.now());
  }

  String _formatMmSs(Duration d) {
    final totalSecs = d.inSeconds < 0 ? 0 : d.inSeconds;
    final m = (totalSecs ~/ 60).toString().padLeft(2, '0');
    final s = (totalSecs % 60).toString().padLeft(2, '0');
    return '$m:$s';
  }
}

class _OpsKpiTile extends StatelessWidget {
  final String label;
  final String value;
  final String sub;

  const _OpsKpiTile({
    required this.label,
    required this.value,
    required this.sub,
  });

  @override
  Widget build(BuildContext context) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(label, style: Theme.of(context).textTheme.bodyMedium?.copyWith(fontSize: 11.5)),
            const SizedBox(height: 4),
            Text(value, style: DawrakTheme.monoTabular(fontSize: 18, color: DawrakColors.accent(context))),
            const SizedBox(height: 2),
            Text(sub, style: Theme.of(context).textTheme.bodyMedium?.copyWith(fontSize: 11)),
          ],
        ),
      ),
    );
  }
}

class _QuotaBurnGauge extends StatelessWidget {
  final FuelAllocation alloc;

  const _QuotaBurnGauge({required this.alloc});

  @override
  Widget build(BuildContext context) {
    final total = alloc.totalLiters > 0 ? alloc.totalLiters.toDouble() : 1.0;
    final dispensed = (total - alloc.remainingLiters).clamp(0.0, total);
    final emergencyUsed = alloc.emergencyUsedLiters.clamp(0.0, dispensed);
    final regularUsed = (dispensed - emergencyUsed).clamp(0.0, total);

    final regularFlex = ((regularUsed / total) * 1000).round().clamp(0, 1000);
    final emergencyFlex = ((emergencyUsed / total) * 1000).round().clamp(0, 1000);
    final remainingFlex = (1000 - regularFlex - emergencyFlex).clamp(0, 1000);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(8),
          child: SizedBox(
            height: 12,
            child: Row(
              children: [
                if (regularFlex > 0)
                  Expanded(
                    flex: regularFlex,
                    child: Container(color: DawrakColors.accent(context)),
                  ),
                if (emergencyFlex > 0)
                  Expanded(
                    flex: emergencyFlex,
                    child: Container(color: DawrakColors.danger),
                  ),
                if (remainingFlex > 0)
                  Expanded(
                    flex: remainingFlex,
                    child: Container(color: DawrakColors.border(context)),
                  ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 8),
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Text(
              'منصرف عادي: ${regularUsed.toStringAsFixed(0)} لتر',
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(fontSize: 11.5),
            ),
            Text(
              'المتبقي ${(alloc.remainingLiters / total * 100).toStringAsFixed(0)}%',
              style: DawrakTheme.monoTabular(fontSize: 11.5, color: DawrakColors.softSuccessFg(context)),
            ),
          ],
        ),
      ],
    );
  }
}

class _StatBlock extends StatelessWidget {
  final String label;
  final String value;

  const _StatBlock({required this.label, required this.value});

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: Theme.of(context).textTheme.bodyMedium?.copyWith(fontSize: 12)),
        const SizedBox(height: 2),
        Text(value, style: DawrakTheme.monoTabular(fontSize: 16)),
      ],
    );
  }
}
