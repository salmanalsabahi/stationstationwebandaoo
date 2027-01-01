import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../models/dawrak_models.dart';
import '../services/api_client.dart';
import '../services/fcm_service.dart';
import '../services/local_storage_service.dart';
import '../theme/dawrak_theme.dart';
import '../widgets/server_settings_sheet.dart';

class SettingsScreen extends StatefulWidget {
  final AuthUser? user;
  final LocalStorageService storage;
  final ApiClient api;
  final FcmService? fcmService;
  final bool nightMode;
  final VoidCallback onToggleNightMode;
  final VoidCallback? onLogout;
  final BookingRules? rules;
  final VoidCallback? onOpenComplaint;
  final bool? voiceEnabled;
  final ValueChanged<bool>? onVoiceChanged;
  final bool embedded;

  const SettingsScreen({
    super.key,
    this.user,
    required this.storage,
    required this.api,
    this.fcmService,
    required this.nightMode,
    required this.onToggleNightMode,
    this.onLogout,
    this.rules,
    this.onOpenComplaint,
    this.voiceEnabled,
    this.onVoiceChanged,
    this.embedded = false,
  });

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  late bool _nightMode;
  late bool _voiceEnabled;
  bool _testingServer = false;
  bool _syncingFcm = false;
  String? _healthStatus;
  bool _healthOk = false;

  @override
  void initState() {
    super.initState();
    _nightMode = widget.nightMode;
    _voiceEnabled = widget.voiceEnabled ?? widget.storage.voiceEnabled;
  }

  @override
  void didUpdateWidget(covariant SettingsScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.nightMode != widget.nightMode) {
      _nightMode = widget.nightMode;
    }
    if (oldWidget.voiceEnabled != widget.voiceEnabled && widget.voiceEnabled != null) {
      _voiceEnabled = widget.voiceEnabled!;
    }
  }

  void _toggleNight(bool target) {
    if (target == _nightMode) return;
    HapticFeedback.selectionClick();
    setState(() => _nightMode = target);
    widget.onToggleNightMode();
  }

  Future<void> _toggleVoice(bool next) async {
    HapticFeedback.selectionClick();
    setState(() => _voiceEnabled = next);
    await widget.storage.setVoiceEnabled(next);
    widget.onVoiceChanged?.call(next);
  }

  Future<void> _pingServer() async {
    setState(() {
      _testingServer = true;
      _healthStatus = null;
    });
    final sw = Stopwatch()..start();
    try {
      final res = await widget.api.checkHealth(widget.storage.serverUrl);
      sw.stop();
      final engine = (res['dbEngine'] ?? '').toString();
      if (!mounted) return;
      setState(() {
        _healthOk = true;
        _healthStatus = 'متصل بالسيرفر (${sw.elapsedMilliseconds} ms · ${engine == 'mysql' ? 'MySQL' : engine})';
      });
    } catch (e) {
      sw.stop();
      if (!mounted) return;
      setState(() {
        _healthOk = false;
        _healthStatus = e.toString();
      });
    } finally {
      if (mounted) setState(() => _testingServer = false);
    }
  }

  Future<void> _syncFcmToken() async {
    final fcm = widget.fcmService;
    if (fcm == null) return;
    setState(() => _syncingFcm = true);
    try {
      await fcm.syncToken(widget.api);
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            fcm.isAvailable
                ? 'تمت مزامنة رمز الإشعارات الفورية (FCM) مع الخادم بنجاح.'
                : 'خدمة FCM غير مفعّلة في هذا البناء (أضف google-services.json عند بناء APK).',
          ),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('تعذرت المزامنة: $e'), backgroundColor: DawrakColors.danger),
      );
    } finally {
      if (mounted) setState(() => _syncingFcm = false);
    }
  }

  Future<void> _editServerUrl() async {
    final updated = await showServerSettingsSheet(
      context,
      storage: widget.storage,
      api: widget.api,
    );
    if (updated == true && mounted) {
      setState(() => _healthStatus = null);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('تم حفظ رابط الخادم الجديد.')),
      );
    }
  }

  Future<void> _confirmLogout() async {
    final cb = widget.onLogout;
    if (cb == null) return;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('تأكيد تسجيل الخروج'),
        content: const Text('هل تريد تسجيل الخروج من حسابك على هذا الجهاز؟'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
          ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: DawrakColors.danger,
              foregroundColor: Colors.white,
            ),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('تسجيل الخروج'),
          ),
        ],
      ),
    );
    if (confirmed == true) {
      if (!widget.embedded && mounted) {
        Navigator.of(context).pop();
      }
      cb();
    }
  }

  Widget _buildBody(BuildContext context) {
    final user = widget.user;
    final fcm = widget.fcmService;
    final theme = Theme.of(context);
    final isDark = DawrakColors.isDark(context);
    final accent = DawrakColors.accent(context);
    final border = DawrakColors.border(context);

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        // 1. Account Identity Executive Card
        if (user != null) ...[
          Container(
            padding: const EdgeInsets.all(18),
            decoration: BoxDecoration(
              gradient: const LinearGradient(
                begin: Alignment.topRight,
                end: Alignment.bottomLeft,
                colors: [DawrakColors.primaryTeal, DawrakColors.primaryTealDark],
              ),
              borderRadius: BorderRadius.circular(20),
              border: Border.all(
                color: isDark ? DawrakColors.darkBorder : DawrakColors.primaryTealAccent,
              ),
            ),
            child: Row(
              children: [
                Container(
                  width: 54,
                  height: 54,
                  decoration: BoxDecoration(
                    color: DawrakColors.amberAccent,
                    borderRadius: BorderRadius.circular(16),
                  ),
                  alignment: Alignment.center,
                  child: Text(
                    user.name.trim().isNotEmpty ? user.name.trim()[0] : 'د',
                    style: DawrakTheme.displayTitle(
                      fontSize: 24,
                      color: DawrakColors.primaryTealDark,
                    ),
                  ),
                ),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Flexible(
                            child: Text(
                              user.name,
                              style: DawrakTheme.displayTitle(fontSize: 18, color: Colors.white),
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                          const SizedBox(width: 8),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                            decoration: BoxDecoration(
                              color: DawrakColors.amberAccent.withValues(alpha: 0.2),
                              borderRadius: BorderRadius.circular(8),
                              border: Border.all(color: DawrakColors.amberAccent.withValues(alpha: 0.6)),
                            ),
                            child: Text(
                              user.roleLabel,
                              style: const TextStyle(
                                color: DawrakColors.amberAccent,
                                fontSize: 11,
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 4),
                      Directionality(
                        textDirection: TextDirection.ltr,
                        child: Text(
                          user.phone,
                          style: DawrakTheme.monoTabular(
                            fontSize: 13,
                            fontWeight: FontWeight.w500,
                            color: Colors.white.withValues(alpha: 0.85),
                          ),
                        ),
                      ),
                      if (user.stationName != null && user.stationName!.isNotEmpty) ...[
                        const SizedBox(height: 4),
                        Row(
                          children: [
                            const Icon(Icons.local_gas_station, size: 14, color: DawrakColors.amberAccent),
                            const SizedBox(width: 5),
                            Flexible(
                              child: Text(
                                user.stationName!,
                                style: TextStyle(
                                  color: Colors.white.withValues(alpha: 0.9),
                                  fontSize: 12.5,
                                  fontWeight: FontWeight.w600,
                                ),
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                          ],
                        ),
                      ],
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 18),
        ],

        // 2. Appearance & Night Mode Section
        _SectionHeader(title: 'المظهر والعرض', icon: Icons.palette_outlined),
        const SizedBox(height: 8),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  secondary: CircleAvatar(
                    backgroundColor: accent.withValues(alpha: 0.14),
                    child: Icon(
                      _nightMode ? Icons.dark_mode_rounded : Icons.wb_sunny_rounded,
                      color: accent,
                    ),
                  ),
                  title: const Text('الوضع الليلي (Night Mode)', style: TextStyle(fontWeight: FontWeight.w700)),
                  subtitle: Text(
                    _nightMode
                        ? 'مفعّل — ألوان داكنة مريحة للعين في الإضاءة المنخفضة'
                        : 'وضع النهار الساطع — وضوح عالٍ تحت أشعة الشمس',
                    style: theme.textTheme.bodyMedium?.copyWith(fontSize: 12.5),
                  ),
                  value: _nightMode,
                  onChanged: _toggleNight,
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: _ThemePresetCard(
                        title: 'الوضع النهاري',
                        subtitle: 'ساطع للشمس',
                        icon: Icons.wb_sunny_outlined,
                        selected: !_nightMode,
                        previewBg: DawrakColors.lightCanvas,
                        previewCard: DawrakColors.lightSurface,
                        previewAccent: DawrakColors.primaryTeal,
                        onTap: () => _toggleNight(false),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: _ThemePresetCard(
                        title: 'الوضع الليلي',
                        subtitle: 'داكن وأنيق',
                        icon: Icons.nightlight_round,
                        selected: _nightMode,
                        previewBg: DawrakColors.darkCanvas,
                        previewCard: DawrakColors.darkSurface,
                        previewAccent: DawrakColors.amberAccent,
                        onTap: () => _toggleNight(true),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 18),

        // 3. Notifications & Operations Section
        if (user != null) ...[
          _SectionHeader(title: 'التنبيهات والتشغيل', icon: Icons.notifications_active_outlined),
          const SizedBox(height: 8),
          Card(
            child: Column(
              children: [
                if (fcm != null)
                  ListTile(
                    leading: CircleAvatar(
                      backgroundColor: fcm.isAvailable
                          ? DawrakColors.softSuccessBg(context)
                          : DawrakColors.softWarningBg(context),
                      child: Icon(
                        fcm.isAvailable ? Icons.notifications_active : Icons.notifications_paused_outlined,
                        color: fcm.isAvailable
                            ? DawrakColors.softSuccessFg(context)
                            : DawrakColors.softWarningFg(context),
                        size: 20,
                      ),
                    ),
                    title: const Text('إشعارات الطوارئ والدور (FCM)', style: TextStyle(fontWeight: FontWeight.w700)),
                    subtitle: Text(
                      fcm.isAvailable
                          ? 'الخدمة مفعّلة على الجهاز وجاهزة لتنبيهات «تحرك الآن».'
                          : 'بانتظار ملف google-services.json عند بناء التطبيق.',
                      style: theme.textTheme.bodyMedium?.copyWith(fontSize: 12.5),
                    ),
                    trailing: TextButton(
                      onPressed: _syncingFcm ? null : _syncFcmToken,
                      child: _syncingFcm
                          ? const SizedBox(
                              width: 16,
                              height: 16,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : const Text('مزامنة'),
                    ),
                  ),
                if (fcm != null && user.isStationOps) const Divider(height: 1),
                if (user.isStationOps)
                  SwitchListTile(
                    secondary: CircleAvatar(
                      backgroundColor: accent.withValues(alpha: 0.14),
                      child: Icon(Icons.record_voice_over_outlined, color: accent, size: 20),
                    ),
                    title: const Text('النطق الصوتي لرقم اللوحة', style: TextStyle(fontWeight: FontWeight.w700)),
                    subtitle: Text(
                      'قراءة رقم اللوحة بالعربية تلقائياً عند مسح QR.',
                      style: theme.textTheme.bodyMedium?.copyWith(fontSize: 12.5),
                    ),
                    value: _voiceEnabled,
                    onChanged: _toggleVoice,
                  ),
              ],
            ),
          ),
          const SizedBox(height: 18),
        ],

        // 4. Server & Hostinger Connection
        _SectionHeader(title: 'الخادم والمزامنة', icon: Icons.dns_outlined),
        const SizedBox(height: 8),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text('رابط سيرفر Hostinger الحالي', style: theme.textTheme.bodyMedium?.copyWith(fontSize: 12.5)),
                const SizedBox(height: 6),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                  decoration: BoxDecoration(
                    color: DawrakColors.softSurface(context),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: border),
                  ),
                  child: Row(
                    children: [
                      Icon(Icons.link, size: 17, color: accent),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Directionality(
                          textDirection: TextDirection.ltr,
                          child: Text(
                            widget.storage.serverUrl,
                            style: DawrakTheme.monoTabular(fontSize: 12.5, fontWeight: FontWeight.w600),
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                if (_healthStatus != null) ...[
                  const SizedBox(height: 10),
                  Container(
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: _healthOk ? DawrakColors.softSuccessBg(context) : DawrakColors.softDangerBg(context),
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(
                        color: _healthOk ? DawrakColors.softSuccessFg(context) : DawrakColors.softDangerFg(context),
                      ),
                    ),
                    child: Row(
                      children: [
                        Icon(
                          _healthOk ? Icons.check_circle_outline : Icons.error_outline,
                          size: 18,
                          color: _healthOk ? DawrakColors.softSuccessFg(context) : DawrakColors.softDangerFg(context),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            _healthStatus!,
                            style: TextStyle(
                              fontSize: 12.5,
                              fontWeight: FontWeight.w600,
                              color: _healthOk ? DawrakColors.softSuccessFg(context) : DawrakColors.softDangerFg(context),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: _testingServer ? null : _pingServer,
                        icon: _testingServer
                            ? const SizedBox(
                                width: 15,
                                height: 15,
                                child: CircularProgressIndicator(strokeWidth: 2),
                              )
                            : const Icon(Icons.wifi_tethering, size: 18),
                        label: const Text('اختبار الاتصال'),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: ElevatedButton.icon(
                        onPressed: _editServerUrl,
                        icon: const Icon(Icons.edit_outlined, size: 18),
                        label: const Text('تعديل الرابط'),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),

        // 5. Rules & Driver Support
        if (widget.rules != null || widget.onOpenComplaint != null) ...[
          const SizedBox(height: 18),
          _SectionHeader(title: 'العدالة والدعم', icon: Icons.verified_user_outlined),
          const SizedBox(height: 8),
          Card(
            child: Column(
              children: [
                if (widget.rules != null)
                  ListTile(
                    leading: CircleAvatar(
                      backgroundColor: accent.withValues(alpha: 0.14),
                      child: Icon(Icons.balance_outlined, color: accent, size: 20),
                    ),
                    title: const Text('قواعد الدور المعلنة', style: TextStyle(fontWeight: FontWeight.w700)),
                    subtitle: Text(
                      'سقف السيارة ${widget.rules!.maxLitersCar} لتر · الدراجة ${widget.rules!.maxLitersMotorcycle} لتر · مهلة الوصول ${widget.rules!.gracePeriodMinutes} دقيقة · المنع ${widget.rules!.cooldownHours} ساعة',
                      style: theme.textTheme.bodyMedium?.copyWith(fontSize: 12.5),
                    ),
                  ),
                if (widget.rules != null && widget.onOpenComplaint != null) const Divider(height: 1),
                if (widget.onOpenComplaint != null)
                  ListTile(
                    leading: CircleAvatar(
                      backgroundColor: DawrakColors.softWarningBg(context),
                      child: Icon(
                        Icons.report_problem_outlined,
                        color: DawrakColors.softWarningFg(context),
                        size: 20,
                      ),
                    ),
                    title: const Text('تقديم شكوى أو بلاغ مخالفة', style: TextStyle(fontWeight: FontWeight.w700)),
                    subtitle: const Text('يصل البلاغ مباشرة إلى إدارة شركة النفط للمراجعة'),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: widget.onOpenComplaint,
                  ),
              ],
            ),
          ),
        ],

        // 6. Logout & Footer
        if (widget.onLogout != null) ...[
          const SizedBox(height: 20),
          OutlinedButton.icon(
            style: OutlinedButton.styleFrom(
              foregroundColor: DawrakColors.softDangerFg(context),
              side: BorderSide(color: DawrakColors.softDangerFg(context)),
              minimumSize: const Size(double.infinity, 50),
            ),
            onPressed: _confirmLogout,
            icon: const Icon(Icons.logout_rounded),
            label: const Text('تسجيل الخروج من الحساب'),
          ),
        ],

        const SizedBox(height: 20),
        Center(
          child: Text(
            'نظام دورك لتنظيم طوابير الوقود · إصدار التشغيل الميداني',
            style: theme.textTheme.bodyMedium?.copyWith(fontSize: 12),
            textAlign: TextAlign.center,
          ),
        ),
        const SizedBox(height: 12),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    if (widget.embedded) {
      return _buildBody(context);
    }
    return Scaffold(
      appBar: AppBar(
        title: const Text('الإعدادات والتفضيلات'),
      ),
      body: SafeArea(
        child: _buildBody(context),
      ),
    );
  }
}

class _SectionHeader extends StatelessWidget {
  final String title;
  final IconData icon;

  const _SectionHeader({required this.title, required this.icon});

  @override
  Widget build(BuildContext context) {
    final accent = DawrakColors.accent(context);
    return Row(
      children: [
        Icon(icon, size: 17, color: accent),
        const SizedBox(width: 6),
        Text(
          title,
          style: Theme.of(context).textTheme.titleMedium?.copyWith(fontSize: 14.5),
        ),
      ],
    );
  }
}

class _ThemePresetCard extends StatelessWidget {
  final String title;
  final String subtitle;
  final IconData icon;
  final bool selected;
  final Color previewBg;
  final Color previewCard;
  final Color previewAccent;
  final VoidCallback onTap;

  const _ThemePresetCard({
    required this.title,
    required this.subtitle,
    required this.icon,
    required this.selected,
    required this.previewBg,
    required this.previewCard,
    required this.previewAccent,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final accent = DawrakColors.accent(context);
    final border = selected ? accent : DawrakColors.border(context);

    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(14),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 180),
        padding: const EdgeInsets.all(10),
        decoration: BoxDecoration(
          color: selected ? accent.withValues(alpha: 0.08) : DawrakColors.softSurface(context),
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: border, width: selected ? 1.8 : 1),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Container(
              height: 36,
              padding: const EdgeInsets.all(6),
              decoration: BoxDecoration(
                color: previewBg,
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: border.withValues(alpha: 0.4)),
              ),
              child: Row(
                children: [
                  Container(
                    width: 24,
                    height: 22,
                    decoration: BoxDecoration(
                      color: previewAccent,
                      borderRadius: BorderRadius.circular(5),
                    ),
                  ),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Container(
                      height: 22,
                      decoration: BoxDecoration(
                        color: previewCard,
                        borderRadius: BorderRadius.circular(5),
                      ),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 8),
            Row(
              children: [
                Icon(icon, size: 15, color: selected ? accent : DawrakColors.textSecondary(context)),
                const SizedBox(width: 5),
                Expanded(
                  child: Text(
                    title,
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w700,
                      color: DawrakColors.textPrimary(context),
                    ),
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
              ],
            ),
            Text(
              subtitle,
              style: TextStyle(fontSize: 11, color: DawrakColors.textSecondary(context)),
            ),
          ],
        ),
      ),
    );
  }
}
