# Ghauri Town Services — resident Android app

Flutter app for residents: register a household, book water tankers, follow deliveries, see the khata
(ledger), report payments with a screenshot, and download monthly invoices.

All business rules live in the Supabase database (`../supabase/migrations`). The app only calls those
functions; it never decides prices, capacity or balances itself.

## Build

1. Copy `app_config.example.json` to `app_config.json` and fill in the four values
   (see `../docs/MANUAL_STEPS.md`). Only the publishable key goes here, never the secret key.
2. Optional, for push notifications: put Firebase's `google-services.json` in `android/app/`.
3. Run on a phone: `flutter run --dart-define-from-file=app_config.json`
4. Play Store bundle (needs the upload keystore described in MANUAL_STEPS):
   `flutter build appbundle --release --dart-define-from-file=app_config.json`

Per-installation files (app config, Firebase config, signing files) are git-ignored.

## Layout

- `lib/core/` — API calls (`api.dart`), error messages (`errors.dart`), models, session state, push.
- `lib/screens/` — one file per screen.
- `lib/ui/common.dart` — theme and shared widgets.
- `tool/make_icons.py` — regenerates launcher icons and Play Store graphics.
