import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:station/main.dart';
import 'package:station/services/fcm_service.dart';
import 'package:station/services/local_storage_service.dart';

void main() {
  testWidgets('DawrakApp renders Arabic login screen on clean start', (WidgetTester tester) async {
    SharedPreferences.setMockInitialValues({});
    final storage = await LocalStorageService.init();

    await tester.pumpWidget(DawrakApp(storage: storage, fcm: FcmService()));
    await tester.pumpAndSettle();

    expect(find.text('شركة النفط اليمنية'), findsOneWidget);
    expect(find.text('تسجيل الدخول'), findsOneWidget);
  });
}
