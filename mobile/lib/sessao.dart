import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Quem está usando o app. Fica no armazenamento seguro do aparelho
/// (Keystore no Android, Keychain no iOS), então o app abre sem internet.
class Sessao {
  Sessao({required this.servidor, required this.token, required this.orgaoId, required this.nome, required this.orgaoNome});
  final String servidor;
  final String token;
  final String orgaoId;
  final String nome;
  final String orgaoNome;

  static const servidorPadrao = 'https://www.portaldcp.com.br';
  static const _cofre = FlutterSecureStorage();

  static Future<Sessao?> carregar() async {
    final m = await _cofre.readAll();
    if ((m['token'] ?? '').isEmpty || (m['orgao_id'] ?? '').isEmpty) return null;
    return Sessao(servidor: m['servidor'] ?? servidorPadrao, token: m['token']!, orgaoId: m['orgao_id']!, nome: m['nome'] ?? '', orgaoNome: m['orgao_nome'] ?? '');
  }

  static Future<String> ultimoServidor() async => await _cofre.read(key: 'servidor') ?? servidorPadrao;

  Future<void> salvar() async {
    await _cofre.write(key: 'servidor', value: servidor);
    await _cofre.write(key: 'token', value: token);
    await _cofre.write(key: 'orgao_id', value: orgaoId);
    await _cofre.write(key: 'nome', value: nome);
    await _cofre.write(key: 'orgao_nome', value: orgaoNome);
  }

  /// Sai da conta. O endereço do servidor fica, para o próximo login.
  static Future<void> sair() async {
    for (final k in ['token', 'orgao_id', 'nome', 'orgao_nome']) {
      await _cofre.delete(key: k);
    }
  }
}
