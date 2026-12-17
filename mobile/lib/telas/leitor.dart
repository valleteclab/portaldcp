import 'package:material_ui/material_ui.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

/// Câmera lendo o QR Code ou o código de barras da plaqueta. Devolve o texto lido.
class TelaLeitor extends StatefulWidget {
  const TelaLeitor({super.key});
  @override
  State<TelaLeitor> createState() => _TelaLeitorState();
}

class _TelaLeitorState extends State<TelaLeitor> {
  bool _lido = false;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Aponte para a plaqueta')),
      body: MobileScanner(
        onDetect: (captura) {
          if (_lido) return;
          final valor = captura.barcodes.map((b) => b.rawValue).firstWhere((v) => v != null && v.trim().isNotEmpty, orElse: () => null);
          if (valor == null) return;
          _lido = true;
          Navigator.pop(context, valor);
        },
      ),
    );
  }
}
