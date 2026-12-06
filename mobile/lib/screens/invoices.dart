import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';

import '../core/format.dart';
import '../core/models.dart';
import '../ui/common.dart';

class InvoicesScreen extends StatefulWidget {
  const InvoicesScreen({super.key});
  @override
  State<InvoicesScreen> createState() => _InvoicesScreenState();
}

class _InvoicesScreenState extends State<InvoicesScreen> {
  late Future<List<InvoiceSummary>> _future;

  @override
  void initState() {
    super.initState();
    _future = SessionScope.read(context).api.getInvoices();
  }

  Future<void> _refresh() async {
    final f = SessionScope.read(context).api.getInvoices();
    setState(() => _future = f);
    await f.then((_) {}, onError: (_) {});
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Monthly invoices')),
      body: RefreshIndicator(
        onRefresh: _refresh,
        child: FutureBuilder<List<InvoiceSummary>>(
          future: _future,
          builder: (context, snap) {
            if (snap.connectionState != ConnectionState.done) return const LoadingView();
            if (snap.hasError) return ListView(children: [ErrorView(error: snap.error!, onRetry: _refresh)]);
            final list = snap.data!;
            if (list.isEmpty) {
              return ListView(children: const [
                EmptyView(icon: Icons.receipt_long_outlined, title: 'No invoices yet', subtitle: 'Invoices are made at the start of each month for the month before.'),
              ]);
            }
            return ListView.separated(
              padding: const EdgeInsets.all(16),
              itemCount: list.length,
              separatorBuilder: (_, _) => const SizedBox(height: 8),
              itemBuilder: (_, i) {
                final inv = list[i];
                return Card(
                  child: ListTile(
                    title: Text(monthLabel(inv.month), style: const TextStyle(fontWeight: FontWeight.w600)),
                    subtitle: Text(inv.number),
                    trailing: Text(balanceLabel(inv.closingBalance),
                        style: TextStyle(fontWeight: FontWeight.w600, color: inv.closingBalance > 0 ? Colors.red.shade700 : Colors.green.shade700)),
                    onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => InvoiceScreen(id: inv.id))),
                  ),
                );
              },
            );
          },
        ),
      ),
    );
  }
}

class InvoiceScreen extends StatefulWidget {
  const InvoiceScreen({super.key, required this.id});
  final String id;
  @override
  State<InvoiceScreen> createState() => _InvoiceScreenState();
}

class _InvoiceScreenState extends State<InvoiceScreen> {
  late Future<Invoice> _future;

  @override
  void initState() {
    super.initState();
    _future = SessionScope.read(context).api.getInvoice(widget.id);
  }

  Future<void> _share(Invoice inv) async {
    try {
      final bytes = await buildInvoicePdf(inv);
      await Printing.sharePdf(bytes: bytes, filename: '${inv.number}.pdf');
    } catch (e) {
      toast('Could not create the PDF. Please try again.', error: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<Invoice>(
      future: _future,
      builder: (context, snap) {
        final inv = snap.data;
        return Scaffold(
          appBar: AppBar(
            title: Text(inv != null ? monthLabel(inv.month) : 'Invoice'),
            actions: [
              if (inv != null) IconButton(tooltip: 'Share PDF', icon: const Icon(Icons.share), onPressed: () => _share(inv)),
            ],
          ),
          body: () {
            if (snap.connectionState != ConnectionState.done) return const LoadingView();
            if (snap.hasError) {
              return ErrorView(
                error: snap.error!,
                onRetry: () => setState(() => _future = SessionScope.read(context).api.getInvoice(widget.id)),
              );
            }
            return _InvoiceBody(inv: inv!);
          }(),
        );
      },
    );
  }
}

class _InvoiceBody extends StatelessWidget {
  const _InvoiceBody({required this.inv});
  final Invoice inv;

  @override
  Widget build(BuildContext context) {
    Widget line(String k, String v, {bool bold = false}) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 4),
          child: Row(children: [
            Expanded(child: Text(k, style: TextStyle(fontWeight: bold ? FontWeight.bold : null))),
            Text(v, style: TextStyle(fontWeight: bold ? FontWeight.bold : FontWeight.w500)),
          ]),
        );
    return ListView(padding: const EdgeInsets.all(16), children: [
      Card(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(inv.number, style: TextStyle(color: Colors.grey.shade700)),
            const SizedBox(height: 4),
            Text(_householdLine(inv.household), style: const TextStyle(fontWeight: FontWeight.w600)),
            const Divider(height: 24),
            line('Previous balance', money(inv.opening)),
            line('Tankers & charges', money(inv.charges)),
            line('Payments received', '-${money(inv.payments)}'),
            if (inv.adjustments != 0) line('Adjustments', money(inv.adjustments)),
            const Divider(height: 16),
            line(inv.closing >= 0 ? 'Total due' : 'Advance (credit)', money(inv.closing.abs()), bold: true),
          ]),
        ),
      ),
      const SectionTitle('Details'),
      if (inv.items.isEmpty)
        const EmptyView(icon: Icons.receipt_outlined, title: 'No entries this month')
      else
        Card(
          child: Column(children: [
            for (var i = 0; i < inv.items.length; i++) ...[
              if (i > 0) const Divider(height: 1),
              ListTile(
                dense: true,
                title: Text(inv.items[i].description),
                subtitle: Text('${dateShort(inv.items[i].date)} · ${ledgerTypeLabel[inv.items[i].type] ?? inv.items[i].type}'),
                trailing: Text(_signed(inv.items[i].amount),
                    style: TextStyle(fontWeight: FontWeight.w600, color: inv.items[i].amount > 0 ? Colors.red.shade700 : Colors.green.shade700)),
              ),
            ],
          ]),
        ),
      const SizedBox(height: 8),
      Text('Generated ${dateTime(inv.generatedAt)}. Entries corrected after this date appear on the next invoice.',
          style: TextStyle(color: Colors.grey.shade600, fontSize: 12)),
    ]);
  }
}

String _signed(int amount) => amount > 0 ? '+${money(amount)}' : '-${money(-amount)}';

String _householdLine(Map<String, dynamic> h) {
  final parts = <String>[
    if (h['name'] != null) '${h['name']}',
    if (h['phase_name'] != null) '${h['phase_name']}',
    if (h['street'] != null) 'Street ${h['street']}',
    if (h['house_number'] != null) 'House ${h['house_number']}${h['portion'] != null ? ' (${h['portion']})' : ''}',
  ];
  return parts.join(', ');
}

/// A4 invoice. Uses the built-in Helvetica font, so only plain ASCII text is used (no special minus sign).
Future<Uint8List> buildInvoicePdf(Invoice inv) async {
  final doc = pw.Document(title: inv.number, author: '${inv.plant['name'] ?? 'Ghauri Town Services'}');
  final plantName = '${inv.plant['name'] ?? 'Ghauri Town Services'}';
  final plantPhone = inv.plant['phone'];
  pw.Widget row(String k, String v, {bool bold = false}) => pw.Padding(
        padding: const pw.EdgeInsets.symmetric(vertical: 2),
        child: pw.Row(children: [
          pw.Expanded(child: pw.Text(k, style: pw.TextStyle(fontWeight: bold ? pw.FontWeight.bold : null))),
          pw.Text(v, style: pw.TextStyle(fontWeight: bold ? pw.FontWeight.bold : null)),
        ]),
      );
  doc.addPage(pw.MultiPage(
    pageFormat: PdfPageFormat.a4,
    margin: const pw.EdgeInsets.all(36),
    build: (_) => [
      pw.Row(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
        pw.Expanded(
          child: pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
            pw.Text(plantName, style: pw.TextStyle(fontSize: 18, fontWeight: pw.FontWeight.bold)),
            if (plantPhone != null) pw.Text('Phone: $plantPhone'),
          ]),
        ),
        pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.end, children: [
          pw.Text('INVOICE', style: pw.TextStyle(fontSize: 18, fontWeight: pw.FontWeight.bold)),
          pw.Text(inv.number),
          pw.Text(monthLabel(inv.month)),
        ]),
      ]),
      pw.SizedBox(height: 16),
      pw.Text('Bill to: ${_householdLine(inv.household)}'),
      if (inv.household['phone'] != null) pw.Text('Phone: ${inv.household['phone']}'),
      pw.SizedBox(height: 16),
      pw.TableHelper.fromTextArray(
        headers: ['Date', 'Description', 'Amount (Rs)'],
        data: [
          for (final it in inv.items) [dateShort(it.date), it.description, _signed(it.amount).replaceAll('Rs ', '')],
        ],
        headerStyle: pw.TextStyle(fontWeight: pw.FontWeight.bold),
        cellAlignments: {0: pw.Alignment.centerLeft, 1: pw.Alignment.centerLeft, 2: pw.Alignment.centerRight},
        columnWidths: {0: const pw.FixedColumnWidth(80), 1: const pw.FlexColumnWidth(), 2: const pw.FixedColumnWidth(90)},
      ),
      pw.SizedBox(height: 16),
      pw.Container(
        width: 260,
        alignment: pw.Alignment.centerRight,
        child: pw.Column(children: [
          row('Previous balance', money(inv.opening)),
          row('Tankers & charges', money(inv.charges)),
          row('Payments received', '-${money(inv.payments)}'),
          if (inv.adjustments != 0) row('Adjustments', money(inv.adjustments)),
          pw.Divider(),
          row(inv.closing >= 0 ? 'Total due' : 'Advance (credit)', money(inv.closing.abs()), bold: true),
        ]),
      ),
      pw.SizedBox(height: 24),
      pw.Text('Generated ${dateTime(inv.generatedAt)} (Pakistan time).', style: const pw.TextStyle(fontSize: 9, color: PdfColors.grey700)),
    ],
  ));
  return doc.save();
}
