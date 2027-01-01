import 'package:flutter/material.dart';
import '../services/api_client.dart';
import '../services/local_storage_service.dart';
import '../theme/dawrak_theme.dart';

Future<bool?> showServerSettingsSheet(
  BuildContext context, {
  required LocalStorageService storage,
  required ApiClient api,
}) {
  return showModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Theme.of(context).colorScheme.surface,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
    ),
    builder: (ctx) => _ServerSettingsSheetBody(storage: storage, api: api),
  );
}

class _ServerSettingsSheetBody extends StatefulWidget {
  final LocalStorageService storage;
  final ApiClient api;

  const _ServerSettingsSheetBody({required this.storage, required this.api});

  @override
  State<_ServerSettingsSheetBody> createState() => _ServerSettingsSheetBodyState();
}

class _ServerSettingsSheetBodyState extends State<_ServerSettingsSheetBody> {
  late final TextEditingController _urlController;
  bool _testing = false;
  String? _statusMessage;
  bool _statusSuccess = false;

  @override
  void initState() {
    super.initState();
    _urlController = TextEditingController(text: widget.storage.serverUrl);
  }

  @override
  void dispose() {
    _urlController.dispose();
    super.dispose();
  }

  Future<void> _testConnection() async {
    final url = _urlController.text.trim();
    if (url.isEmpty) {
      setState(() {
        _statusSuccess = false;
        _statusMessage = 'يرجى إدخال رابط سيرفر Hostinger أولاً.';
      });
      return;
    }

    setState(() {
      _testing = true;
      _statusMessage = null;
    });

    try {
      final res = await widget.api.checkHealth(url);
      final engine = (res['dbEngine'] ?? '').toString();
      setState(() {
        _statusSuccess = true;
        _statusMessage = 'الاتصال ناجح بالسيرفر (قاعدة البيانات: ${engine == 'mysql' ? 'MySQL' : engine}).';
      });
    } catch (e) {
      setState(() {
        _statusSuccess = false;
        _statusMessage = e.toString();
      });
    } finally {
      if (mounted) {
        setState(() => _testing = false);
      }
    }
  }

  Future<void> _save() async {
    final url = _urlController.text.trim();
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      setState(() {
        _statusSuccess = false;
        _statusMessage = 'يجب أن يبدأ الرابط بـ https:// أو http://';
      });
      return;
    }
    await widget.storage.setServerUrl(url);
    if (mounted) {
      Navigator.of(context).pop(true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final bottomInset = MediaQuery.of(context).viewInsets.bottom;
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 12, 20, 20 + bottomInset),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Center(
            child: Container(
              width: 44,
              height: 5,
              decoration: BoxDecoration(
                color: Colors.grey.withValues(alpha: 0.35),
                borderRadius: BorderRadius.circular(10),
              ),
            ),
          ),
          const SizedBox(height: 16),
          Text(
            'إعدادات رابط سيرفر Hostinger',
            style: Theme.of(context).textTheme.titleLarge,
          ),
          const SizedBox(height: 6),
          Text(
            'أدخل رابط الدومين المرفوع عليه نظام دورك في Hostinger بدون شرطة مائلة في النهاية.',
            style: Theme.of(context).textTheme.bodyMedium,
          ),
          const SizedBox(height: 16),
          Directionality(
            textDirection: TextDirection.ltr,
            child: TextField(
              controller: _urlController,
              keyboardType: TextInputType.url,
              decoration: const InputDecoration(
                labelText: 'Server URL',
                hintText: 'https://dawrak.yourdomain.com',
                prefixIcon: Icon(Icons.dns_outlined),
              ),
            ),
          ),
          if (_statusMessage != null) ...[
            const SizedBox(height: 12),
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: _statusSuccess ? DawrakColors.softSuccessBg(context) : DawrakColors.softDangerBg(context),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(
                  color: _statusSuccess ? DawrakColors.softSuccessFg(context) : DawrakColors.softDangerFg(context),
                  width: 1,
                ),
              ),
              child: Row(
                children: [
                  Icon(
                    _statusSuccess ? Icons.check_circle_outline : Icons.error_outline,
                    color: _statusSuccess ? DawrakColors.softSuccessFg(context) : DawrakColors.softDangerFg(context),
                    size: 20,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      _statusMessage!,
                      style: TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                        color: _statusSuccess ? DawrakColors.softSuccessFg(context) : DawrakColors.softDangerFg(context),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
          const SizedBox(height: 18),
          Row(
            children: [
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: _testing ? null : _testConnection,
                  icon: _testing
                      ? const SizedBox(
                          width: 16,
                          height: 16,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Icon(Icons.wifi_tethering),
                  label: const Text('فحص الاتصال'),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: ElevatedButton.icon(
                  onPressed: _save,
                  icon: const Icon(Icons.save_outlined),
                  label: const Text('حفظ الرابط'),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
