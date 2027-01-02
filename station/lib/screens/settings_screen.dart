import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../models/dawrak_models.dart';
import '../services/api_client.dart';
import '../services/fcm_service.dart';
import '../services/local_storage_service.dart';
import '../theme/dawrak_theme.dart';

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
  static const MethodChannel _platformChannel = MethodChannel('com.example.station/notifications');
  static const String _fallbackShareUrl = 'https://station.ishaqai.io/download';

  late bool _nightMode;
  late bool _voiceEnabled;
  MobileAppConfig? _appConfig;
  bool _loadingAppConfig = false;

  @override
  void initState() {
    super.initState();
    _nightMode = widget.nightMode;
    _voiceEnabled = widget.voiceEnabled ?? widget.storage.voiceEnabled;
    _loadAppConfig();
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

  Future<MobileAppConfig?> _loadAppConfig({bool force = false}) async {
    if (_appConfig != null && !force) return _appConfig;
    if (_loadingAppConfig) return _appConfig;
    _loadingAppConfig = true;
    try {
      final cfg = await widget.api.fetchAppConfig();
      if (mounted) {
        setState(() => _appConfig = cfg);
      } else {
        _appConfig = cfg;
      }
      return cfg;
    } catch (_) {
      return _appConfig;
    } finally {
      _loadingAppConfig = false;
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

  String _resolvedShareUrl(MobileAppConfig? cfg) {
    final effective = cfg ?? _appConfig;
    if (effective == null) return _fallbackShareUrl;
    return effective.shareUrl;
  }

  Future<void> _copyText(String value, String label) async {
    await Clipboard.setData(ClipboardData(text: value));
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text('تم نسخ $label إلى الحافظة')),
    );
  }

  Future<void> _openExternalUrl(String url) async {
    try {
      final launched = await _platformChannel.invokeMethod<bool>('openUrl', {'url': url});
      if (launched == true) return;
    } catch (_) {
      // Fallback to clipboard below
    }
    await _copyText(url, 'الرابط');
  }

  Future<void> _shareApp() async {
    HapticFeedback.selectionClick();
    final cfg = await _loadAppConfig();
    final shareUrl = _resolvedShareUrl(cfg);
    final shareText = 'حمّل تطبيق شركة النفط اليمنية لتنظيم طوابير الوقود بكل سهولة:\n$shareUrl';

    try {
      final shared = await _platformChannel.invokeMethod<bool>('share', {
        'text': shareText,
        'subject': 'تطبيق شركة النفط اليمنية لتنظيم طوابير الوقود',
        'chooserTitle': 'مشاركة رابط تطبيق شركة النفط اليمنية',
      });
      if (shared == true) return;
    } catch (_) {
      // Fallback to clipboard
    }
    await _copyText(shareUrl, 'رابط التطبيق');
  }

  Future<void> _openPolicySheet() async {
    HapticFeedback.selectionClick();
    final cfg = await _loadAppConfig(force: true);
    if (!mounted) return;
    final customPolicy = (cfg?.policyTerms ?? '').trim();
    const defaultPolicy =
        '1. يُسمح لكل سائق بحجز نشط واحد فقط لضمان عدالة التوزيع بين جميع المستفيدين.\n\n'
        '2. يجب الالتزام بالوصول إلى المحطة خلال مهلة الوصول المعلنة فور وصول إشعار «تحرك الآن»، ويُسجّل عدم الحضور غياباً تلقائياً.\n\n'
        '3. تُطبق فترة انتظار إلزامية (Cooldown) بعد إتمام التعبئة وفق ضوابط شركة النفط قبل التمكن من الحجز مجدداً لنفس المركبة.\n\n'
        '4. تُخصّص نسبة الطوارئ المعتمدة لمركبات الإسعاف والطوارئ والجهات المصرح لها فقط.\n\n'
        '5. رقم الهاتف وبيانات المركبة تُستخدم حصراً لتوثيق الدور ومنع التكرار وحماية حقوق السائقين.';

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) {
        final theme = Theme.of(ctx);
        final accent = DawrakColors.accent(ctx);
        return DraggableScrollableSheet(
          expand: false,
          initialChildSize: 0.72,
          minChildSize: 0.45,
          maxChildSize: 0.92,
          builder: (ctx, scrollCtrl) => Column(
            children: [
              const SizedBox(height: 10),
              Container(
                width: 42,
                height: 4,
                decoration: BoxDecoration(
                  color: DawrakColors.border(ctx),
                  borderRadius: BorderRadius.circular(4),
                ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 14, 20, 10),
                child: Row(
                  children: [
                    CircleAvatar(
                      backgroundColor: accent.withValues(alpha: 0.14),
                      child: Icon(Icons.policy_outlined, color: accent),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('السياسة والشروط العامة', style: theme.textTheme.titleLarge),
                          Text(
                            customPolicy.isNotEmpty
                                ? 'معتمدة ومحدّثة من إدارة النظام'
                                : 'الضوابط العامة لاستخدام نظام شركة النفط اليمنية',
                            style: theme.textTheme.bodyMedium?.copyWith(fontSize: 12.5),
                          ),
                        ],
                      ),
                    ),
                    IconButton(
                      onPressed: () => Navigator.pop(ctx),
                      icon: const Icon(Icons.close),
                    ),
                  ],
                ),
              ),
              const Divider(height: 1),
              Expanded(
                child: SingleChildScrollView(
                  controller: scrollCtrl,
                  padding: const EdgeInsets.all(20),
                  child: Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(16),
                    decoration: BoxDecoration(
                      color: DawrakColors.softSurface(ctx),
                      borderRadius: BorderRadius.circular(16),
                      border: Border.all(color: DawrakColors.border(ctx)),
                    ),
                    child: SelectableText(
                      customPolicy.isNotEmpty ? customPolicy : defaultPolicy,
                      style: theme.textTheme.bodyLarge?.copyWith(height: 1.75),
                    ),
                  ),
                ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 8, 20, 20),
                child: SizedBox(
                  width: double.infinity,
                  child: ElevatedButton(
                    onPressed: () => Navigator.pop(ctx),
                    child: const Text('فهمت وموافق'),
                  ),
                ),
              ),
            ],
          ),
        );
      },
    );
  }

  Future<void> _openAboutDeveloperSheet() async {
    HapticFeedback.selectionClick();
    var showDeveloper = true;
    const phone = '774974712';
    const email = 'salmanalsabahi775@gmail.com';
    const specialties = [
      'Full-Stack Development',
      'Flutter Apps',
      'تصميم المواقع والأنظمة',
      'الذكاء الاصطناعي',
      'الأتمتة والحلول الرقمية',
    ];

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) {
          final theme = Theme.of(ctx);
          final isDark = DawrakColors.isDark(ctx);
          final accent = DawrakColors.accent(ctx);
          final border = DawrakColors.border(ctx);

          return DraggableScrollableSheet(
            expand: false,
            initialChildSize: 0.88,
            minChildSize: 0.55,
            maxChildSize: 0.95,
            builder: (ctx, scrollCtrl) => Column(
              children: [
                const SizedBox(height: 10),
                Container(
                  width: 42,
                  height: 4,
                  decoration: BoxDecoration(
                    color: border,
                    borderRadius: BorderRadius.circular(4),
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 10),
                  child: Container(
                    padding: const EdgeInsets.all(5),
                    decoration: BoxDecoration(
                      color: DawrakColors.softSurface(ctx),
                      borderRadius: BorderRadius.circular(16),
                      border: Border.all(color: border),
                    ),
                    child: Row(
                      children: [
                        Expanded(
                          child: InkWell(
                            borderRadius: BorderRadius.circular(12),
                            onTap: () => setModalState(() => showDeveloper = true),
                            child: AnimatedContainer(
                              duration: const Duration(milliseconds: 180),
                              padding: const EdgeInsets.symmetric(vertical: 11),
                              decoration: BoxDecoration(
                                color: showDeveloper ? accent : Colors.transparent,
                                borderRadius: BorderRadius.circular(12),
                              ),
                              child: Row(
                                mainAxisAlignment: MainAxisAlignment.center,
                                children: [
                                  Icon(
                                    Icons.code_rounded,
                                    size: 18,
                                    color: showDeveloper
                                        ? (isDark ? DawrakColors.primaryTealDark : Colors.white)
                                        : DawrakColors.textSecondary(ctx),
                                  ),
                                  const SizedBox(width: 6),
                                  Text(
                                    'عن المطور',
                                    style: TextStyle(
                                      fontWeight: FontWeight.w700,
                                      fontSize: 13.5,
                                      color: showDeveloper
                                          ? (isDark ? DawrakColors.primaryTealDark : Colors.white)
                                          : DawrakColors.textPrimary(ctx),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ),
                        Expanded(
                          child: InkWell(
                            borderRadius: BorderRadius.circular(12),
                            onTap: () => setModalState(() => showDeveloper = false),
                            child: AnimatedContainer(
                              duration: const Duration(milliseconds: 180),
                              padding: const EdgeInsets.symmetric(vertical: 11),
                              decoration: BoxDecoration(
                                color: !showDeveloper ? accent : Colors.transparent,
                                borderRadius: BorderRadius.circular(12),
                              ),
                              child: Row(
                                mainAxisAlignment: MainAxisAlignment.center,
                                children: [
                                  Icon(
                                    Icons.smartphone_rounded,
                                    size: 18,
                                    color: !showDeveloper
                                        ? (isDark ? DawrakColors.primaryTealDark : Colors.white)
                                        : DawrakColors.textSecondary(ctx),
                                  ),
                                  const SizedBox(width: 6),
                                  Text(
                                    'لمحة عن التطبيق',
                                    style: TextStyle(
                                      fontWeight: FontWeight.w700,
                                      fontSize: 13.5,
                                      color: !showDeveloper
                                          ? (isDark ? DawrakColors.primaryTealDark : Colors.white)
                                          : DawrakColors.textPrimary(ctx),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                Expanded(
                  child: SingleChildScrollView(
                    controller: scrollCtrl,
                    padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
                    child: showDeveloper
                        ? Container(
                            padding: const EdgeInsets.all(16),
                            decoration: BoxDecoration(
                              color: DawrakColors.surface(ctx),
                              borderRadius: BorderRadius.circular(20),
                              border: Border.all(color: border),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                Row(
                                  children: [
                                    Container(
                                      width: 62,
                                      height: 62,
                                      decoration: BoxDecoration(
                                        gradient: const LinearGradient(
                                          begin: Alignment.topRight,
                                          end: Alignment.bottomLeft,
                                          colors: [DawrakColors.primaryTeal, DawrakColors.primaryTealDark],
                                        ),
                                        borderRadius: BorderRadius.circular(18),
                                      ),
                                      alignment: Alignment.center,
                                      child: const Icon(
                                        Icons.code_rounded,
                                        color: DawrakColors.amberAccent,
                                        size: 30,
                                      ),
                                    ),
                                    const SizedBox(width: 14),
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          Container(
                                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
                                            decoration: BoxDecoration(
                                              color: accent.withValues(alpha: 0.12),
                                              borderRadius: BorderRadius.circular(8),
                                            ),
                                            child: Text(
                                              'مطور التطبيق والنظام',
                                              style: TextStyle(
                                                color: accent,
                                                fontSize: 11.5,
                                                fontWeight: FontWeight.w700,
                                              ),
                                            ),
                                          ),
                                          const SizedBox(height: 6),
                                          Text(
                                            'سلمان الصباحي',
                                            style: DawrakTheme.displayTitle(
                                              fontSize: 20,
                                              color: DawrakColors.textPrimary(ctx),
                                            ),
                                          ),
                                          Text(
                                            'Full-Stack & Flutter Developer',
                                            style: theme.textTheme.bodyMedium?.copyWith(
                                              fontSize: 12.5,
                                              fontWeight: FontWeight.w600,
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 14),
                                Container(
                                  padding: const EdgeInsets.all(14),
                                  decoration: BoxDecoration(
                                    color: DawrakColors.softSurface(ctx),
                                    borderRadius: BorderRadius.circular(14),
                                    border: Border.all(color: border),
                                  ),
                                  child: Text(
                                    'مطور برمجيات متكامل (Full-Stack Developer) ومطور تطبيقات Flutter، متخصص في تصميم وتطوير المواقع والأنظمة الإلكترونية وحلول الذكاء الاصطناعي والأتمتة، وتحويل الأفكار إلى منتجات رقمية مبتكرة تجمع بين الكفاءة وسهولة الاستخدام.',
                                    style: theme.textTheme.bodyLarge?.copyWith(
                                      fontSize: 13.8,
                                      height: 1.75,
                                    ),
                                  ),
                                ),
                                const SizedBox(height: 16),
                                Text(
                                  'مجالات التخصص والخبرة',
                                  style: theme.textTheme.titleMedium?.copyWith(fontSize: 14),
                                ),
                                const SizedBox(height: 10),
                                Wrap(
                                  spacing: 8,
                                  runSpacing: 8,
                                  children: specialties
                                      .map(
                                        (skill) => Container(
                                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                                          decoration: BoxDecoration(
                                            color: DawrakColors.softSurface(ctx),
                                            borderRadius: BorderRadius.circular(10),
                                            border: Border.all(color: border),
                                          ),
                                          child: Text(
                                            skill,
                                            style: TextStyle(
                                              fontSize: 12.5,
                                              fontWeight: FontWeight.w600,
                                              color: DawrakColors.textPrimary(ctx),
                                            ),
                                          ),
                                        ),
                                      )
                                      .toList(),
                                ),
                                const SizedBox(height: 18),
                                Text(
                                  'بيانات التواصل المباشر مع المطور',
                                  style: theme.textTheme.titleMedium?.copyWith(fontSize: 14),
                                ),
                                const SizedBox(height: 10),
                                _DeveloperContactRow(
                                  icon: Icons.phone_android_rounded,
                                  label: 'رقم التواصل والواتساب',
                                  value: phone,
                                  onCopy: () => _copyText(phone, 'رقم التواصل'),
                                ),
                                const SizedBox(height: 8),
                                _DeveloperContactRow(
                                  icon: Icons.email_outlined,
                                  label: 'البريد الإلكتروني',
                                  value: email,
                                  onCopy: () => _copyText(email, 'البريد الإلكتروني'),
                                ),
                                const SizedBox(height: 14),
                                Row(
                                  children: [
                                    Expanded(
                                      child: ElevatedButton.icon(
                                        style: ElevatedButton.styleFrom(
                                          backgroundColor: DawrakColors.success,
                                          foregroundColor: Colors.white,
                                          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 12),
                                        ),
                                        onPressed: () => _openExternalUrl('https://wa.me/967$phone'),
                                        icon: const Icon(Icons.chat_bubble_outline_rounded, size: 18),
                                        label: const Text('واتساب'),
                                      ),
                                    ),
                                    const SizedBox(width: 8),
                                    Expanded(
                                      child: OutlinedButton.icon(
                                        style: OutlinedButton.styleFrom(
                                          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 12),
                                        ),
                                        onPressed: () => _openExternalUrl('tel:$phone'),
                                        icon: const Icon(Icons.call_outlined, size: 18),
                                        label: const Text('اتصال'),
                                      ),
                                    ),
                                    const SizedBox(width: 8),
                                    Expanded(
                                      child: OutlinedButton.icon(
                                        style: OutlinedButton.styleFrom(
                                          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 12),
                                        ),
                                        onPressed: () => _openExternalUrl('mailto:$email'),
                                        icon: const Icon(Icons.mail_outline_rounded, size: 18),
                                        label: const Text('إيميل'),
                                      ),
                                    ),
                                  ],
                                ),
                              ],
                            ),
                          )
                        : Container(
                            padding: const EdgeInsets.all(18),
                            decoration: BoxDecoration(
                              color: DawrakColors.surface(ctx),
                              borderRadius: BorderRadius.circular(20),
                              border: Border.all(color: border),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                Row(
                                  children: [
                                    Container(
                                      width: 54,
                                      height: 54,
                                      padding: const EdgeInsets.all(4),
                                      decoration: BoxDecoration(
                                        color: Colors.white,
                                        borderRadius: BorderRadius.circular(16),
                                        border: Border.all(color: border),
                                      ),
                                      child: ClipRRect(
                                        borderRadius: BorderRadius.circular(12),
                                        child: Image.asset('assets/ypc_logo.png', fit: BoxFit.contain),
                                      ),
                                    ),
                                    const SizedBox(width: 12),
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          Text(
                                            'نظام شركة النفط اليمنية',
                                            style: DawrakTheme.displayTitle(
                                              fontSize: 18,
                                              color: DawrakColors.textPrimary(ctx),
                                            ),
                                          ),
                                          Text(
                                            'الإصدار ${_appConfig?.latestVersion ?? '1.0.0'} · منصة حجز وتنظيم الطوابير',
                                            style: theme.textTheme.bodyMedium?.copyWith(fontSize: 12.5),
                                          ),
                                        ],
                                      ),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 14),
                                Text(
                                  'تطبيق ذكي يربط السائقين بمحطات الوقود وإدارة التوزيع لتنظيم الحصص اليومية وتقليل الازدحام عبر دفعات مجدولة وتذاكر QR مشفرة تعمل حتى عند انقطاع الشبكة.',
                                  style: theme.textTheme.bodyLarge?.copyWith(fontSize: 14, height: 1.7),
                                ),
                                const SizedBox(height: 14),
                                _AppFeatureBullet(
                                  icon: Icons.qr_code_2_rounded,
                                  text: 'تذكرة مرور إلكترونية برمز QR ورمز يدوي مشفر',
                                ),
                                const SizedBox(height: 8),
                                _AppFeatureBullet(
                                  icon: Icons.notifications_active_outlined,
                                  text: 'تنبيهات نداء الدفعات ومهلة الوصول التنازلية',
                                ),
                                const SizedBox(height: 8),
                                _AppFeatureBullet(
                                  icon: Icons.offline_bolt_outlined,
                                  text: 'جاهز للعمل الميداني مع حفظ التذكرة والعمليات محلياً',
                                ),
                                const SizedBox(height: 18),
                                ElevatedButton.icon(
                                  onPressed: () {
                                    Navigator.pop(ctx);
                                    _shareApp();
                                  },
                                  icon: const Icon(Icons.share_outlined),
                                  label: const Text('مشاركة رابط تحميل التطبيق'),
                                ),
                              ],
                            ),
                          ),
                  ),
                ),
              ],
            ),
          );
        },
      ),
    );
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
    final theme = Theme.of(context);
    final isDark = DawrakColors.isDark(context);
    final accent = DawrakColors.accent(context);
    final shareUrl = _resolvedShareUrl(_appConfig);

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        // 1. Account Identity Card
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

        // 2. Appearance Switch Only (Night Mode)
        const _SectionHeader(title: 'المظهر والعرض', icon: Icons.palette_outlined),
        const SizedBox(height: 8),
        Card(
          child: SwitchListTile(
            secondary: CircleAvatar(
              backgroundColor: accent.withValues(alpha: 0.14),
              child: Icon(
                _nightMode ? Icons.dark_mode_rounded : Icons.wb_sunny_rounded,
                color: accent,
              ),
            ),
            title: const Text('الوضع الليلي', style: TextStyle(fontWeight: FontWeight.w700)),
            subtitle: Text(
              _nightMode ? 'مفعّل — مريح للعين في الإضاءة المنخفضة' : 'غير مفعّل — وضع النهار الساطع',
              style: theme.textTheme.bodyMedium?.copyWith(fontSize: 12.5),
            ),
            value: _nightMode,
            onChanged: _toggleNight,
          ),
        ),
        const SizedBox(height: 18),

        // 3. Field Ops Voice Only for Station Staff/Manager
        if (user != null && user.isStationOps) ...[
          const _SectionHeader(title: 'التشغيل الميداني', icon: Icons.record_voice_over_outlined),
          const SizedBox(height: 8),
          Card(
            child: SwitchListTile(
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
          ),
          const SizedBox(height: 18),
        ],

        // 4. Rules & Support
        if (widget.rules != null || widget.onOpenComplaint != null) ...[
          const _SectionHeader(title: 'العدالة والدعم', icon: Icons.verified_user_outlined),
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
          const SizedBox(height: 18),
        ],

        // 5. Policy, Share App & Developer Info
        const _SectionHeader(title: 'التطبيق والمعلومات', icon: Icons.info_outline_rounded),
        const SizedBox(height: 8),
        Card(
          child: Column(
            children: [
              ListTile(
                leading: CircleAvatar(
                  backgroundColor: accent.withValues(alpha: 0.14),
                  child: Icon(Icons.policy_outlined, color: accent, size: 20),
                ),
                title: const Text('السياسة والشروط', style: TextStyle(fontWeight: FontWeight.w700)),
                subtitle: Text(
                  (_appConfig?.policyTerms.isNotEmpty ?? false)
                      ? 'سياسة الاستخدام المعتمدة من الإدارة'
                      : 'ضوابط الحجز والاستخدام وحماية البيانات',
                  style: theme.textTheme.bodyMedium?.copyWith(fontSize: 12.5),
                ),
                trailing: const Icon(Icons.chevron_right),
                onTap: _openPolicySheet,
              ),
              const Divider(height: 1),
              ListTile(
                leading: CircleAvatar(
                  backgroundColor: DawrakColors.softSuccessBg(context),
                  child: Icon(Icons.share_outlined, color: DawrakColors.softSuccessFg(context), size: 20),
                ),
                title: const Text('مشاركة التطبيق', style: TextStyle(fontWeight: FontWeight.w700)),
                subtitle: Directionality(
                  textDirection: TextDirection.ltr,
                  child: Text(
                    shareUrl,
                    style: theme.textTheme.bodyMedium?.copyWith(fontSize: 11.5),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                trailing: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    IconButton(
                      tooltip: 'نسخ الرابط',
                      onPressed: () => _copyText(shareUrl, 'رابط التطبيق'),
                      icon: const Icon(Icons.copy_rounded, size: 19),
                    ),
                    const Icon(Icons.chevron_right),
                  ],
                ),
                onTap: _shareApp,
              ),
              const Divider(height: 1),
              ListTile(
                leading: CircleAvatar(
                  backgroundColor: accent.withValues(alpha: 0.14),
                  child: Icon(Icons.code_rounded, color: accent, size: 20),
                ),
                title: const Text('نبذة عن المطور والتطبيق', style: TextStyle(fontWeight: FontWeight.w700)),
                subtitle: Text(
                  'سلمان الصباحي · Full-Stack & Flutter Developer',
                  style: theme.textTheme.bodyMedium?.copyWith(fontSize: 12.5),
                ),
                trailing: const Icon(Icons.chevron_right),
                onTap: _openAboutDeveloperSheet,
              ),
            ],
          ),
        ),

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
            'نظام شركة النفط اليمنية لتنظيم طوابير الوقود · إصدار ${_appConfig?.latestVersion ?? '1.0.0'}',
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

class _DeveloperContactRow extends StatelessWidget {
  final IconData icon;
  final String label;
  final String value;
  final VoidCallback onCopy;

  const _DeveloperContactRow({
    required this.icon,
    required this.label,
    required this.value,
    required this.onCopy,
  });

  @override
  Widget build(BuildContext context) {
    final accent = DawrakColors.accent(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: DawrakColors.softSurface(context),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: DawrakColors.border(context)),
      ),
      child: Row(
        children: [
          Container(
            width: 36,
            height: 36,
            decoration: BoxDecoration(
              color: accent.withValues(alpha: 0.12),
              borderRadius: BorderRadius.circular(10),
            ),
            child: Icon(icon, size: 19, color: accent),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  label,
                  style: TextStyle(fontSize: 11.5, color: DawrakColors.textSecondary(context)),
                ),
                Directionality(
                  textDirection: TextDirection.ltr,
                  child: Text(
                    value,
                    style: DawrakTheme.monoTabular(
                      fontSize: 13.5,
                      color: DawrakColors.textPrimary(context),
                    ),
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
              ],
            ),
          ),
          IconButton(
            tooltip: 'نسخ',
            onPressed: onCopy,
            icon: Icon(Icons.copy_rounded, size: 19, color: DawrakColors.textSecondary(context)),
          ),
        ],
      ),
    );
  }
}

class _AppFeatureBullet extends StatelessWidget {
  final IconData icon;
  final String text;

  const _AppFeatureBullet({required this.icon, required this.text});

  @override
  Widget build(BuildContext context) {
    final accent = DawrakColors.accent(context);
    return Row(
      children: [
        Icon(icon, size: 18, color: accent),
        const SizedBox(width: 8),
        Expanded(
          child: Text(
            text,
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                  color: DawrakColors.textPrimary(context),
                  fontSize: 13,
                ),
          ),
        ),
      ],
    );
  }
}
