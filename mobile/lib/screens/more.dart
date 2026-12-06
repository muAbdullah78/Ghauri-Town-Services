import 'package:flutter/material.dart';

import '../config.dart';
import '../core/format.dart';
import '../ui/common.dart';
import 'invoices.dart';
import 'notifications.dart';

class MoreScreen extends StatelessWidget {
  const MoreScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final s = SessionScope.of(context);
    final p = s.profile;
    final h = p?.household;
    final plant = p?.plant;
    final wa = whatsappUri(plant?.phone, h != null ? 'Assalam o Alaikum, this is ${h.name} (${h.address}).' : '');
    final unread = p?.unreadNotifications ?? 0;

    return Scaffold(
      appBar: AppBar(title: const Text('More')),
      body: ListView(padding: const EdgeInsets.symmetric(vertical: 8), children: [
        if (h != null)
          Card(
            margin: const EdgeInsets.fromLTRB(16, 8, 16, 8),
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(h.name, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w600)),
                const SizedBox(height: 4),
                Text(h.address, style: TextStyle(color: Colors.grey.shade700)),
                if (h.phone != null) Text(h.phone!, style: TextStyle(color: Colors.grey.shade700)),
                if (s.email != null) Text(s.email!, style: TextStyle(color: Colors.grey.shade600, fontSize: 13)),
                if (p?.balance != null) ...[
                  const SizedBox(height: 8),
                  Text(balanceLabel(p!.balance!),
                      style: TextStyle(fontWeight: FontWeight.w600, color: p.balance! > 0 ? Colors.red.shade700 : Colors.green.shade700)),
                ],
                const SizedBox(height: 8),
                Text('To change your address or number, contact the plant.', style: TextStyle(color: Colors.grey.shade600, fontSize: 12)),
              ]),
            ),
          ),
        ListTile(
          leading: Badge(isLabelVisible: unread > 0, label: Text('$unread'), child: const Icon(Icons.notifications_outlined)),
          title: const Text('Notifications'),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const NotificationsScreen())),
        ),
        ListTile(
          leading: const Icon(Icons.receipt_long_outlined),
          title: const Text('Monthly invoices'),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const InvoicesScreen())),
        ),
        const Divider(),
        SectionTitle(plant?.name ?? 'Plant'),
        if (plant?.phone != null) ...[
          ListTile(leading: const Icon(Icons.call_outlined), title: const Text('Call the plant'), subtitle: Text(plant!.phone!), onTap: () => callPhone(plant.phone!)),
          if (wa != null) ListTile(leading: const Icon(Icons.chat_outlined), title: const Text('WhatsApp the plant'), onTap: () => openUri(wa)),
        ] else
          const ListTile(leading: Icon(Icons.info_outline), title: Text('Plant contact number not set yet')),
        const Divider(),
        ListTile(leading: const Icon(Icons.privacy_tip_outlined), title: const Text('Privacy policy'), onTap: () => openUri(Uri.parse(AppConfig.privacyUrl))),
        ListTile(leading: const Icon(Icons.logout), title: const Text('Sign out'), onTap: () => _signOut(context)),
        ListTile(
          leading: Icon(Icons.delete_forever_outlined, color: Colors.red.shade700),
          title: Text('Delete my account', style: TextStyle(color: Colors.red.shade700)),
          onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const DeleteAccountScreen())),
        ),
        const SizedBox(height: 24),
      ]),
    );
  }

  Future<void> _signOut(BuildContext context) async {
    final ok = await confirmDialog(context, title: 'Sign out?', message: 'You will need to sign in with Google again.', confirm: 'Sign out');
    if (!ok || !context.mounted) return;
    await SessionScope.read(context).signOut();
  }
}

class DeleteAccountScreen extends StatefulWidget {
  const DeleteAccountScreen({super.key});
  @override
  State<DeleteAccountScreen> createState() => _DeleteAccountScreenState();
}

class _DeleteAccountScreenState extends State<DeleteAccountScreen> {
  final _confirm = TextEditingController();
  bool _busy = false;

  @override
  void dispose() {
    _confirm.dispose();
    super.dispose();
  }

  Future<void> _delete() async {
    setState(() => _busy = true);
    final s = SessionScope.read(context);
    try {
      final outcome = await s.api.deleteAccount();
      if (!mounted) return;
      final message = switch (outcome) {
        'retained_dues' => 'Your app account has been deleted. Because money is still owed or a tanker is on its way, the '
            'plant keeps your name, number and khata until that is settled. They are erased automatically 30 days after.',
        _ => 'Your account and personal details have been deleted.',
      };
      await showDialog<void>(
        context: context,
        barrierDismissible: false,
        builder: (c) => AlertDialog(
          title: const Text('Account deleted'),
          content: Text(message),
          actions: [FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(80, 40)), onPressed: () => Navigator.pop(c), child: const Text('OK'))],
        ),
      );
      if (!mounted) return;
      Navigator.popUntil(context, (r) => r.isFirst);
      await s.afterAccountDeleted();
    } catch (e) {
      toastError(e);
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = SessionScope.of(context).profile;
    final balance = p?.balance ?? 0;
    final ready = _confirm.text.trim().toUpperCase() == 'DELETE';
    return Scaffold(
      appBar: AppBar(title: const Text('Delete account')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        const Text('This permanently deletes your app account:', style: TextStyle(fontWeight: FontWeight.w600)),
        const SizedBox(height: 8),
        const Text('• You are signed out and cannot sign in to this account again.\n'
            '• Upcoming bookings that are not on the way yet are cancelled.\n'
            '• Payments waiting for the plant to check are withdrawn.\n'
            '• Notifications are deleted.'),
        const SizedBox(height: 12),
        if (balance > 0)
          Banner2(
            color: Colors.orange,
            icon: Icons.warning_amber,
            text: 'You owe ${money(balance)}. Until this is paid the plant keeps your name, number, address, khata and '
                'payment records, as explained in the privacy policy. Only your app login is removed. 30 days after '
                'it is paid, your details are erased automatically.',
          )
        else
          const Banner2(
            text: 'With nothing owed, your name, phone, address and payment screenshots are also deleted. Monthly invoices '
                'already issued are kept for the plant\'s accounts without your personal details. '
                '(If a tanker is on its way to you right now, your details are kept until it is delivered and paid.)',
          ),
        const SizedBox(height: 20),
        TextField(
          controller: _confirm,
          enabled: !_busy,
          textCapitalization: TextCapitalization.characters,
          decoration: const InputDecoration(labelText: 'Type DELETE to confirm'),
          onChanged: (_) => setState(() {}),
        ),
        const SizedBox(height: 16),
        FilledButton(
          style: FilledButton.styleFrom(backgroundColor: Colors.red.shade700),
          onPressed: ready && !_busy ? _delete : null,
          child: _busy
              ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5, color: Colors.white))
              : const Text('Delete my account permanently'),
        ),
      ]),
    );
  }
}
