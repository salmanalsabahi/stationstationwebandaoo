import 'dart:async';
import 'package:flutter/material.dart';
import 'package:qr_flutter/qr_flutter.dart';
import 'package:uuid/uuid.dart';
import '../models/dawrak_models.dart';
import '../services/api_client.dart';
import '../services/local_storage_service.dart';
import '../theme/dawrak_theme.dart';
import '../widgets/server_settings_sheet.dart';

class DriverHomeScreen extends StatefulWidget {
  final AuthUser user;
  final LocalStorageService storage;
  final ApiClient api;
  final VoidCallback onLogout;

  const DriverHomeScreen({
    super.key,
    required this.user,
    required this.storage,
    required this.api,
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
  List<BookingHistoryItem> _history = [];
  List<Vehicle> _vehicles = [];
  int? _selectedVehicleId;
  List<PublicStation> _stations = [];
  BookingRules _rules = BookingRules.defaults();
  List<AppNotification> _notifications = [];
  int _unreadCount = 0;
  List<ComplaintItem> _complaints = [];
  bool _showComplaintsSection = false;

  Timer? _pollTimer;

  @override
  void initState() {
    super.initState();
    _hydrateFromCache();
    _refreshAll();
    // Respect low-bandwidth rule: calm 25s refresh interval only while active
    _pollTimer = Timer.periodic(const Duration(seconds: 25), (_) {
      if (mounted) _refreshAll(silent: true);
    });
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    super.dispose();
  }

  void _hydrateFromCache() {
    final cachedBooking = widget.storage.cachedActiveBooking;
    final cachedStations = widget.storage.cachedStations;
    final cachedRules = widget.storage.cachedRules;
    if (cachedBooking != null || cachedStations.isNotEmpty) {
      setState(() {
        _activeBooking = cachedBooking;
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
      ]);

      final booking = results[0] as BookingDetail?;
      final vehicles = results[1] as List<Vehicle>;
      final stData = results[2] as ({List<PublicStation> stations, BookingRules rules});
      final history = results[3] as List<BookingHistoryItem>;
      final notifData = results[4] as ({List<AppNotification> notifications, int unreadCount});
      final complaints = results[5] as List<ComplaintItem>;

      if (!mounted) return;
      setState(() {
        _activeBooking = booking;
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
        content: Text(text),
        backgroundColor: isError ? DawrakColors.danger : DawrakColors.primaryTeal,
      ),
    );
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

    final maxLiters = vehicle.type == 'car' ? _rules.maxLitersCar : _rules.maxLitersMotorcycle;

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
            const Divider(height: 22),
            Text('• الحد الأقصى للتعبئة: $maxLiters لتر'),
            Text('• مدة السماح للوصول بعد النداء: ${_rules.gracePeriodMinutes} دقيقة'),
            Text('• فترة المنع بعد التعبئة: ${_rules.cooldownHours} ساعة'),
            const SizedBox(height: 10),
            const Text(
              'لا تتحرك إلى المحطة بعد الحجز؛ انتظر وصول رسالة «تحرك الآن» لدفعتك.',
              style: TextStyle(fontWeight: FontWeight.w700, color: DawrakColors.amberDark),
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
      setState(() {
        _activeBooking = res.booking;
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
            style: ElevatedButton.styleFrom(backgroundColor: DawrakColors.danger),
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
                              _showMessage('تمت إضافة المركبة بنجاح.');
                              await _refreshAll();
                            } catch (e) {
                              _showMessage(e.toString(), isError: true);
                              setModalState(() => submitting = false);
                            }
                          },
                    child: submitting
                        ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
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
                        ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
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

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text('دورك · ${widget.user.name}', overflow: TextOverflow.ellipsis),
        actions: [
          IconButton(
            tooltip: 'تحديث',
            onPressed: () => _refreshAll(),
            icon: const Icon(Icons.refresh),
          ),
          IconButton(
            tooltip: 'إعدادات السيرفر',
            onPressed: () => showServerSettingsSheet(context, storage: widget.storage, api: widget.api),
            icon: const Icon(Icons.settings_ethernet),
          ),
          IconButton(
            tooltip: 'تسجيل الخروج',
            onPressed: widget.onLogout,
            icon: const Icon(Icons.logout),
          ),
        ],
      ),
      body: Column(
        children: [
          if (_offlineCacheActive)
            Container(
              width: double.infinity,
              color: DawrakColors.warningSoft,
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
              child: const Row(
                children: [
                  Icon(Icons.wifi_off, size: 18, color: DawrakColors.amberDark),
                  SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      'وضع عدم الاتصال: تُعرض تذكرة QR المحفوظة محلياً ويمكنك إبرازها للموظف عند المحطة.',
                      style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: DawrakColors.amberDark),
                    ),
                  ),
                ],
              ),
            ),
          if (_error != null && !_offlineCacheActive)
            Container(
              width: double.infinity,
              color: DawrakColors.dangerSoft,
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
              child: Text(_error!, style: const TextStyle(color: DawrakColors.danger, fontSize: 13)),
            ),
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
                      ],
                    ),
                  ),
          ),
        ],
      ),
      bottomNavigationBar: NavigationBar(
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
        ],
      ),
    );
  }

  // ---------------------------------------------------------------------------
  // Tab 0: Active Ticket + Offline QR + 3-Step Guide
  // ---------------------------------------------------------------------------

  Widget _buildMyTicketTab() {
    final bk = _activeBooking;
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        if (bk != null) ...[
          _buildStatusBanner(bk),
          const SizedBox(height: 14),
          _buildProgressSteps(bk),
          const SizedBox(height: 14),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                children: [
                  Text(
                    bk.stationName,
                    style: Theme.of(context).textTheme.titleLarge,
                    textAlign: TextAlign.center,
                  ),
                  const SizedBox(height: 4),
                  Text(
                    '${bk.stationCity} · ${bk.stationArea} · ${bk.fuelLabel}',
                    style: Theme.of(context).textTheme.bodyMedium,
                  ),
                  const SizedBox(height: 16),
                  // Prominent Plate & Queue Number
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.symmetric(vertical: 14, horizontal: 16),
                    decoration: BoxDecoration(
                      color: DawrakColors.lightCanvas,
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(color: DawrakColors.lightBorder),
                    ),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceAround,
                      children: [
                        Column(
                          children: [
                            const Text('رقم الدور', style: TextStyle(fontSize: 12, color: DawrakColors.lightTextSecondary)),
                            const SizedBox(height: 4),
                            Text(
                              '#${bk.queueNumber}',
                              style: DawrakTheme.monoTabular(fontSize: 24, color: DawrakColors.primaryTeal),
                            ),
                          ],
                        ),
                        Container(width: 1, height: 38, color: DawrakColors.lightBorder),
                        Column(
                          children: [
                            const Text('رقم اللوحة', style: TextStyle(fontSize: 12, color: DawrakColors.lightTextSecondary)),
                            const SizedBox(height: 4),
                            Text(
                              bk.plateNumber,
                              style: DawrakTheme.displayTitle(fontSize: 20, color: DawrakColors.primaryTealDark),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 18),
                  // Offline-Ready QR Code
                  Container(
                    padding: const EdgeInsets.all(14),
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: BorderRadius.circular(16),
                      border: Border.all(color: DawrakColors.lightBorder, width: 1.5),
                    ),
                    child: QrImageView(
                      data: bk.qrPayload,
                      version: QrVersions.auto,
                      size: 200,
                      backgroundColor: Colors.white,
                    ),
                  ),
                  const SizedBox(height: 14),
                  const Text('الرمز اليدوي للموظف', style: TextStyle(fontSize: 12, color: DawrakColors.lightTextSecondary)),
                  const SizedBox(height: 4),
                  Text(
                    bk.manualCode,
                    style: DawrakTheme.monoTabular(
                      fontSize: 28,
                      letterSpacing: 4,
                      color: DawrakColors.primaryTeal,
                    ),
                  ),
                  const SizedBox(height: 10),
                  Text(
                    bk.batchNumber != null
                        ? 'الدفعة #${bk.batchNumber} · السقف المسموح: ${bk.maxAllowedLiters} لتر'
                        : 'قائمة الانتظار (المركز #${bk.waitlistPosition ?? '-'}) · السقف: ${bk.maxAllowedLiters} لتر',
                    style: Theme.of(context).textTheme.bodyMedium,
                    textAlign: TextAlign.center,
                  ),
                  if (bk.status == 'waiting' || bk.status == 'waitlisted' || bk.status == 'called') ...[
                    const SizedBox(height: 18),
                    OutlinedButton.icon(
                      onPressed: _cancelActiveBooking,
                      style: OutlinedButton.styleFrom(
                        foregroundColor: DawrakColors.danger,
                        side: const BorderSide(color: DawrakColors.danger),
                      ),
                      icon: const Icon(Icons.cancel_outlined),
                      label: const Text('إلغاء الحجز وتحرير المقعد'),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ] else ...[
          // 3-Step Clear Driver Onboarding
          Card(
            child: Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text('لا يوجد حجز نشط حالياً', style: Theme.of(context).textTheme.titleLarge),
                  const SizedBox(height: 6),
                  Text(
                    'اتبع 3 خطوات بسيطة للحصول على دورك دون الوقوف في الطابور:',
                    style: Theme.of(context).textTheme.bodyMedium,
                  ),
                  const SizedBox(height: 16),
                  _SimpleStepRow(number: '1', title: 'أضف لوحتك', subtitle: 'سجّل سيارتك أو دراجتك مرة واحدة برقم اللوحة.', done: _vehicles.isNotEmpty),
                  const SizedBox(height: 10),
                  const _SimpleStepRow(number: '2', title: 'اختر محطة واحجز', subtitle: 'شاهد القواعد بوضوح وثبّت دورك في أقرب دفعة.', done: false),
                  const SizedBox(height: 10),
                  const _SimpleStepRow(number: '3', title: 'انتظر رسالة «تحرك الآن»', subtitle: 'ابرز رمز QR عند المحطة حتى لو انقطع الإنترنت.', done: false),
                  const SizedBox(height: 18),
                  ElevatedButton.icon(
                    onPressed: () => setState(() => _tabIndex = _vehicles.isEmpty ? 2 : 1),
                    icon: Icon(_vehicles.isEmpty ? Icons.add_circle_outline : Icons.local_gas_station),
                    label: Text(_vehicles.isEmpty ? 'أضف مركبتك الآن' : 'تصفح المحطات المتاحة'),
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
                      title: Text('${h.stationName} · ${h.plateNumber}', style: const TextStyle(fontWeight: FontWeight.w700)),
                      subtitle: Text('دور #${h.queueNumber} · ${_statusArabic(h.status)}${h.fueledLiters != null ? ' · ${h.fueledLiters} لتر' : ''}'),
                      trailing: Text(h.manualCode, style: DawrakTheme.monoTabular(fontSize: 13)),
                    ),
                  ),
                ),
              ),
        ],
      ],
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
      subtitle = 'حجزك مؤكد في الدفعة #${bk.batchNumber ?? '-'}. تحرك فقط عندما تتحول الشاشة للأخضر.';
    }

    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: fg, size: 32),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title, style: DawrakTheme.displayTitle(fontSize: 18, color: fg)),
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
                    backgroundColor: active ? DawrakColors.success : DawrakColors.lightBorder,
                    child: Text(
                      '${i + 1}',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w700,
                        color: active ? Colors.white : DawrakColors.lightTextSecondary,
                      ),
                    ),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    labels[i],
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: active ? FontWeight.w700 : FontWeight.w500,
                      color: active ? DawrakColors.primaryTeal : DawrakColors.lightTextSecondary,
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
  // Tab 1: Public Stations & Booking Rules Transparency
  // ---------------------------------------------------------------------------

  Widget _buildStationsTab() {
    final selectedVehicle = _vehicles.isEmpty
        ? null
        : _vehicles.firstWhere((v) => v.id == _selectedVehicleId, orElse: () => _vehicles.first);

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        // Transparent Rules Card
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('قواعد الحجز المعلنة', style: Theme.of(context).textTheme.titleMedium),
                const SizedBox(height: 6),
                Text(
                  'سقف السيارة ${_rules.maxLitersCar} لتر · سقف الدراجة ${_rules.maxLitersMotorcycle} لتر · سماح الوصول ${_rules.gracePeriodMinutes} دقيقة · المنع بعد التعبئة ${_rules.cooldownHours} ساعة',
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
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
              child: DropdownButtonHideUnderline(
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
            ),
          )
        else
          Card(
            child: ListTile(
              leading: const Icon(Icons.info_outline, color: DawrakColors.amberDark),
              title: const Text('أضف مركبتك أولاً لتفعيل زر الحجز'),
              trailing: TextButton(
                onPressed: () => setState(() => _tabIndex = 2),
                child: const Text('إضافة'),
              ),
            ),
          ),
        const SizedBox(height: 14),

        if (_stations.isEmpty)
          const Padding(
            padding: EdgeInsets.all(24),
            child: Center(child: Text('لا توجد محطات معتمدة متاحة حالياً.')),
          ),

        ..._stations.map((st) {
          final matchingLane = selectedVehicle == null
              ? (st.fuels.isNotEmpty ? st.fuels.first : null)
              : st.fuels
                  .cast<StationFuelSummary?>()
                  .firstWhere((f) => f?.fuelType == selectedVehicle.fuelType, orElse: () => null);
          final canBook = matchingLane?.canBook == true && !_bookingInProgress && _activeBooking == null;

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
                                ? DawrakColors.success
                                : st.overallState == 'موقوفة مؤقتًا'
                                    ? DawrakColors.danger
                                    : DawrakColors.lightTextSecondary,
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Text('${st.city} · ${st.area} · ${st.address}', style: Theme.of(context).textTheme.bodyMedium),
                    if (st.fuels.isNotEmpty) ...[
                      const SizedBox(height: 8),
                      Text(
                        st.fuels.map((f) => '${f.fuelLabel}: ${f.publicState}').join('  ·  '),
                        style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
                      ),
                    ],
                    const SizedBox(height: 12),
                    ElevatedButton(
                      onPressed: canBook ? () => _bookAtStation(st) : null,
                      child: Text(
                        _activeBooking != null
                            ? 'لديك حجز نشط بالفعل'
                            : (matchingLane?.waitlistOnly == true ? 'تسجيل في قائمة الانتظار' : 'احجز دوري في هذه المحطة'),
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
  // Tab 2: Vehicles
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
          (v) => Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: Card(
              child: ListTile(
                leading: CircleAvatar(
                  backgroundColor: DawrakColors.primaryTeal.withValues(alpha: 0.1),
                  child: Icon(
                    v.type == 'car' ? Icons.directions_car : Icons.two_wheeler,
                    color: DawrakColors.primaryTeal,
                  ),
                ),
                title: Text(v.plateNumber, style: DawrakTheme.displayTitle(fontSize: 16)),
                subtitle: Text(
                  '${v.typeLabel} · ${v.fuelLabel}${v.priorityFlag ? ' · أولوية طوارئ موثقة 5%' : ''}${v.isInCooldown ? ' · في فترة منع' : ''}',
                ),
                trailing: IconButton(
                  tooltip: 'حذف المركبة',
                  icon: const Icon(Icons.delete_outline, color: DawrakColors.danger),
                  onPressed: () async {
                    try {
                      await widget.api.deleteVehicle(v.id);
                      _showMessage('تم حذف المركبة.');
                      await _refreshAll();
                    } catch (e) {
                      _showMessage(e.toString(), isError: true);
                    }
                  },
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }

  // ---------------------------------------------------------------------------
  // Tab 3: Notifications & Complaints
  // ---------------------------------------------------------------------------

  Widget _buildInboxTab() {
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Row(
          children: [
            Expanded(
              child: ChoiceChip(
                label: const Center(child: Text('الإشعارات')),
                selected: !_showComplaintsSection,
                onSelected: (_) => setState(() => _showComplaintsSection = false),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: ChoiceChip(
                label: const Center(child: Text('الشكاوى')),
                selected: _showComplaintsSection,
                onSelected: (_) => setState(() => _showComplaintsSection = true),
              ),
            ),
          ],
        ),
        const SizedBox(height: 14),
        if (!_showComplaintsSection) ...[
          if (_notifications.isEmpty)
            const Card(child: Padding(padding: EdgeInsets.all(20), child: Text('لا توجد إشعارات حالياً.', textAlign: TextAlign.center))),
          ..._notifications.map(
            (n) => Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Card(
                child: ListTile(
                  title: Text(n.title, style: const TextStyle(fontWeight: FontWeight.w700)),
                  subtitle: Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: Text(n.body),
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
            const Card(child: Padding(padding: EdgeInsets.all(20), child: Text('لا توجد شكاوى مسجلة.', textAlign: TextAlign.center))),
          ..._complaints.map(
            (c) => Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Card(
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('${c.stationName ?? 'عامة'} · ${_complaintStatusArabic(c.status)}',
                          style: const TextStyle(fontWeight: FontWeight.w700)),
                      const SizedBox(height: 6),
                      Text(c.message),
                      if (c.reply != null && c.reply!.isNotEmpty) ...[
                        const Divider(height: 18),
                        Text('رد الإدارة: ${c.reply}', style: const TextStyle(color: DawrakColors.success, fontWeight: FontWeight.w600)),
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
