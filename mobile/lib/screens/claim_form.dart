import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';

import '../core/api.dart';
import '../core/format.dart';
import '../core/models.dart';
import '../ui/common.dart';

/// Tell the plant about a payment. Online payments need a screenshot; the plant checks it against the
/// bank / wallet and only then is the payment added to the khata.
class ClaimFormScreen extends StatefulWidget {
  const ClaimFormScreen({super.key, this.booking});
  final Booking? booking;
  @override
  State<ClaimFormScreen> createState() => _ClaimFormScreenState();
}

class _ClaimFormScreenState extends State<ClaimFormScreen> {
  static const _maxBytes = 2 * 1024 * 1024; // matches the storage bucket limit

  final _form = GlobalKey<FormState>();
  late final _amount = TextEditingController(text: widget.booking != null ? '${widget.booking!.price}' : '');
  final _ref = TextEditingController();
  final _note = TextEditingController();
  String _method = 'online';
  Uint8List? _image;
  String _imageExt = 'jpg';
  String? _uploadedPath; // kept so a retry after a failure does not upload again
  final String _key = Api.newKey(); // one claim per screen, even if "Send" is pressed twice
  bool _busy = false;

  @override
  void dispose() {
    _amount.dispose();
    _ref.dispose();
    _note.dispose();
    super.dispose();
  }

  Future<void> _pick() async {
    try {
      // Re-encoded and downscaled by the picker: screenshots end up well under the 2 MB limit.
      final file = await ImagePicker().pickImage(source: ImageSource.gallery, maxWidth: 1280, maxHeight: 2400, imageQuality: 70);
      if (file == null) return;
      final bytes = await file.readAsBytes();
      if (bytes.length > _maxBytes) {
        toast('That image is too large. Please choose a screenshot.', error: true);
        return;
      }
      final name = file.name.toLowerCase();
      setState(() {
        _image = bytes;
        _imageExt = name.endsWith('.png') ? 'png' : (name.endsWith('.webp') ? 'webp' : 'jpg');
        _uploadedPath = null;
      });
    } on PlatformException catch (e) {
      toast('Could not open your photos: ${e.message ?? e.code}', error: true);
    }
  }

  Future<void> _submit() async {
    if (!_form.currentState!.validate()) return;
    if (_method == 'online' && _image == null) {
      toast('Please attach the payment screenshot.', error: true);
      return;
    }
    setState(() => _busy = true);
    final s = SessionScope.read(context);
    try {
      String? path;
      if (_method == 'online') {
        path = _uploadedPath ??= await s.api.uploadProof(s.profile!.household!.id, _image!, _imageExt);
      }
      await s.api.submitClaim(
        method: _method,
        amount: int.parse(_amount.text.trim()),
        transactionRef: _method == 'online' ? _ref.text : null,
        screenshotPath: path,
        bookingId: widget.booking?.id,
        note: _note.text,
        idempotencyKey: _key,
      );
      toast('Sent. The plant will check it and update your khata.');
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      toastError(e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final b = widget.booking;
    return Scaffold(
      appBar: AppBar(title: const Text('Report a payment')),
      body: Form(
        key: _form,
        child: ListView(padding: const EdgeInsets.all(16), children: [
          if (b != null) ...[
            Banner2(icon: Icons.local_shipping_outlined, color: brand, text: 'For booking No. ${b.queueNumber} on ${dateShort(b.date)} (${money(b.price)})'),
            const SizedBox(height: 16),
          ],
          SegmentedButton<String>(
            segments: const [
              ButtonSegment(value: 'online', label: Text('Online transfer'), icon: Icon(Icons.phone_android)),
              ButtonSegment(value: 'cash', label: Text('Cash'), icon: Icon(Icons.payments_outlined)),
            ],
            selected: {_method},
            onSelectionChanged: _busy ? null : (v) => setState(() => _method = v.first),
          ),
          const SizedBox(height: 16),
          TextFormField(
            controller: _amount,
            keyboardType: TextInputType.number,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly],
            decoration: const InputDecoration(labelText: 'Amount paid (Rs)'),
            validator: (v) {
              final n = int.tryParse((v ?? '').trim());
              if (n == null || n < 1) return 'Enter the amount you paid';
              if (n > 10000000) return 'Amount is too large';
              return null;
            },
          ),
          const SizedBox(height: 16),
          if (_method == 'online') ...[
            TextFormField(
              controller: _ref,
              maxLength: 64,
              decoration: const InputDecoration(labelText: 'Transaction ID (optional)', hintText: 'From your bank / JazzCash / Easypaisa receipt'),
            ),
            const SizedBox(height: 8),
            OutlinedButton.icon(
              onPressed: _busy ? null : _pick,
              icon: const Icon(Icons.image_outlined),
              label: Text(_image == null ? 'Attach payment screenshot' : 'Change screenshot'),
            ),
            if (_image != null) ...[
              const SizedBox(height: 12),
              ClipRRect(borderRadius: BorderRadius.circular(12), child: Image.memory(_image!, height: 260, fit: BoxFit.contain)),
            ],
            const SizedBox(height: 16),
          ] else ...[
            const Banner2(text: 'Use this only if you gave cash to the plant or driver and it is not showing in your khata.'),
            const SizedBox(height: 16),
          ],
          TextFormField(controller: _note, maxLength: 300, decoration: const InputDecoration(labelText: 'Note for the plant (optional)')),
          const SizedBox(height: 8),
          FilledButton(
            onPressed: _busy ? null : _submit,
            child: _busy ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5, color: Colors.white)) : const Text('Send to plant'),
          ),
          const SizedBox(height: 12),
          Text('Your khata changes only after the plant approves this payment.', textAlign: TextAlign.center, style: TextStyle(color: Colors.grey.shade600, fontSize: 13)),
        ]),
      ),
    );
  }
}
