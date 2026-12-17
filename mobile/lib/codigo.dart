/// Casa o código lido (QR da plaqueta, número digitado) com um bem guardado
/// no aparelho — a mesma regra que o servidor aplica ao sincronizar.
final _uuid = RegExp(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', caseSensitive: false);

String limparCodigo(String bruto) => bruto.trim();

/// Devolve o id do bem, ou null quando o código não é de nenhum bem do setor.
String? acharBem(String bruto, List<Map<String, Object?>> bens) {
  final codigo = limparCodigo(bruto);
  if (codigo.isEmpty) return null;

  // 1) QR da plaqueta: .../p/<uuid> (ou o uuid solto)
  final naUrl = RegExp(r'/p/(' + _uuid.pattern + r')', caseSensitive: false).firstMatch(codigo);
  final solto = RegExp('^${_uuid.pattern}\$', caseSensitive: false).firstMatch(codigo);
  final id = (naUrl?.group(1) ?? solto?.group(0))?.toLowerCase();
  if (id != null) {
    for (final b in bens) {
      if ((b['id'] as String).toLowerCase() == id) return b['id'] as String;
    }
    return null;
  }

  // 2) número da plaqueta, com ou sem zeros à esquerda
  final limpo = codigo.replaceAll(RegExp(r'\s+'), '').toUpperCase();
  final soDigitos = RegExp(r'^\d+$');
  String semZeros(String s) => s.replaceFirst(RegExp(r'^0+'), '');
  for (final b in bens) {
    final plaqueta = ((b['plaqueta'] as String?) ?? '').replaceAll(RegExp(r'\s+'), '').toUpperCase();
    if (plaqueta.isEmpty) continue;
    if (plaqueta == limpo) return b['id'] as String;
    if (soDigitos.hasMatch(limpo) && soDigitos.hasMatch(plaqueta) && semZeros(plaqueta) == semZeros(limpo) && semZeros(limpo).isNotEmpty) {
      return b['id'] as String;
    }
  }
  return null;
}
