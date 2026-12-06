import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:google_sign_in/google_sign_in.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../config.dart';
import 'api.dart';
import 'errors.dart';
import 'models.dart';
import 'push.dart';

enum SessionStatus { starting, signedOut, loading, ready, error }

/// App-wide state: who is signed in and their household profile. Screens read it through [SessionScope].
class AppSession extends ChangeNotifier {
  AppSession(this._db, this.push) : api = Api(_db);

  final SupabaseClient _db;
  final Api api;
  final PushService push;

  SessionStatus status = SessionStatus.starting;
  Profile? profile;
  String? error;

  /// Tab the home screen should switch to (set when a notification is tapped). Cleared after use.
  final ValueNotifier<int?> requestedTab = ValueNotifier<int?>(null);

  /// Bumped when the server data probably changed (a push arrived, or the app came back to the foreground),
  /// so open lists reload instead of showing stale bookings or balances.
  final ValueNotifier<int> dataChanged = ValueNotifier<int>(0);

  StreamSubscription<AuthState>? _authSub;
  bool _googleReady = false;
  int _loadSeq = 0;

  String? get email => _db.auth.currentUser?.email;

  Future<void> start() async {
    push.onTapTab = (tab) => requestedTab.value = tab;
    push.onForegroundMessage = () {
      dataChanged.value++;
      unawaited(refresh(silent: true));
    };
    _authSub = _db.auth.onAuthStateChange.listen((s) {
      if (s.event == AuthChangeEvent.signedOut) {
        _setSignedOut();
      } else if (s.event == AuthChangeEvent.signedIn && status != SessionStatus.ready) {
        unawaited(refresh());
      }
    });
    if (_db.auth.currentSession == null) {
      _setSignedOut();
    } else {
      await refresh();
    }
  }

  void _setSignedOut() {
    profile = null;
    error = null;
    status = SessionStatus.signedOut;
    notifyListeners();
  }

  /// Reloads the profile. `silent` keeps the current screen while loading (used on resume / pull-to-refresh).
  Future<void> refresh({bool silent = false}) async {
    if (_db.auth.currentSession == null) return _setSignedOut();
    final seq = ++_loadSeq;
    if (!silent || profile == null) {
      status = SessionStatus.loading;
      notifyListeners();
    }
    try {
      final p = await api.getProfile();
      if (seq != _loadSeq) return; // a newer refresh superseded this one
      profile = p;
      error = null;
      status = SessionStatus.ready;
      notifyListeners();
      if (p.household != null) unawaited(push.register(api));
    } catch (e) {
      if (seq != _loadSeq) return;
      final err = AppError.from(e);
      if (err.code == 'NOT_SIGNED_IN') return _setSignedOut();
      error = err.message;
      // Keep showing the last good profile if we have one; only show the error screen on first load.
      status = profile == null ? SessionStatus.error : SessionStatus.ready;
      notifyListeners();
    }
  }

  void setProfile(Profile p) {
    profile = p;
    status = SessionStatus.ready;
    notifyListeners();
  }

  Future<void> _ensureGoogle() async {
    if (_googleReady) return;
    await GoogleSignIn.instance.initialize(serverClientId: AppConfig.googleWebClientId);
    _googleReady = true;
  }

  /// Native Google account picker -> Google ID token -> Supabase session.
  /// Returns false if the user closed the picker.
  Future<bool> signInWithGoogle() async {
    await _ensureGoogle();
    final GoogleSignInAccount account;
    try {
      account = await GoogleSignIn.instance.authenticate();
    } on GoogleSignInException catch (e) {
      if (e.code == GoogleSignInExceptionCode.canceled || e.code == GoogleSignInExceptionCode.interrupted) return false;
      throw AppError('GOOGLE', 'Google sign-in failed (${e.code.name}). Please try again.');
    }
    final idToken = account.authentication.idToken;
    if (idToken == null) throw AppError('GOOGLE', 'Google did not return a sign-in token. Please try again.');
    try {
      await _db.auth.signInWithIdToken(provider: OAuthProvider.google, idToken: idToken);
    } catch (e) {
      throw AppError.from(e);
    }
    await refresh();
    return true;
  }

  Future<void> signOut() async {
    await push.unregister(api);
    try {
      await _ensureGoogle();
      await GoogleSignIn.instance.signOut();
    } catch (_) {/* not fatal */}
    try {
      await _db.auth.signOut();
    } catch (_) {
      // Network failure: still clear the local session so the user is signed out on this phone.
      await _db.auth.signOut(scope: SignOutScope.local);
    }
    _setSignedOut();
  }

  /// After the account was deleted on the server: clear everything locally.
  Future<void> afterAccountDeleted() async {
    await push.forgetLocalToken();
    try {
      await _ensureGoogle();
      await GoogleSignIn.instance.signOut();
    } catch (_) {}
    await _db.auth.signOut(scope: SignOutScope.local);
    _setSignedOut();
  }

  @override
  void dispose() {
    _authSub?.cancel();
    requestedTab.dispose();
    dataChanged.dispose();
    super.dispose();
  }
}
