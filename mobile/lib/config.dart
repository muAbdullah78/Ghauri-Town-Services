/// Build-time configuration, passed with `--dart-define-from-file=app_config.json`
/// (see app_config.example.json). None of these are secrets: they ship inside every copy of the app.
class AppConfig {
  static const supabaseUrl = String.fromEnvironment('SUPABASE_URL');
  static const supabaseAnonKey = String.fromEnvironment('SUPABASE_ANON_KEY');

  /// The *Web* OAuth client ID from Google Cloud (the same one configured in Supabase → Auth → Google).
  static const googleWebClientId = String.fromEnvironment('GOOGLE_WEB_CLIENT_ID');

  /// Where the admin console / public pages are hosted, e.g. https://ghauri-town.web.app
  static const webBaseUrl = String.fromEnvironment('WEB_BASE_URL');

  static List<String> missing() => [
        if (supabaseUrl.isEmpty) 'SUPABASE_URL',
        if (supabaseAnonKey.isEmpty) 'SUPABASE_ANON_KEY',
        if (googleWebClientId.isEmpty) 'GOOGLE_WEB_CLIENT_ID',
        if (webBaseUrl.isEmpty) 'WEB_BASE_URL',
      ];

  static String get privacyUrl => '$webBaseUrl/privacy-policy';
  static String get deleteAccountUrl => '$webBaseUrl/delete-account';
}
