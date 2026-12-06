import 'package:flutter/material.dart';

import '../core/format.dart';
import '../core/models.dart';
import '../ui/common.dart';
import 'claim_form.dart';
import 'invoices.dart';

class KhataScreen extends StatefulWidget {
  const KhataScreen({super.key});
  @override
  State<KhataScreen> createState() => _KhataScreenState();
}

class _KhataScreenState extends State<KhataScreen> {
  late Future<Khata> _future;

  @override
  void initState() {
    super.initState();
    _future = SessionScope.read(context).api.getKhata();
  }

  Future<void> _refresh() async {
    final f = SessionScope.read(context).api.getKhata();
    setState(() => _future = f);
    await f.then((_) {}, onError: (_) {});
  }

  Future<void> _report() async {
    final sent = await Navigator.push<bool>(context, MaterialPageRoute(builder: (_) => const ClaimFormScreen()));
    if (sent == true) _refresh();
  }

  Future<void> _withdraw(PaymentClaim c) async {
    final ok = await confirmDialog(context, title: 'Withdraw this payment?', message: 'Withdraw ${money(c.amount)} sent on ${dateTime(c.submittedAt)}? Do this only if you sent it by mistake.', confirm: 'Withdraw');
    if (!ok || !mounted) return;
    try {
      await SessionScope.read(context).api.withdrawClaim(c.id);
      toast('Withdrawn');
    } catch (e) {
      toastError(e);
    }
    _refresh();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Khata'), actions: [
        IconButton(
          tooltip: 'Monthly invoices',
          icon: const Icon(Icons.receipt_long),
          onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const InvoicesScreen())),
        ),
      ]),
      floatingActionButton: FloatingActionButton.extended(onPressed: _report, icon: const Icon(Icons.add), label: const Text('I paid')),
      body: RefreshIndicator(
        onRefresh: _refresh,
        child: FutureBuilder<Khata>(
          future: _future,
          builder: (context, snap) {
            if (snap.connectionState != ConnectionState.done) return const LoadingView();
            if (snap.hasError) return ListView(children: [ErrorView(error: snap.error!, onRetry: _refresh)]);
            final k = snap.data!;
            final pendingClaims = k.claims.where((c) => c.status == 'pending').toList();
            final otherClaims = k.claims.where((c) => c.status != 'pending').take(10).toList();
            return ListView(padding: const EdgeInsets.fromLTRB(16, 16, 16, 96), children: [
              _BalanceCard(balance: k.balance, pending: k.pendingClaimsTotal),
              if (pendingClaims.isNotEmpty) ...[
                const SectionTitle('Waiting for plant to check'),
                for (final c in pendingClaims) _ClaimTile(claim: c, onWithdraw: () => _withdraw(c)),
              ],
              const SectionTitle('History'),
              if (k.entries.isEmpty)
                const EmptyView(icon: Icons.receipt_outlined, title: 'No entries yet')
              else
                Card(
                  child: Column(children: [
                    for (var i = 0; i < k.entries.length; i++) ...[
                      if (i > 0) const Divider(height: 1),
                      _EntryTile(entry: k.entries[i]),
                    ],
                  ]),
                ),
              if (otherClaims.isNotEmpty) ...[
                const SectionTitle('Payments you reported'),
                for (final c in otherClaims) _ClaimTile(claim: c),
              ],
            ]);
          },
        ),
      ),
    );
  }
}

class _BalanceCard extends StatelessWidget {
  const _BalanceCard({required this.balance, required this.pending});
  final int balance;
  final int pending;
  @override
  Widget build(BuildContext context) {
    final color = balance > 0 ? Colors.red.shade700 : (balance < 0 ? Colors.green.shade700 : Colors.grey.shade800);
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(20),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(balance > 0 ? 'You owe' : (balance < 0 ? 'Advance (credit)' : 'Balance'), style: TextStyle(color: Colors.grey.shade700)),
          const SizedBox(height: 4),
          Text(balance == 0 ? 'All paid' : money(balance.abs()), style: TextStyle(fontSize: 32, fontWeight: FontWeight.bold, color: color)),
          if (pending > 0) ...[
            const SizedBox(height: 8),
            Text('${money(pending)} reported by you is waiting for the plant to check.', style: TextStyle(color: Colors.orange.shade800)),
          ],
        ]),
      ),
    );
  }
}

class _EntryTile extends StatelessWidget {
  const _EntryTile({required this.entry});
  final LedgerEntry entry;
  @override
  Widget build(BuildContext context) {
    final e = entry;
    final dead = e.isVoid || e.reversed;
    final positive = e.amount > 0;
    return ListTile(
      title: Text(e.description, style: TextStyle(decoration: dead ? TextDecoration.lineThrough : null, color: dead ? Colors.grey : null)),
      subtitle: Text([
        dateShort(e.entryDate),
        ledgerTypeLabel[e.type] ?? e.type,
        if (e.paymentMethod != null) e.paymentMethod!,
        if (e.isVoid) 'cancelled${e.voidReason != null ? ': ${e.voidReason}' : ''}',
        if (e.reversed) 'reversed',
      ].join(' · ')),
      trailing: Text(
        '${positive ? '+' : '−'}${money(e.amount.abs())}',
        style: TextStyle(fontWeight: FontWeight.w600, color: dead ? Colors.grey : (positive ? Colors.red.shade700 : Colors.green.shade700)),
      ),
    );
  }
}

class _ClaimTile extends StatelessWidget {
  const _ClaimTile({required this.claim, this.onWithdraw});
  final PaymentClaim claim;
  final VoidCallback? onWithdraw;
  @override
  Widget build(BuildContext context) {
    final c = claim;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Card(
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Expanded(child: Text('${money(c.amount)} · ${c.method == 'online' ? 'Online' : 'Cash'}', style: const TextStyle(fontWeight: FontWeight.w600))),
              claimStatusPill(c.status),
            ]),
            const SizedBox(height: 4),
            Text('Sent ${dateTime(c.submittedAt)}${c.transactionRef != null ? ' · ID ${c.transactionRef}' : ''}', style: TextStyle(color: Colors.grey.shade700, fontSize: 13)),
            if (c.status == 'approved' && c.approvedAmount != null && c.approvedAmount != c.amount)
              Text('Approved ${money(c.approvedAmount!)}', style: TextStyle(color: Colors.green.shade700)),
            if (c.rejectionReason != null) Text('Reason: ${c.rejectionReason}', style: TextStyle(color: Colors.red.shade700)),
            if (c.reviewNote != null) Text('Plant note: ${c.reviewNote}', style: TextStyle(color: Colors.grey.shade800)),
            if (onWithdraw != null) Align(alignment: Alignment.centerRight, child: TextButton(onPressed: onWithdraw, child: const Text('Withdraw'))),
          ]),
        ),
      ),
    );
  }
}
