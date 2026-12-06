// FCM registration tokens (getToken / onTokenRefresh / deleteToken) are what the push edge function sends to
// through the FCM HTTP v1 API. firebase_messaging 17 marks them deprecated in favour of Firebase Installation
// IDs, but they are still supported; switch only together with supabase/functions/push.
// ignore_for_file: deprecated_member_use

import 'dart:async';

import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';

import 'api.dart';

/// Push notifications through Firebase Cloud Messaging. If Firebase is not configured (no
/// google-services.json in the build), everything here is a no-op and the in-app list still works.
class PushService {
  PushService({required this.enabled});

  final bool enabled;

  /// Called with the home tab to open when the user taps a notification.
  void Function(int tab)? onTapTab;

  /// Called when a notification arrives while the app is open (to refresh data).
  VoidCallback? onForegroundMessage;

  /// Shows a message while the app is in the foreground (set by the UI).
  void Function(String title, String body)? showBanner;

  String? _registeredToken;
  StreamSubscription<String>? _refreshSub;
  bool _listening = false;

  static const tabBook = 0, tabBookings = 1, tabKhata = 2, tabMore = 3;

  /// Notifications about money that are not claims: they open the Khata tab.
  static const khataKinds = {
    'invoice_ready', 'manual_charge', 'payment_recorded', 'ledger_corrected', 'adjustment_added', 'opening_balance_set',
  };

  static int tabForKind(String? kind) {
    if (kind == null) return tabMore;
    if (kind == 'announcement') return tabBook; // shown at the top of the Book tab
    if (kind.startsWith('booking_')) return tabBookings;
    if (kind.startsWith('claim_') || khataKinds.contains(kind)) return tabKhata;
    return tabMore;
  }

  void _listen() {
    if (_listening) return;
    _listening = true;
    FirebaseMessaging.onMessage.listen((m) {
      final n = m.notification;
      if (n != null) showBanner?.call(n.title ?? 'Update', n.body ?? '');
      onForegroundMessage?.call();
    });
    FirebaseMessaging.onMessageOpenedApp.listen((m) => onTapTab?.call(tabForKind(m.data['kind'] as String?)));
    FirebaseMessaging.instance.getInitialMessage().then((m) {
      if (m != null) onTapTab?.call(tabForKind(m.data['kind'] as String?));
    });
  }

  /// Asks for permission (Android 13+) and registers this phone's token for the signed-in user.
  Future<void> register(Api api) async {
    if (!enabled) return;
    try {
      _listen();
      final settings = await FirebaseMessaging.instance.requestPermission();
      if (settings.authorizationStatus == AuthorizationStatus.denied) return;
      final token = await FirebaseMessaging.instance.getToken();
      if (token == null) return;
      if (token != _registeredToken) {
        await api.registerDeviceToken(token);
        _registeredToken = token;
      }
      _refreshSub ??= FirebaseMessaging.instance.onTokenRefresh.listen((t) async {
        try {
          await api.registerDeviceToken(t);
          _registeredToken = t;
        } catch (_) {/* retried on next app start */}
      });
    } catch (e) {
      debugPrint('push register failed: $e');
    }
  }

  /// On sign-out: stop sending this account's notifications to this phone.
  Future<void> unregister(Api api) async {
    if (!enabled) return;
    try {
      final token = _registeredToken ?? await FirebaseMessaging.instance.getToken();
      if (token != null) await api.unregisterDeviceToken(token);
    } catch (_) {/* server cleans dead tokens itself */}
    await forgetLocalToken();
  }

  /// Rotates the device token so a previous account can never receive pushes on this phone.
  Future<void> forgetLocalToken() async {
    if (!enabled) return;
    await _refreshSub?.cancel();
    _refreshSub = null;
    _registeredToken = null;
    try {
      await FirebaseMessaging.instance.deleteToken();
    } catch (_) {}
  }
}
