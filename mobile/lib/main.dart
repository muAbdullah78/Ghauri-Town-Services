import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/material.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'config.dart';
import 'core/push.dart';
import 'core/session.dart';
import 'screens/auth_gate.dart';
import 'ui/common.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  final missing = AppConfig.missing();
  if (missing.isNotEmpty) {
    runApp(_ConfigErrorApp(missing));
    return;
  }

  await Supabase.initialize(url: AppConfig.supabaseUrl, publishableKey: AppConfig.supabaseAnonKey);

  // Push is optional: builds without google-services.json simply skip it.
  var pushEnabled = false;
  try {
    await Firebase.initializeApp();
    pushEnabled = true;
  } catch (e) {
    debugPrint('Firebase not configured, push disabled: $e');
  }

  final session = AppSession(Supabase.instance.client, PushService(enabled: pushEnabled));
  runApp(GtsApp(session: session));
  await session.start();
}

class GtsApp extends StatelessWidget {
  const GtsApp({super.key, required this.session});
  final AppSession session;

  @override
  Widget build(BuildContext context) {
    return SessionScope(
      session: session,
      child: MaterialApp(
        title: 'Ghauri Town Services',
        debugShowCheckedModeBanner: false,
        theme: buildTheme(),
        scaffoldMessengerKey: scaffoldMessengerKey,
        home: const AuthGate(),
      ),
    );
  }
}

class _ConfigErrorApp extends StatelessWidget {
  const _ConfigErrorApp(this.missing);
  final List<String> missing;
  @override
  Widget build(BuildContext context) => MaterialApp(
        home: Scaffold(
          body: Center(
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Text(
                'This build is missing its configuration (${missing.join(', ')}).\n\n'
                'Build with: flutter build appbundle --dart-define-from-file=app_config.json',
                textAlign: TextAlign.center,
              ),
            ),
          ),
        ),
      );
}
