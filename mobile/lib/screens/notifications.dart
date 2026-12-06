import 'package:flutter/material.dart';

import '../core/format.dart';
import '../core/models.dart';
import '../core/push.dart';
import '../ui/common.dart';

class NotificationsScreen extends StatefulWidget {
  const NotificationsScreen({super.key});
  @override
  State<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends State<NotificationsScreen> {
  late Future<List<AppNotification>> _future;

  @override
  void initState() {
    super.initState();
    _future = _load();
  }

  /// Loads the list, then marks everything read (the list keeps showing which ones were new).
  Future<List<AppNotification>> _load() async {
    final s = SessionScope.read(context);
    final list = await s.api.getNotifications();
    if (list.any((n) => n.unread)) {
      try {
        await s.api.markAllNotificationsRead();
        s.refresh(silent: true); // clears the badge
      } catch (_) {/* the badge stays; not worth an error */}
    }
    return list;
  }

  Future<void> _refresh() async {
    final f = _load();
    setState(() => _future = f);
    await f.then((_) {}, onError: (_) {});
  }

  void _open(AppNotification n) {
    final tab = PushService.tabForKind(n.kind);
    if (tab == PushService.tabMore) return;
    SessionScope.read(context).requestedTab.value = tab;
    Navigator.popUntil(context, (r) => r.isFirst);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Notifications')),
      body: RefreshIndicator(
        onRefresh: _refresh,
        child: FutureBuilder<List<AppNotification>>(
          future: _future,
          builder: (context, snap) {
            if (snap.connectionState != ConnectionState.done) return const LoadingView();
            if (snap.hasError) return ListView(children: [ErrorView(error: snap.error!, onRetry: _refresh)]);
            final list = snap.data!;
            if (list.isEmpty) return ListView(children: const [EmptyView(icon: Icons.notifications_none, title: 'No notifications yet')]);
            return ListView.separated(
              itemCount: list.length,
              separatorBuilder: (_, _) => const Divider(height: 1),
              itemBuilder: (_, i) {
                final n = list[i];
                return ListTile(
                  leading: Icon(_icon(n.kind), color: n.unread ? brand : Colors.grey),
                  title: Text(n.title, style: TextStyle(fontWeight: n.unread ? FontWeight.bold : FontWeight.w500)),
                  subtitle: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    const SizedBox(height: 2),
                    Text(n.body),
                    const SizedBox(height: 4),
                    Text(dateTime(n.createdAt), style: TextStyle(fontSize: 12, color: Colors.grey.shade600)),
                  ]),
                  isThreeLine: true,
                  onTap: () => _open(n),
                );
              },
            );
          },
        ),
      ),
    );
  }

  IconData _icon(String kind) {
    if (kind.startsWith('booking_')) return Icons.local_shipping_outlined;
    if (kind == 'announcement') return Icons.campaign_outlined;
    if (kind == 'invoice_ready') return Icons.receipt_long_outlined;
    if (kind.startsWith('claim_') || PushService.khataKinds.contains(kind)) return Icons.payments_outlined;
    if (kind.startsWith('household_')) return Icons.person_outline;
    return Icons.notifications_none;
  }
}
