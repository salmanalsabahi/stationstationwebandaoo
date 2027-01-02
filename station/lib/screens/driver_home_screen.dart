import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:qr_flutter/qr_flutter.dart';
import 'package:uuid/uuid.dart';
import '../models/dawrak_models.dart';
import '../services/api_client.dart';
import '../services/fcm_service.dart';
import '../services/local_storage_service.dart';
import '../theme/dawrak_theme.dart';
import 'settings_screen.dart';

class DriverHomeScreen extends StatefulWidget {
  final AuthUser user;
  final LocalStorageService storage;
  final ApiClient api;
  final FcmService? fcmService;
  final bool nightMode;
  final VoidCallback onToggleNightMode;
  final VoidCallback onLogout;

  const DriverHomeScreen({
    super.key,
    required this.user,
    required this.storage,
    required this.api,
    this.fcmService,
    required this.nightMode,
    required this.onToggleNightMode,
    required this.onLogout,
  });

  @override
  State<DriverHomeScreen> createState() => _DriverHomeScreenState();
}

class _DriverHomeScreenState extends State<DriverHomeScreen> {
  final Uuid _uuid = const Uuid();
  int _tabIndex = 0;
  bool _loading = true;
  bool _offlineCacheActive = false;
  bool _bookingInProgress = false;
  String? _error;

  BookingDetail? _activeBooking;
  String? _previousBookingStatus;
  String? _previousAllocationStatus;

  List<BookingHistoryItem> _history = [];
  List<Vehicle> _vehicles = [];
  int? _selectedVehicleId;
  List<PublicStation> _stations = [];
  BookingRules _rules = BookingRules.defaults();
  List<AppNotification> _notifications = [];
  int _unreadCount = 0;
  List<ComplaintItem> _complaints = [];
  List<BroadcastItem> _broadcasts = [];
  final Set<int> _dismissedBroadcastIds = {};
  bool _showComplaintsSection = false;

  String? _selectedCity;
  bool _onlyImmediateAvailable = false;

  Timer? _pollTimer;
  Timer? _tickerTimer;
  StreamSubscription<FcmPushPayload>? _fcmSub;

  @override
  void initState() {
    super.initState();
    _hydrateFromCache();
    _refreshAll();
    // Respect low-bandwidth rule: calm 25s refresh interval only while active
    _pollTimer = Timer.periodic(const Duration(seconds: 25), (_) {
      if (mounted) _refreshAll(silent: true);
    });
    // 1-second local clock ticker for live grace countdown & vehicle cooldown timers
    _tickerTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted) return;
      final hasCalledGrace =
          _activeBooking?.status == 'called' && (_activeBooking?.graceEndsAt?.isNotEmpty ?? false);
      final hasCooldownVehicle = _vehicles.any((v) => v.isInCooldown);
      if (hasCalledGrace || hasCooldownVehicle) {
        setState(() {});
      }
    });
    _fcmSub = widget.fcmService?.foregroundMessages.listen((push) {
      if (!mounted) return;
      HapticFeedback.heavyImpact();
      _showMessage(
        push.body.isNotEmpty ? '${push.title}: ${push.body}' : push.title,
        isError: push.type.contains('emergency'),
      );
      _refreshAll(silent: true);
    });
  }

  @override
  void dispose() {
    _fcmSub?.cancel();
    _pollTimer?.cancel();
    _tickerTimer?.cancel();
    super.dispose();
  }

  void _hydrateFromCache() {
    final cachedBooking = widget.storage.cachedActiveBooking;
    final cachedStations = widget.storage.cachedStations;
    final cachedRules = widget.storage.cachedRules;
    if (cachedBooking != null || cachedStations.isNotEmpty) {
      setState(() {
        _activeBooking = cachedBooking;
        _previousBookingStatus = cachedBooking?.status;
        _previousAllocationStatus = cachedBooking?.allocationStatus;
        _stations = cachedStations;
        _rules = cachedRules;
      });
    }
  }

  Future<void> _refreshAll({bool silent = false}) async {
    if (!silent) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }

    try {
      final results = await Future.wait([
        widget.api.fetchActiveBooking(),
        widget.api.fetchVehicles(),
        widget.api.fetchPublicStations(),
        widget.api.fetchBookingHistory(),
        widget.api.fetchNotifications(),
        widget.api.fetchComplaints(),
        widget.api.fetchBroadcasts().catchError((_) => <BroadcastItem>[]),
      ]);

      final booking = results[0] as BookingDetail?;
      final vehicles = results[1] as List<Vehicle>;
      final stData = results[2] as ({List<PublicStation> stations, BookingRules rules});
      final history = results[3] as List<BookingHistoryItem>;
      final notifData = results[4] as ({List<AppNotification> notifications, int unreadCount});
      final complaints = results[5] as List<ComplaintItem>;
      final broadcasts = results[6] as List<BroadcastItem>;

      if (!mounted) return;

      // Detect high-priority live transitions & fire tactile feedback
      final prevStatus = _previousBookingStatus;
      final prevAllocStatus = _previousAllocationStatus;
      if (booking != null) {
        if (prevStatus != null && prevStatus != 'called' && booking.status == 'called') {
          HapticFeedback.heavyImpact();
          _showMessage('تحرك الآن! تم نداء دفعتك في ${booking.stationName}');
        } else if (prevAllocStatus != null &&
            prevAllocStatus != 'emergency_stopped' &&
            booking.allocationStatus == 'emergency_stopped') {
          HapticFeedback.heavyImpact();
          _showMessage('تنبيه إيقاف طارئ: لا تتحرك إلى المحطة الآن.', isError: true);
        }
      }

      setState(() {
        _activeBooking = booking;
        _previousBookingStatus = booking?.status;
        _previousAllocationStatus = booking?.allocationStatus;
        _vehicles = vehicles;
        if (_selectedVehicleId == null || !vehicles.any((v) => v.id == _selectedVehicleId)) {
          _selectedVehicleId = vehicles.isNotEmpty ? vehicles.first.id : null;
        }
        _stations = stData.stations;
        _rules = stData.rules;
        _history = history;
        _notifications = notifData.notifications;
        _unreadCount = notifData.unreadCount;
        _complaints = complaints;
        _broadcasts = broadcasts;
        _offlineCacheActive = false;
        _loading = false;
        _error = null;
      });
    } on NetworkUnavailableException catch (e) {
      if (!mounted) return;
      setState(() {
        _offlineCacheActive = true;
        _loading = false;
        _error = silent ? null : e.message;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = silent ? null : e.toString();
      });
    }
  }

  void _showMessage(String text, {bool isError = false}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(text, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w600)),
        backgroundColor: isError ? DawrakColors.danger : DawrakColors.primaryTeal,
      ),
    );
  }

  Future<void> _copyManualCode(String code) async {
    await Clipboard.setData(ClipboardData(text: code));
    await HapticFeedback.selectionClick();
    _showMessage('تم نسخ الرمز اليدوي: $code');
  }

  Future<void> _bookAtStation(PublicStation station) async {
    if (_vehicles.isEmpty) {
      _showMessage('أضف مركبتك بلوحتها أولاً قبل الحجز.', isError: true);
      setState(() => _tabIndex = 2);
      return;
    }
    final vehicle = _vehicles.firstWhere(
      (v) => v.id == _selectedVehicleId,
      orElse: () => _vehicles.first,
    );

    if (vehicle.isInCooldown) {
      _showMessage('هذه المركبة في فترة المنع المؤقت (${_formatCooldownRemaining(vehicle.cooldownUntil)}).',
          isError: true);
      return;
    }

    final lane = station.fuels
        .cast<StationFuelLane?>()
        .firstWhere((f) => f?.fuelType == vehicle.fuelType, orElse: () => null);
    final maxLiters = vehicle.type == 'car'
        ? (lane?.maxLitersCar ?? _rules.maxLitersCar)
        : (lane?.maxLitersMotorcycle ?? _rules.maxLitersMotorcycle);

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('تأكيد الحجز وقواعد الدور'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('المحطة: ${station.name}', style: const TextStyle(fontWeight: FontWeight.w700)),
            const SizedBox(height: 6),
            Text('المركبة: ${vehicle.plateNumber} (${vehicle.typeLabel} · ${vehicle.fuelLabel})'),
            if (lane?.waitlistOnly == true) ...[
              const SizedBox(height: 6),
              Text(
                'نوع الحجز: قائمة الانتظار الذكية (ستُرقى تلقائياً عند توفر مقعد)',
                style: TextStyle(fontWeight: FontWeight.w700, color: DawrakColors.accent(ctx)),
              ),
            ],
            const Divider(height: 22),
            Text('• الحد الأقصى للتعبئة: $maxLiters لتر'),
            Text('• مدة السماح للوصول بعد النداء: ${_rules.gracePeriodMinutes} دقيقة'),
            Text('• فترة المنع بعد التعبئة: ${_rules.cooldownHours} ساعة'),
            const SizedBox(height: 10),
            Text(
              'لا تتحرك إلى المحطة بعد الحجز؛ انتظر تحول التذكرة للأخضر ورسالة «تحرك الآن».',
              style: TextStyle(fontWeight: FontWeight.w700, color: DawrakColors.softWarningFg(ctx)),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
          ElevatedButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('تأكيد الحجز')),
        ],
      ),
    );

    if (confirmed != true) return;

    setState(() => _bookingInProgress = true);
    try {
      final res = await widget.api.createBooking(
        stationId: station.id,
        vehicleId: vehicle.id,
        idempotencyKey: _uuid.v4(),
      );
      if (!mounted) return;
      await HapticFeedback.mediumImpact();
      setState(() {
        _activeBooking = res.booking;
        _previousBookingStatus = res.booking.status;
        _previousAllocationStatus = res.booking.allocationStatus;
        _tabIndex = 0;
      });
      _showMessage(res.message);
      _refreshAll(silent: true);
    } on NetworkUnavailableException {
      _showMessage('لا يمكن إنشاء حجز جديد دون اتصال بالإنترنت لأن تثبيت المقعد يتم في السيرفر.', isError: true);
    } catch (e) {
      _showMessage(e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _bookingInProgress = false);
    }
  }

  Future<void> _cancelActiveBooking() async {
    final bk = _activeBooking;
    if (bk == null) return;

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('إلغاء الحجز'),
        content: const Text('هل تريد إلغاء حجزك الحالي وتحرير مقعدك لسائق آخر دون أي مخالفة؟'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('تراجع')),
          ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: DawrakColors.danger,
              foregroundColor: Colors.white,
            ),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('نعم، إلغاء الحجز'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;

    try {
      final msg = await widget.api.cancelBooking(bk.id);
      _showMessage(msg);
      await _refreshAll();
    } catch (e) {
      _showMessage(e.toString(), isError: true);
    }
  }

  Future<void> _openAddVehicleSheet() async {
    final plateCtrl = TextEditingController();
    var type = 'car';
    var fuelType = 'petrol';
    var submitting = false;

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(24))),
      builder: (ctx) {
        return StatefulBuilder(
          builder: (ctx, setModalState) {
            return Padding(
              padding: EdgeInsets.fromLTRB(20, 16, 20, 20 + MediaQuery.of(ctx).viewInsets.bottom),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text('إضافة مركبة جديدة', style: Theme.of(ctx).textTheme.titleLarge),
                  const SizedBox(height: 6),
                  Text(
                    'يرتبط الحجز برقم اللوحة الفعلية ولا يمكن تحويله لمركبة أخرى عند المحطة.',
                    style: Theme.of(ctx).textTheme.bodyMedium?.copyWith(fontSize: 13),
                  ),
                  const SizedBox(height: 14),
                  TextField(
                    controller: plateCtrl,
                    decoration: const InputDecoration(
                      labelText: 'رقم اللوحة',
                      hintText: 'مثال: صنعاء 12345 خصوصي',
                      prefixIcon: Icon(Icons.directions_car_outlined),
                    ),
                  ),
                  const SizedBox(height: 14),
                  Row(
                    children: [
                      Expanded(
                        child: ChoiceChip(
                          label: const Center(child: Text('سيارة')),
                          selected: type == 'car',
                          onSelected: (_) => setModalState(() => type = 'car'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: ChoiceChip(
                          label: const Center(child: Text('دراجة نارية')),
                          selected: type == 'motorcycle',
                          onSelected: (_) => setModalState(() => type = 'motorcycle'),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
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
                  const SizedBox(height: 18),
                  ElevatedButton(
                    onPressed: submitting
                        ? null
                        : () async {
                            if (plateCtrl.text.trim().length < 2) {
                              _showMessage('أدخل رقم لوحة صحيح.', isError: true);
                              return;
                            }
                            setModalState(() => submitting = true);
                            try {
                              await widget.api.addVehicle(
                                type: type,
                                plateNumber: plateCtrl.text.trim(),
                                fuelType: fuelType,
                              );
                              if (ctx.mounted) Navigator.pop(ctx);
                              await HapticFeedback.lightImpact();
                              _showMessage('تمت إضافة المركبة بنجاح.');
                              await _refreshAll();
                            } catch (e) {
                              _showMessage(e.toString(), isError: true);
                              setModalState(() => submitting = false);
                            }
                          },
                    child: submitting
                        ? const SizedBox(
                            width: 20,
                            height: 20,
                            child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                          )
                        : const Text('حفظ المركبة'),
                  ),
                ],
              ),
            );
          },
        );
      },
    );
  }

  Future<void> _confirmDeleteVehicle(Vehicle vehicle) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('حذف المركبة'),
        content: Text('هل تريد حذف المركبة ذات اللوحة (${vehicle.plateNumber}) من حسابك؟'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('تراجع')),
          ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: DawrakColors.danger,
              foregroundColor: Colors.white,
            ),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('حذف'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await widget.api.deleteVehicle(vehicle.id);
      _showMessage('تم حذف المركبة.');
      await _refreshAll();
    } catch (e) {
      _showMessage(e.toString(), isError: true);
    }
  }

  Future<void> _openSubmitComplaintSheet() async {
    final msgCtrl = TextEditingController();
    int? selectedStationId = _activeBooking?.stationId ?? (_stations.isNotEmpty ? _stations.first.id : null);
    var sending = false;

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(24))),
      builder: (ctx) {
        return StatefulBuilder(
          builder: (ctx, setModalState) {
            return Padding(
              padding: EdgeInsets.fromLTRB(20, 16, 20, 20 + MediaQuery.of(ctx).viewInsets.bottom),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text('تقديم شكوى لإدارة شركة النفط', style: Theme.of(ctx).textTheme.titleLarge),
                  const SizedBox(height: 12),
                  if (_stations.isNotEmpty)
                    DropdownButtonFormField<int?>(
                      initialValue: selectedStationId,
                      decoration: const InputDecoration(labelText: 'المحطة (اختياري)'),
                      items: [
                        const DropdownMenuItem<int?>(value: null, child: Text('شكوى عامة')),
                        ..._stations.map((s) => DropdownMenuItem<int?>(value: s.id, child: Text(s.name))),
                      ],
                      onChanged: (v) => setModalState(() => selectedStationId = v),
                    ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: msgCtrl,
                    maxLines: 4,
                    decoration: const InputDecoration(
                      labelText: 'تفاصيل الشكوى',
                      hintText: 'اكتب ما حدث بوضوح...',
                    ),
                  ),
                  const SizedBox(height: 16),
                  ElevatedButton(
                    onPressed: sending
                        ? null
                        : () async {
                            if (msgCtrl.text.trim().length < 5) {
                              _showMessage('يرجى كتابة تفاصيل واضحة للشكوى.', isError: true);
                              return;
                            }
                            setModalState(() => sending = true);
                            try {
                              final msg = await widget.api.submitComplaint(
                                stationId: selectedStationId,
                                bookingId: _activeBooking?.id,
                                message: msgCtrl.text.trim(),
                              );
                              if (ctx.mounted) Navigator.pop(ctx);
                              _showMessage(msg);
                              await _refreshAll(silent: true);
                            } catch (e) {
                              _showMessage(e.toString(), isError: true);
                              setModalState(() => sending = false);
                            }
                          },
                    child: sending
                        ? const SizedBox(
                            width: 20,
                            height: 20,
                            child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                          )
                        : const Text('إرسال الشكوى'),
                  ),
                ],
              ),
            );
          },
        );
      },
    );
  }

  BroadcastItem? get _pinnedBroadcast {
    return _broadcasts
        .cast<BroadcastItem?>()
        .firstWhere((b) => b != null && (b.isUrgent || !_dismissedBroadcastIds.contains(b.id)), orElse: () => null);
  }

  @override
  Widget build(BuildContext context) {
    final pinned = _pinnedBroadcast;

    return Scaffold(
      appBar: AppBar(
        titleSpacing: 14,
        title: Row(
          children: [
            Container(
              width: 38,
              height: 38,
              padding: const EdgeInsets.all(2),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(10),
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
                  Text(
                    widget.user.name,
                    style: DawrakTheme.displayTitle(
                      fontSize: 16,
                      color: DawrakColors.textPrimary(context),
                    ),
                    overflow: TextOverflow.ellipsis,
                  ),
                  Text(
                    _activeBooking != null
                        ? 'حجز نشط #${_activeBooking!.queueNumber} · ${_activeBooking!.stationName}'
                        : '${_vehicles.length} مركبة مسجلة · ${_stations.where((s) => s.overallState == 'الحجز متاح').length} محطة متاحة',
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(fontSize: 11.5),
                    overflow: TextOverflow.ellipsis,
                  ),
                ],
              ),
            ),
          ],
        ),
        actions: [
          IconButton(
            tooltip: widget.nightMode ? 'الوضع النهاري الساطع' : 'الوضع الليلي',
            onPressed: widget.onToggleNightMode,
            icon: Icon(
              widget.nightMode ? Icons.wb_sunny_outlined : Icons.dark_mode_outlined,
              color: DawrakColors.accent(context),
            ),
          ),
          IconButton(
            tooltip: 'تحديث',
            onPressed: () => _refreshAll(),
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
      body: Column(
        children: [
          if (_offlineCacheActive)
            Container(
              width: double.infinity,
              color: DawrakColors.softWarningBg(context),
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
              child: Row(
                children: [
                  Icon(Icons.wifi_off, size: 18, color: DawrakColors.softWarningFg(context)),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      'وضع عدم الاتصال: تُعرض تذكرة QR المحفوظة محلياً ويمكنك إبرازها للموظف عند المحطة.',
                      style: TextStyle(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w600,
                        color: DawrakColors.softWarningFg(context),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          if (_error != null && !_offlineCacheActive)
            Container(
              width: double.infinity,
              color: DawrakColors.softDangerBg(context),
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
              child: Text(
                _error!,
                style: TextStyle(color: DawrakColors.softDangerFg(context), fontSize: 13),
              ),
            ),
          if (pinned != null) _buildBroadcastBanner(pinned),
          Expanded(
            child: _loading && _activeBooking == null && _stations.isEmpty
                ? const Center(child: CircularProgressIndicator())
                : RefreshIndicator(
                    onRefresh: _refreshAll,
                    child: IndexedStack(
                      index: _tabIndex,
                      children: [
                        _buildMyTicketTab(),
                        _buildStationsTab(),
                        _buildVehiclesTab(),
                        _buildInboxTab(),
                        SettingsScreen(
                          user: widget.user,
                          storage: widget.storage,
                          api: widget.api,
                          fcmService: widget.fcmService,
                          nightMode: widget.nightMode,
                          onToggleNightMode: widget.onToggleNightMode,
                          onLogout: widget.onLogout,
                          rules: _rules,
                          onOpenComplaint: _openSubmitComplaintSheet,
                          embedded: true,
                        ),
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
          onDestinationSelected: (idx) {
            setState(() => _tabIndex = idx);
            if (idx == 3 && _unreadCount > 0) {
              widget.api.markAllNotificationsRead().then((_) {
                if (mounted) setState(() => _unreadCount = 0);
              }).catchError((_) {});
            }
          },
          destinations: [
            const NavigationDestination(
              icon: Icon(Icons.qr_code_2_outlined),
              selectedIcon: Icon(Icons.qr_code_2),
              label: 'حجزي',
            ),
            const NavigationDestination(
              icon: Icon(Icons.local_gas_station_outlined),
              selectedIcon: Icon(Icons.local_gas_station),
              label: 'المحطات',
            ),
            const NavigationDestination(
              icon: Icon(Icons.directions_car_outlined),
              selectedIcon: Icon(Icons.directions_car),
              label: 'مركباتي',
            ),
            NavigationDestination(
              icon: Badge(
                isLabelVisible: _unreadCount > 0,
                label: Text('$_unreadCount'),
                child: const Icon(Icons.notifications_outlined),
              ),
              selectedIcon: const Icon(Icons.notifications),
              label: 'الإشعارات',
            ),
            const NavigationDestination(
              icon: Icon(Icons.settings_outlined),
              selectedIcon: Icon(Icons.settings),
              label: 'الإعدادات',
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
                    '${b.isUrgent ? 'تنبيه عاجل من شركة النفط' : 'تعميم رسمي'} · ${b.title}',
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
  // Tab 0: Boarding-Pass Active Ticket + Live Grace Timer + Telemetry
  // ---------------------------------------------------------------------------

  Widget _buildMyTicketTab() {
    final bk = _activeBooking;
    final completedCount = _history.where((h) => h.status == 'completed').length;
    final readyVehicles = _vehicles.where((v) => !v.isInCooldown).length;
    final openStationsCount = _stations.where((s) => s.overallState == 'الحجز متاح').length;

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        // Compact Driver Telemetry Summary (Tappable shortcuts)
        Row(
          children: [
            Expanded(
              child: _DriverKpiCard(
                label: 'مركبات جاهزة',
                value: '$readyVehicles / ${_vehicles.length}',
                icon: Icons.directions_car_filled_outlined,
                onTap: () => setState(() => _tabIndex = 2),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: _DriverKpiCard(
                label: 'تعبئات مكتملة',
                value: '$completedCount',
                icon: Icons.local_gas_station_outlined,
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: _DriverKpiCard(
                label: 'محطات متاحة',
                value: '$openStationsCount',
                icon: Icons.ev_station_outlined,
                onTap: () => setState(() => _tabIndex = 1),
              ),
            ),
          ],
        ),
        const SizedBox(height: 12),
        // Quick Shortcuts Row
        Row(
          children: [
            Expanded(
              child: _QuickShortcutTile(
                icon: Icons.local_gas_station_rounded,
                label: 'استعراض المحطات',
                onTap: () => setState(() => _tabIndex = 1),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: _QuickShortcutTile(
                icon: Icons.directions_car_rounded,
                label: 'إدارة المركبات',
                onTap: () => setState(() => _tabIndex = 2),
              ),
            ),
          ],
        ),
        const SizedBox(height: 14),

        if (bk != null) ...[
          _buildStatusBanner(bk),
          const SizedBox(height: 12),
          _buildProgressSteps(bk),
          const SizedBox(height: 14),
          _buildBoardingPassTicket(bk),
        ] else ...[
          Card(
            child: Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text('لا يوجد حجز نشط حالياً', style: Theme.of(context).textTheme.titleLarge),
                  const SizedBox(height: 6),
                  Text(
                    'اتبع 3 خطوات واضحة للحصول على دورك دون الوقوف في الطابور:',
                    style: Theme.of(context).textTheme.bodyMedium,
                  ),
                  const SizedBox(height: 16),
                  _SimpleStepRow(
                    number: '1',
                    title: 'أضف لوحتك',
                    subtitle: 'سجّل سيارتك أو دراجتك مرة واحدة برقم اللوحة الفعلية.',
                    done: _vehicles.isNotEmpty,
                  ),
                  const SizedBox(height: 10),
                  const _SimpleStepRow(
                    number: '2',
                    title: 'اختر محطة واحجز',
                    subtitle: 'شاهد حالة المحطات والحد الأقصى وثبّت مقعدك في أقرب دفعة.',
                    done: false,
                  ),
                  const SizedBox(height: 10),
                  const _SimpleStepRow(
                    number: '3',
                    title: 'انتظر رسالة «تحرك الآن»',
                    subtitle: 'ستبدأ ساعة العد التنازلي للوصول عند النداء، ويمكن إبراز QR دون إنترنت.',
                    done: false,
                  ),
                  const SizedBox(height: 18),
                  ElevatedButton.icon(
                    onPressed: () => setState(() => _tabIndex = _vehicles.isEmpty ? 2 : 1),
                    icon: Icon(_vehicles.isEmpty ? Icons.add_circle_outline : Icons.local_gas_station),
                    label: Text(_vehicles.isEmpty ? 'أضف مركبتك الآن' : 'اكتشف المحطات المتاحة'),
                  ),
                ],
              ),
            ),
          ),
        ],

        if (_history.isNotEmpty) ...[
          const SizedBox(height: 22),
          Text('سجل حجوزاتي وتعبئاتي السابقة', style: Theme.of(context).textTheme.titleMedium),
          const SizedBox(height: 10),
          ..._history.take(8).map(
                (h) => Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: Card(
                    child: ListTile(
                      leading: CircleAvatar(
                        backgroundColor: h.status == 'completed'
                            ? DawrakColors.softSuccessBg(context)
                            : DawrakColors.softSurface(context),
                        child: Icon(
                          h.status == 'completed' ? Icons.check_circle_outline : Icons.history,
                          color: h.status == 'completed'
                              ? DawrakColors.softSuccessFg(context)
                              : DawrakColors.accent(context),
                          size: 20,
                        ),
                      ),
                      title: Text(
                        '${h.stationName} · ${h.plateNumber}',
                        style: const TextStyle(fontWeight: FontWeight.w700),
                      ),
                      subtitle: Text(
                        'دور #${h.queueNumber} · ${_statusArabic(h.status)}${h.fueledLiters != null ? ' · ${h.fueledLiters} لتر' : ''}',
                      ),
                      trailing: Text(h.manualCode, style: DawrakTheme.monoTabular(fontSize: 13)),
                    ),
                  ),
                ),
              ),
        ],
      ],
    );
  }

  Widget _buildBoardingPassTicket(BookingDetail bk) {
    final headerColor = bk.allocationStatus == 'emergency_stopped'
        ? DawrakColors.danger
        : (bk.status == 'called' || bk.status == 'arrived')
            ? DawrakColors.success
            : DawrakColors.primaryTeal;

    final graceRemaining = _remainingDuration(bk.graceEndsAt);
    final totalGraceSeconds = (_rules.gracePeriodMinutes * 60).clamp(60, 7200);
    final graceProgress = graceRemaining == null
        ? 0.0
        : (graceRemaining.inSeconds.clamp(0, totalGraceSeconds) / totalGraceSeconds);
    final border = DawrakColors.border(context);
    final accent = DawrakColors.accent(context);

    return Container(
      decoration: BoxDecoration(
        color: Theme.of(context).cardTheme.color,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: border),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        children: [
          // Top Executive Pass Header
          Container(
            width: double.infinity,
            padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 16),
            color: headerColor,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text(
                      'تذكرة وقود إلكترونية · ${bk.fuelLabel}',
                      style: TextStyle(
                        color: Colors.white.withValues(alpha: 0.9),
                        fontSize: 12.5,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    Text(
                      bk.batchNumber != null ? 'الدفعة #${bk.batchNumber}' : 'انتظار #${bk.waitlistPosition ?? '-'}',
                      style: DawrakTheme.monoTabular(fontSize: 13, color: Colors.white),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                Text(
                  bk.stationName,
                  style: DawrakTheme.displayTitle(fontSize: 20, color: Colors.white),
                ),
                const SizedBox(height: 2),
                Text(
                  '${bk.stationCity} · ${bk.stationArea} · ${bk.stationAddress}',
                  style: TextStyle(color: Colors.white.withValues(alpha: 0.88), fontSize: 12.5),
                ),
              ],
            ),
          ),

          // Live Grace Countdown Strip when Called
          if (bk.status == 'called' && bk.graceEndsAt != null) ...[
            Container(
              width: double.infinity,
              color: DawrakColors.softSuccessBg(context),
              padding: const EdgeInsets.fromLTRB(18, 12, 18, 12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Row(
                        children: [
                          Icon(Icons.timer_outlined, size: 18, color: DawrakColors.softSuccessFg(context)),
                          const SizedBox(width: 6),
                          Text(
                            'المهلة المتبقية للوصول للمحطة',
                            style: TextStyle(
                              fontSize: 13,
                              fontWeight: FontWeight.w700,
                              color: DawrakColors.textPrimary(context),
                            ),
                          ),
                        ],
                      ),
                      Text(
                        graceRemaining == null || graceRemaining.inSeconds <= 0
                            ? 'انتهت المهلة'
                            : _formatMmSs(graceRemaining),
                        style: DawrakTheme.monoTabular(
                          fontSize: 18,
                          color: (graceRemaining?.inSeconds ?? 0) <= 180
                              ? DawrakColors.softDangerFg(context)
                              : DawrakColors.softSuccessFg(context),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(6),
                    child: LinearProgressIndicator(
                      value: graceProgress,
                      minHeight: 7,
                      backgroundColor: DawrakColors.surface(context),
                      color: (graceRemaining?.inSeconds ?? 0) <= 180
                          ? DawrakColors.danger
                          : DawrakColors.success,
                    ),
                  ),
                ],
              ),
            ),
          ],

          // Plate Plaque & Queue Grid
          Padding(
            padding: const EdgeInsets.all(18),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'رقم الدور',
                        style: TextStyle(fontSize: 12, color: DawrakColors.textSecondary(context)),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        '#${bk.queueNumber}',
                        style: DawrakTheme.monoTabular(fontSize: 28, color: accent),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        'السقف: ${bk.maxAllowedLiters} لتر',
                        style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  flex: 2,
                  child: _PlatePlaque(
                    plateNumber: bk.plateNumber,
                    vehicleTypeLabel: bk.vehicleTypeLabel,
                    isEmergencyPriority: bk.isEmergencyPriority,
                  ),
                ),
              ],
            ),
          ),

          // Perforated Pass Tear Line
          Row(
            children: [
              Container(
                width: 12,
                height: 24,
                decoration: BoxDecoration(
                  color: Theme.of(context).scaffoldBackgroundColor,
                  borderRadius: const BorderRadius.horizontal(left: Radius.circular(12)),
                ),
              ),
              Expanded(
                child: LayoutBuilder(
                  builder: (context, constraints) {
                    final count = (constraints.constrainWidth() / 10).floor();
                    return Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: List.generate(
                        count,
                        (_) => Container(width: 5, height: 1.5, color: border),
                      ),
                    );
                  },
                ),
              ),
              Container(
                width: 12,
                height: 24,
                decoration: BoxDecoration(
                  color: Theme.of(context).scaffoldBackgroundColor,
                  borderRadius: const BorderRadius.horizontal(right: Radius.circular(12)),
                ),
              ),
            ],
          ),

          // QR + Copyable Manual Code (QR background stays crisp white for camera reliability)
          Padding(
            padding: const EdgeInsets.fromLTRB(18, 14, 18, 20),
            child: Column(
              children: [
                Container(
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(16),
                    border: Border.all(color: border, width: 1.5),
                  ),
                  child: QrImageView(
                    data: bk.qrPayload,
                    version: QrVersions.auto,
                    size: 196,
                    backgroundColor: Colors.white,
                  ),
                ),
                const SizedBox(height: 14),
                Text(
                  'الرمز اليدوي الاحتياطي للموظف',
                  style: TextStyle(fontSize: 12, color: DawrakColors.textSecondary(context)),
                ),
                const SizedBox(height: 6),
                InkWell(
                  borderRadius: BorderRadius.circular(12),
                  onTap: () => _copyManualCode(bk.manualCode),
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 10),
                    decoration: BoxDecoration(
                      color: DawrakColors.softSurface(context),
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: border),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          bk.manualCode,
                          style: DawrakTheme.monoTabular(
                            fontSize: 26,
                            letterSpacing: 4,
                            color: accent,
                          ),
                        ),
                        const SizedBox(width: 12),
                        Icon(Icons.copy_rounded, size: 18, color: accent),
                      ],
                    ),
                  ),
                ),
                if (bk.status == 'waiting' || bk.status == 'waitlisted' || bk.status == 'called') ...[
                  const SizedBox(height: 16),
                  SizedBox(
                    width: double.infinity,
                    child: OutlinedButton.icon(
                      onPressed: _cancelActiveBooking,
                      style: OutlinedButton.styleFrom(
                        foregroundColor: DawrakColors.danger,
                        side: const BorderSide(color: DawrakColors.danger),
                      ),
                      icon: const Icon(Icons.cancel_outlined),
                      label: const Text('إلغاء الحجز وتحرير المقعد'),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildStatusBanner(BookingDetail bk) {
    Color bg;
    Color fg;
    IconData icon;
    String title;
    String subtitle;

    if (bk.allocationStatus == 'emergency_stopped') {
      bg = DawrakColors.danger;
      fg = Colors.white;
      icon = Icons.warning_amber_rounded;
      title = 'إيقاف طارئ — لا تتحركوا';
      subtitle = 'أوقفت المحطة العمل بشكل طارئ. ابقَ بعيداً عن المحطة حتى إشعار رسمي.';
    } else if (bk.allocationStatus == 'paused') {
      bg = DawrakColors.warning;
      fg = Colors.white;
      icon = Icons.pause_circle_outline;
      title = 'المحطة موقوفة مؤقتاً';
      subtitle = 'حجزك محفوظ كما هو، وستصلك رسالة فور استئناف العمل.';
    } else if (bk.status == 'called' || bk.status == 'arrived') {
      bg = DawrakColors.success;
      fg = Colors.white;
      icon = Icons.directions_car_filled;
      title = bk.isEmergencyPriority
          ? 'أولوية طوارئ (5%) — تحرك الآن'
          : (bk.status == 'arrived' ? 'تم التحقق من وصولك — جاهز للتعبئة' : 'تحرك الآن — حان دور دفعتك');
      subtitle = 'توجه إلى المحطة وأبرز رمز QR أعلاه لمطابقة اللوحة (${bk.plateNumber}).';
    } else if (bk.status == 'waitlisted') {
      bg = DawrakColors.primaryTeal;
      fg = Colors.white;
      icon = Icons.hourglass_top;
      title = 'قائمة الانتظار — المركز #${bk.waitlistPosition ?? '-'}';
      subtitle = 'لا تتحرك الآن. سيتم ترقيتك تلقائياً فور تحرر مقعد في نفس المسار.';
    } else {
      bg = DawrakColors.amberAccent;
      fg = DawrakColors.primaryTealDark;
      icon = Icons.schedule;
      title = 'لا تتحرك الآن — انتظر النداء';
      subtitle = 'حجزك مؤكد في الدفعة #${bk.batchNumber ?? '-'}. تحرك فقط عندما تتحول التذكرة للأخضر.';
    }

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: fg, size: 30),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title, style: DawrakTheme.displayTitle(fontSize: 17.5, color: fg)),
                const SizedBox(height: 4),
                Text(subtitle, style: TextStyle(color: fg.withValues(alpha: 0.94), fontSize: 13.5)),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildProgressSteps(BookingDetail bk) {
    final step = bk.status == 'completed'
        ? 4
        : bk.status == 'arrived'
            ? 3
            : bk.status == 'called'
                ? 2
                : 1;
    const labels = ['تم الحجز', 'نداء الدفعة', 'تم التحقق', 'تمت التعبئة'];
    final border = DawrakColors.border(context);
    final secondary = DawrakColors.textSecondary(context);
    final accent = DawrakColors.accent(context);

    return Card(
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 14, horizontal: 10),
        child: Row(
          children: List.generate(labels.length, (i) {
            final active = i + 1 <= step;
            return Expanded(
              child: Column(
                children: [
                  CircleAvatar(
                    radius: 14,
                    backgroundColor: active ? DawrakColors.success : border,
                    child: active
                        ? const Icon(Icons.check, size: 15, color: Colors.white)
                        : Text(
                            '${i + 1}',
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w700,
                              color: secondary,
                            ),
                          ),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    labels[i],
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: active ? FontWeight.w700 : FontWeight.w500,
                      color: active ? accent : secondary,
                    ),
                    textAlign: TextAlign.center,
                  ),
                ],
              ),
            );
          }),
        ),
      ),
    );
  }

  // ---------------------------------------------------------------------------
  // Tab 1: Smart Station Discovery + Filter + Instant Recommendation
  // ---------------------------------------------------------------------------

  Widget _buildStationsTab() {
    final selectedVehicle = _vehicles.isEmpty
        ? null
        : _vehicles.firstWhere((v) => v.id == _selectedVehicleId, orElse: () => _vehicles.first);

    final cities = _stations.map((s) => s.city).where((c) => c.trim().isNotEmpty).toSet().toList();

    final filteredStations = _stations.where((st) {
      if (_selectedCity != null && st.city != _selectedCity) return false;
      if (_onlyImmediateAvailable) {
        final lane = selectedVehicle == null
            ? st.fuels.cast<StationFuelLane?>().firstWhere((f) => f?.canBook == true, orElse: () => null)
            : st.fuels
                .cast<StationFuelLane?>()
                .firstWhere((f) => f?.fuelType == selectedVehicle.fuelType, orElse: () => null);
        if (lane == null || !lane.canBook || lane.waitlistOnly) return false;
      }
      return true;
    }).toList();

    // Best immediate recommendation matching driver's selected vehicle
    PublicStation? recommendedStation;
    if (selectedVehicle != null && !selectedVehicle.isInCooldown && _activeBooking == null) {
      recommendedStation = _stations.cast<PublicStation?>().firstWhere((st) {
        if (st == null) return false;
        final lane = st.fuels
            .cast<StationFuelLane?>()
            .firstWhere((f) => f?.fuelType == selectedVehicle.fuelType, orElse: () => null);
        return lane != null && lane.canBook && !lane.waitlistOnly;
      }, orElse: () => null);
    }

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        // Transparent Rules Strip
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('قواعد الحجز المعلنة من شركة النفط', style: Theme.of(context).textTheme.titleMedium),
                const SizedBox(height: 6),
                Text(
                  'سقف السيارة ${_rules.maxLitersCar} لتر · سقف الدراجة ${_rules.maxLitersMotorcycle} لتر · مهلة الوصول ${_rules.gracePeriodMinutes} دقيقة · المنع بعد التعبئة ${_rules.cooldownHours} ساعة',
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(fontSize: 13),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),

        // Vehicle Selector
        if (_vehicles.isNotEmpty)
          Card(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  DropdownButtonHideUnderline(
                    child: DropdownButton<int>(
                      isExpanded: true,
                      value: selectedVehicle?.id,
                      items: _vehicles
                          .map((v) => DropdownMenuItem<int>(
                                value: v.id,
                                child: Text('المركبة: ${v.plateNumber} (${v.typeLabel} · ${v.fuelLabel})'),
                              ))
                          .toList(),
                      onChanged: (val) => setState(() => _selectedVehicleId = val),
                    ),
                  ),
                  if (selectedVehicle != null && selectedVehicle.isInCooldown) ...[
                    const Divider(height: 12),
                    Text(
                      'هذه المركبة في فترة المنع المؤقت (${_formatCooldownRemaining(selectedVehicle.cooldownUntil)}).',
                      style: TextStyle(
                        color: DawrakColors.softDangerFg(context),
                        fontSize: 12.5,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ],
                ],
              ),
            ),
          )
        else
          Card(
            child: ListTile(
              leading: Icon(Icons.info_outline, color: DawrakColors.softWarningFg(context)),
              title: const Text('أضف مركبتك أولاً لتفعيل زر الحجز'),
              trailing: TextButton(
                onPressed: () => setState(() => _tabIndex = 2),
                child: const Text('إضافة'),
              ),
            ),
          ),
        const SizedBox(height: 12),

        // Smart Recommended Station Card
        if (recommendedStation != null && selectedVehicle != null) ...[
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: DawrakColors.primaryTeal,
              borderRadius: BorderRadius.circular(18),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text(
                      'ترشيح سريع لمسار ${selectedVehicle.fuelLabel}',
                      style: const TextStyle(
                        color: DawrakColors.amberAccent,
                        fontWeight: FontWeight.w700,
                        fontSize: 12.5,
                      ),
                    ),
                    const Icon(Icons.bolt, color: DawrakColors.amberAccent, size: 18),
                  ],
                ),
                const SizedBox(height: 6),
                Text(
                  recommendedStation.name,
                  style: DawrakTheme.displayTitle(fontSize: 18, color: Colors.white),
                ),
                const SizedBox(height: 2),
                Text(
                  '${recommendedStation.city} · ${recommendedStation.area} — حجز فوري متاح الآن',
                  style: TextStyle(color: Colors.white.withValues(alpha: 0.9), fontSize: 13),
                ),
                const SizedBox(height: 12),
                ElevatedButton.icon(
                  style: ElevatedButton.styleFrom(
                    backgroundColor: DawrakColors.amberAccent,
                    foregroundColor: DawrakColors.primaryTealDark,
                  ),
                  onPressed: _bookingInProgress ? null : () => _bookAtStation(recommendedStation!),
                  icon: const Icon(Icons.flash_on),
                  label: const Text('احجز دوري هنا مباشرة'),
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),
        ],

        // City & Availability Filter Bar
        if (_stations.isNotEmpty) ...[
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(
              children: [
                FilterChip(
                  label: const Text('المتاحة للحجز الفوري'),
                  selected: _onlyImmediateAvailable,
                  onSelected: (v) => setState(() => _onlyImmediateAvailable = v),
                ),
                const SizedBox(width: 8),
                ChoiceChip(
                  label: const Text('كل المدن'),
                  selected: _selectedCity == null,
                  onSelected: (_) => setState(() => _selectedCity = null),
                ),
                ...cities.map(
                  (city) => Padding(
                    padding: const EdgeInsetsDirectional.only(start: 8),
                    child: ChoiceChip(
                      label: Text(city),
                      selected: _selectedCity == city,
                      onSelected: (_) => setState(() => _selectedCity = _selectedCity == city ? null : city),
                    ),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),
        ],

        if (filteredStations.isEmpty)
          const Padding(
            padding: EdgeInsets.all(24),
            child: Center(child: Text('لا توجد محطات مطابقة للتصفية الحالية.')),
          ),

        ...filteredStations.map((st) {
          final matchingLane = selectedVehicle == null
              ? (st.fuels.isNotEmpty ? st.fuels.first : null)
              : st.fuels
                  .cast<StationFuelLane?>()
                  .firstWhere((f) => f?.fuelType == selectedVehicle.fuelType, orElse: () => null);
          final vehicleInCooldown = selectedVehicle?.isInCooldown ?? false;
          final canBook = matchingLane?.canBook == true &&
              !_bookingInProgress &&
              _activeBooking == null &&
              !vehicleInCooldown;

          return Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Expanded(
                          child: Text(st.name, style: Theme.of(context).textTheme.titleMedium),
                        ),
                        Text(
                          st.overallState,
                          style: TextStyle(
                            fontSize: 13,
                            fontWeight: FontWeight.w700,
                            color: st.overallState == 'الحجز متاح'
                                ? DawrakColors.softSuccessFg(context)
                                : st.overallState == 'موقوفة مؤقتًا'
                                    ? DawrakColors.softDangerFg(context)
                                    : DawrakColors.textSecondary(context),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Text('${st.city} · ${st.area} · ${st.address}', style: Theme.of(context).textTheme.bodyMedium),
                    if (st.fuels.isNotEmpty) ...[
                      const SizedBox(height: 10),
                      Row(
                        children: st.fuels.map((lane) {
                          final isSelectedFuel = selectedVehicle?.fuelType == lane.fuelType;
                          final accent = DawrakColors.accent(context);
                          return Expanded(
                            child: Container(
                              margin: EdgeInsetsDirectional.only(end: lane == st.fuels.last ? 0 : 8),
                              padding: const EdgeInsets.all(10),
                              decoration: BoxDecoration(
                                color: isSelectedFuel
                                    ? accent.withValues(alpha: 0.08)
                                    : DawrakColors.softSurface(context),
                                borderRadius: BorderRadius.circular(12),
                                border: Border.all(
                                  color: isSelectedFuel ? accent : DawrakColors.border(context),
                                ),
                              ),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    lane.fuelLabel,
                                    style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13),
                                  ),
                                  const SizedBox(height: 2),
                                  Text(
                                    lane.publicState,
                                    style: TextStyle(
                                      fontSize: 12,
                                      fontWeight: FontWeight.w600,
                                      color: lane.canBook && !lane.waitlistOnly
                                          ? DawrakColors.softSuccessFg(context)
                                          : lane.waitlistOnly
                                              ? DawrakColors.softWarningFg(context)
                                              : DawrakColors.textSecondary(context),
                                    ),
                                  ),
                                  if (lane.maxLitersCar != null) ...[
                                    const SizedBox(height: 2),
                                    Text(
                                      'سقف ${lane.maxLitersCar}/${lane.maxLitersMotorcycle ?? _rules.maxLitersMotorcycle} لتر',
                                      style: TextStyle(fontSize: 11, color: DawrakColors.textSecondary(context)),
                                    ),
                                  ],
                                ],
                              ),
                            ),
                          );
                        }).toList(),
                      ),
                    ],
                    const SizedBox(height: 12),
                    ElevatedButton(
                      onPressed: canBook ? () => _bookAtStation(st) : null,
                      child: Text(
                        _activeBooking != null
                            ? 'لديك حجز نشط بالفعل'
                            : vehicleInCooldown
                                ? 'المركبة في فترة المنع المؤقت'
                                : (matchingLane?.waitlistOnly == true
                                    ? 'تسجيل في قائمة الانتظار'
                                    : 'احجز دوري في هذه المحطة'),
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
  // Tab 2: Vehicles & Live Cooldown Countdown
  // ---------------------------------------------------------------------------

  Widget _buildVehiclesTab() {
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        ElevatedButton.icon(
          onPressed: _openAddVehicleSheet,
          icon: const Icon(Icons.add),
          label: const Text('إضافة مركبة جديدة (سيارة / دراجة)'),
        ),
        const SizedBox(height: 14),
        if (_vehicles.isEmpty)
          const Card(
            child: Padding(
              padding: EdgeInsets.all(24),
              child: Text(
                'لم تضف أي مركبة بعد. الحجز مرتبط برقم اللوحة الفعلية ولا يمكن تحويله.',
                textAlign: TextAlign.center,
              ),
            ),
          ),
        ..._vehicles.map(
          (v) {
            final inCooldown = v.isInCooldown;
            return Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Card(
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        children: [
                          CircleAvatar(
                            backgroundColor: DawrakColors.accent(context).withValues(alpha: 0.14),
                            child: Icon(
                              v.type == 'car' ? Icons.directions_car : Icons.two_wheeler,
                              color: DawrakColors.accent(context),
                            ),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: _PlatePlaque(
                              plateNumber: v.plateNumber,
                              vehicleTypeLabel: '${v.typeLabel} · ${v.fuelLabel}',
                              isEmergencyPriority: v.priorityFlag,
                            ),
                          ),
                          IconButton(
                            tooltip: 'حذف المركبة',
                            icon: Icon(Icons.delete_outline, color: DawrakColors.softDangerFg(context)),
                            onPressed: () => _confirmDeleteVehicle(v),
                          ),
                        ],
                      ),
                      const SizedBox(height: 10),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Text(
                            inCooldown
                                ? 'فترة منع مؤقت: ${_formatCooldownRemaining(v.cooldownUntil)}'
                                : 'جاهزة للحجز والتعبئة الآن',
                            style: TextStyle(
                              fontSize: 12.5,
                              fontWeight: FontWeight.w700,
                              color: inCooldown
                                  ? DawrakColors.softDangerFg(context)
                                  : DawrakColors.softSuccessFg(context),
                            ),
                          ),
                          if (!inCooldown && _selectedVehicleId != v.id)
                            TextButton(
                              onPressed: () {
                                setState(() {
                                  _selectedVehicleId = v.id;
                                  _tabIndex = 1;
                                });
                              },
                              child: const Text('احجز بها'),
                            ),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
            );
          },
        ),
      ],
    );
  }

  // ---------------------------------------------------------------------------
  // Tab 3: Broadcasts, Notifications & Complaints
  // ---------------------------------------------------------------------------

  Widget _buildInboxTab() {
    final accent = DawrakColors.accent(context);
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Row(
          children: [
            Expanded(
              child: ChoiceChip(
                label: const Center(child: Text('الإشعارات والتعاميم')),
                selected: !_showComplaintsSection,
                onSelected: (_) => setState(() => _showComplaintsSection = false),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: ChoiceChip(
                label: const Center(child: Text('الشكاوى والمتابعة')),
                selected: _showComplaintsSection,
                onSelected: (_) => setState(() => _showComplaintsSection = true),
              ),
            ),
          ],
        ),
        const SizedBox(height: 14),
        if (!_showComplaintsSection) ...[
          if (_broadcasts.isNotEmpty) ...[
            Text('تعاميم شركة النفط النشطة', style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 8),
            ..._broadcasts.map(
              (b) => Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: Card(
                  color: b.isUrgent ? DawrakColors.softDangerBg(context) : null,
                  child: ListTile(
                    leading: Icon(
                      b.isUrgent ? Icons.campaign : Icons.verified_outlined,
                      color: b.isUrgent ? DawrakColors.softDangerFg(context) : accent,
                    ),
                    title: Text(b.title, style: const TextStyle(fontWeight: FontWeight.w700)),
                    subtitle: Text('${b.message}\n${_formatDateTime(b.createdAt)}'),
                  ),
                ),
              ),
            ),
            const SizedBox(height: 10),
          ],
          if (_notifications.isEmpty)
            const Card(
              child: Padding(
                padding: EdgeInsets.all(20),
                child: Text('لا توجد إشعارات شخصية حالياً.', textAlign: TextAlign.center),
              ),
            ),
          ..._notifications.map(
            (n) => Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Card(
                child: ListTile(
                  leading: CircleAvatar(
                    radius: 16,
                    backgroundColor: n.isUnread ? accent : DawrakColors.softSurface(context),
                    child: Icon(
                      Icons.notifications_none,
                      size: 18,
                      color: n.isUnread
                          ? (DawrakColors.isDark(context) ? DawrakColors.primaryTealDark : Colors.white)
                          : DawrakColors.textSecondary(context),
                    ),
                  ),
                  title: Text(n.title, style: const TextStyle(fontWeight: FontWeight.w700)),
                  subtitle: Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: Text('${n.body}\n${_formatDateTime(n.createdAt)}'),
                  ),
                ),
              ),
            ),
          ),
        ] else ...[
          ElevatedButton.icon(
            onPressed: _openSubmitComplaintSheet,
            icon: const Icon(Icons.report_problem_outlined),
            label: const Text('تقديم شكوى جديدة'),
          ),
          const SizedBox(height: 12),
          if (_complaints.isEmpty)
            const Card(
              child: Padding(
                padding: EdgeInsets.all(20),
                child: Text('لا توجد شكاوى مسجلة.', textAlign: TextAlign.center),
              ),
            ),
          ..._complaints.map(
            (c) => Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Card(
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '${c.stationName ?? 'عامة'} · ${_complaintStatusArabic(c.status)}',
                        style: const TextStyle(fontWeight: FontWeight.w700),
                      ),
                      const SizedBox(height: 6),
                      Text(c.message),
                      if (c.reply != null && c.reply!.isNotEmpty) ...[
                        const Divider(height: 18),
                        Text(
                          'رد الإدارة: ${c.reply}',
                          style: TextStyle(color: DawrakColors.softSuccessFg(context), fontWeight: FontWeight.w600),
                        ),
                      ],
                    ],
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

  String _formatCooldownRemaining(String? iso) {
    final rem = _remainingDuration(iso);
    if (rem == null || rem.inSeconds <= 0) return 'جاهزة';
    final hrs = rem.inHours;
    final mins = rem.inMinutes % 60;
    return 'متبقي $hrs ساعة و $mins دقيقة';
  }

  String _formatDateTime(String raw) {
    final dt = DateTime.tryParse(raw)?.toLocal();
    if (dt == null) return '';
    final y = dt.year.toString();
    final m = dt.month.toString().padLeft(2, '0');
    final d = dt.day.toString().padLeft(2, '0');
    final h = dt.hour.toString().padLeft(2, '0');
    final min = dt.minute.toString().padLeft(2, '0');
    return '$y-$m-$d  $h:$min';
  }

  String _statusArabic(String status) {
    switch (status) {
      case 'waiting':
        return 'منتظر';
      case 'waitlisted':
        return 'قائمة انتظار';
      case 'called':
        return 'مُنادى';
      case 'arrived':
        return 'واصل';
      case 'completed':
        return 'مكتمل';
      case 'no_show':
        return 'غائب';
      case 'cancelled':
        return 'ملغي';
      case 'expired':
        return 'منتهي';
      default:
        return status;
    }
  }

  String _complaintStatusArabic(String status) {
    switch (status) {
      case 'open':
        return 'مفتوحة';
      case 'in_review':
        return 'قيد المراجعة';
      case 'resolved':
        return 'تم الحل';
      default:
        return status;
    }
  }
}

class _DriverKpiCard extends StatelessWidget {
  final String label;
  final String value;
  final IconData icon;
  final VoidCallback? onTap;

  const _DriverKpiCard({
    required this.label,
    required this.value,
    required this.icon,
    this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final accent = DawrakColors.accent(context);
    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(icon, size: 17, color: accent),
              const SizedBox(height: 6),
              Text(value, style: DawrakTheme.monoTabular(fontSize: 16, color: accent)),
              const SizedBox(height: 2),
              Text(
                label,
                style: TextStyle(fontSize: 11, color: DawrakColors.textSecondary(context)),
                overflow: TextOverflow.ellipsis,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _QuickShortcutTile extends StatelessWidget {
  final IconData icon;
  final String label;
  final VoidCallback onTap;

  const _QuickShortcutTile({
    required this.icon,
    required this.label,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final accent = DawrakColors.accent(context);
    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(icon, size: 18, color: accent),
              const SizedBox(width: 8),
              Flexible(
                child: Text(
                  label,
                  style: TextStyle(
                    fontSize: 12.8,
                    fontWeight: FontWeight.w700,
                    color: DawrakColors.textPrimary(context),
                  ),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _PlatePlaque extends StatelessWidget {
  final String plateNumber;
  final String vehicleTypeLabel;
  final bool isEmergencyPriority;

  const _PlatePlaque({
    required this.plateNumber,
    required this.vehicleTypeLabel,
    required this.isEmergencyPriority,
  });

  @override
  Widget build(BuildContext context) {
    final accent = DawrakColors.accent(context);
    final dangerFg = DawrakColors.softDangerFg(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: DawrakColors.softSurface(context),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(
          color: isEmergencyPriority ? dangerFg : accent,
          width: 1.5,
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(
                vehicleTypeLabel,
                style: TextStyle(
                  fontSize: 11.5,
                  color: DawrakColors.textSecondary(context),
                  fontWeight: FontWeight.w600,
                ),
              ),
              if (isEmergencyPriority)
                Text(
                  'طوارئ 5%',
                  style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: dangerFg),
                ),
            ],
          ),
          const SizedBox(height: 4),
          Text(
            plateNumber,
            style: DawrakTheme.displayTitle(fontSize: 17.5, color: DawrakColors.textPrimary(context)),
          ),
        ],
      ),
    );
  }
}

class _SimpleStepRow extends StatelessWidget {
  final String number;
  final String title;
  final String subtitle;
  final bool done;

  const _SimpleStepRow({
    required this.number,
    required this.title,
    required this.subtitle,
    required this.done,
  });

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        CircleAvatar(
          radius: 15,
          backgroundColor: done ? DawrakColors.success : DawrakColors.primaryTeal,
          child: done
              ? const Icon(Icons.check, size: 16, color: Colors.white)
              : Text(number, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 13)),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(title, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14.5)),
              Text(subtitle, style: Theme.of(context).textTheme.bodyMedium?.copyWith(fontSize: 13)),
            ],
          ),
        ),
      ],
    );
  }
}
