import 'package:flutter/material.dart';

import '../config.dart';
import '../core/session.dart';
import '../ui/common.dart';
import 'home_shell.dart';
import 'register.dart';

/// Decides which screen to show from the session: sign in, register, waiting for approval, or the app.
class AuthGate extends StatefulWidget {
  const AuthGate({super.key});
  @override
  State<AuthGate> createState() => _AuthGateState();
}

class _AuthGateState extends State<AuthGate> with WidgetsBindingObserver {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // Coming back to the app: pick up approval / suspension / new notifications.
    if (state == AppLifecycleState.resumed) {
      final s = SessionScope.read(context);
      if (s.status == SessionStatus.ready) {
        s.dataChanged.value++;
        s.refresh(silent: true);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = SessionScope.of(context);
    s.push.showBanner ??= (title, body) => toast(body.isEmpty ? title : '$title: $body');

    switch (s.status) {
      case SessionStatus.starting:
      case SessionStatus.loading:
        return const Scaffold(body: LoadingView());
      case SessionStatus.signedOut:
        return const SignInScreen();
      case SessionStatus.error:
        return Scaffold(body: SafeArea(child: ErrorView(error: s.error ?? 'Error', onRetry: () => s.refresh())));
      case SessionStatus.ready:
        break;
    }
    final p = s.profile!;
    final h = p.household;
    if (h == null && p.isAdmin) return const _AdminNotice();
    if (h == null || h.status == 'rejected') return RegisterScreen(existing: h);
    if (h.status == 'pending') return const PendingScreen();
    return const HomeShell();
  }
}

class SignInScreen extends StatefulWidget {
  const SignInScreen({super.key});
  @override
  State<SignInScreen> createState() => _SignInScreenState();
}

class _SignInScreenState extends State<SignInScreen> {
  bool _busy = false;

  Future<void> _signIn() async {
    setState(() => _busy = true);
    try {
      await SessionScope.read(context).signInWithGoogle();
    } catch (e) {
      toastError(e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(children: [
            const Spacer(),
            Container(
              width: 96,
              height: 96,
              decoration: BoxDecoration(color: brand.withValues(alpha: 0.1), shape: BoxShape.circle),
              child: const Icon(Icons.water_drop, size: 52, color: brand),
            ),
            const SizedBox(height: 20),
            Text('Ghauri Town Services', style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.bold)),
            const SizedBox(height: 8),
            Text('Book water tankers, track delivery and see your khata.', textAlign: TextAlign.center, style: TextStyle(color: Colors.grey.shade700)),
            const Spacer(),
            FilledButton.icon(
              onPressed: _busy ? null : _signIn,
              icon: _busy ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white)) : const Icon(Icons.login),
              label: const Text('Continue with Google'),
            ),
            const SizedBox(height: 12),
            TextButton(onPressed: () => openUri(Uri.parse(AppConfig.privacyUrl)), child: const Text('Privacy policy')),
          ]),
        ),
      ),
    );
  }
}

class PendingScreen extends StatelessWidget {
  const PendingScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final s = SessionScope.of(context);
    final h = s.profile!.household!;
    final plant = s.profile!.plant;
    final wa = whatsappUri(plant.phone, 'Assalam o Alaikum, I registered in the Ghauri Town Services app as ${h.name} (${h.address}). Please verify my account.');
    return Scaffold(
      appBar: AppBar(title: const Text('Registration received'), actions: [
        IconButton(onPressed: () => s.refresh(), icon: const Icon(Icons.refresh), tooltip: 'Check again'),
      ]),
      body: RefreshIndicator(
        onRefresh: () => s.refresh(silent: true),
        child: ListView(padding: const EdgeInsets.all(16), children: [
          const Banner2(
            icon: Icons.hourglass_top,
            text: 'The plant will verify your mobile number (usually on WhatsApp) and approve your account. '
                'You can book tankers as soon as you are approved.',
          ),
          const SizedBox(height: 16),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(h.name, style: Theme.of(context).textTheme.titleMedium),
                const SizedBox(height: 4),
                Text(h.address),
                Text(h.phone ?? ''),
              ]),
            ),
          ),
          const SizedBox(height: 12),
          OutlinedButton.icon(
            onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => RegisterScreen(existing: h, standalone: true))),
            icon: const Icon(Icons.edit),
            label: const Text('Change my details'),
          ),
          if (wa != null) ...[
            const SizedBox(height: 8),
            OutlinedButton.icon(onPressed: () => openUri(wa), icon: const Icon(Icons.chat), label: const Text('Message the plant on WhatsApp')),
          ],
          const SizedBox(height: 24),
          TextButton(onPressed: () => s.signOut(), child: const Text('Sign out')),
        ]),
      ),
    );
  }
}

class _AdminNotice extends StatelessWidget {
  const _AdminNotice();
  @override
  Widget build(BuildContext context) {
    final s = SessionScope.of(context);
    return Scaffold(
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
            const Icon(Icons.admin_panel_settings, size: 56, color: brand),
            const SizedBox(height: 16),
            Text('${s.email} is an administrator account.', textAlign: TextAlign.center, style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 8),
            const Text('Please use the admin console on the web to manage the plant. To use this app as a resident, sign in with a different Google account.', textAlign: TextAlign.center),
            const SizedBox(height: 24),
            OutlinedButton(onPressed: () => openUri(Uri.parse(AppConfig.webBaseUrl)), child: const Text('Open admin console')),
            TextButton(onPressed: () => s.signOut(), child: const Text('Sign out')),
          ]),
        ),
      ),
    );
  }
}
