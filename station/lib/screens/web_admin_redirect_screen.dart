import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../models/dawrak_models.dart';
import '../theme/dawrak_theme.dart';

class WebAdminRedirectScreen extends StatelessWidget {
  final AuthUser user;
  final String serverUrl;
  final bool nightMode;
  final VoidCallback onToggleNightMode;
  final VoidCallback onLogout;

  const WebAdminRedirectScreen({
    super.key,
    required this.user,
    required this.serverUrl,
    required this.nightMode,
    required this.onToggleNightMode,
    required this.onLogout,
  });

  Future<void> _confirmLogout(BuildContext context) async {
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
      onLogout();
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final accent = DawrakColors.accent(context);
    final border = DawrakColors.border(context);

    return Scaffold(
      appBar: AppBar(
        title: const Text('لوحة شركة النفط'),
        actions: [
          IconButton(
            tooltip: nightMode ? 'الوضع النهاري' : 'الوضع الليلي',
            onPressed: onToggleNightMode,
            icon: Icon(
              nightMode ? Icons.wb_sunny_outlined : Icons.dark_mode_outlined,
              color: accent,
            ),
          ),
        ],
      ),
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Center(
            child: Card(
              child: Padding(
                padding: const EdgeInsets.all(22),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Icon(Icons.laptop_mac_outlined, size: 48, color: accent),
                    const SizedBox(height: 16),
                    Text(
                      'مرحباً ${user.name}',
                      style: theme.textTheme.titleLarge,
                      textAlign: TextAlign.center,
                    ),
                    const SizedBox(height: 8),
                    Text(
                      'صلاحيتك (${user.roleLabel}) مخصصة للوحة تحكم شركة النفط والرقابة على موقع الويب لعرض جداول المطابقة اليومية، تصدير تقارير CSV، وسجل التدقيق.',
                      style: theme.textTheme.bodyMedium,
                      textAlign: TextAlign.center,
                    ),
                    const SizedBox(height: 18),
                    Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: DawrakColors.softSurface(context),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: border),
                      ),
                      child: Directionality(
                        textDirection: TextDirection.ltr,
                        child: Text(
                          serverUrl,
                          style: DawrakTheme.monoTabular(fontSize: 13, color: accent),
                          textAlign: TextAlign.center,
                        ),
                      ),
                    ),
                    const SizedBox(height: 16),
                    ElevatedButton.icon(
                      onPressed: () {
                        Clipboard.setData(ClipboardData(text: serverUrl));
                        ScaffoldMessenger.of(context).showSnackBar(
                          const SnackBar(content: Text('تم نسخ رابط لوحة الإدارة. افتحه في المتصفح.')),
                        );
                      },
                      icon: const Icon(Icons.copy),
                      label: const Text('نسخ رابط لوحة الإدارة على الويب'),
                    ),
                    const SizedBox(height: 10),
                    OutlinedButton.icon(
                      onPressed: () => _confirmLogout(context),
                      icon: const Icon(Icons.logout),
                      label: const Text('تسجيل الخروج'),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
