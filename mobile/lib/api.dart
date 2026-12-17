import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:http/http.dart' as http;
import 'package:http_parser/http_parser.dart';

/// Falha de rede (sem sinal, servidor fora): a operação deve ser tentada de novo.
class SemConexao implements Exception {
  @override
  String toString() => 'Sem conexão com o servidor.';
}

/// O servidor respondeu recusando (4xx/5xx), com a mensagem dele.
class ErroApi implements Exception {
  ErroApi(this.status, this.mensagem);
  final int status;
  final String mensagem;
  @override
  String toString() => mensagem;
}

/// Cliente da API do Portal DCP (o mesmo back-end do painel web).
class Api {
  Api(this.baseUrl, {this.token, http.Client? cliente}) : _http = cliente ?? http.Client();

  final String baseUrl;
  String? token;
  final http.Client _http;
  static const _prazo = Duration(seconds: 30);

  Uri _uri(String rota) => Uri.parse('${baseUrl.replaceFirst(RegExp(r'/+$'), '')}/api$rota');

  Map<String, String> _cabecalhos({bool autenticado = false}) => {
        'Content-Type': 'application/json',
        if (autenticado && token != null) 'Authorization': 'Bearer $token',
      };

  Future<dynamic> _tratar(Future<http.Response> Function() chamada) async {
    http.Response r;
    try {
      r = await chamada().timeout(_prazo);
    } on SocketException {
      throw SemConexao();
    } on TimeoutException {
      throw SemConexao();
    } on http.ClientException {
      throw SemConexao();
    } on HandshakeException {
      throw SemConexao();
    }
    dynamic corpo;
    try {
      corpo = r.body.isEmpty ? null : jsonDecode(utf8.decode(r.bodyBytes));
    } catch (_) {
      corpo = null;
    }
    if (r.statusCode >= 200 && r.statusCode < 300) return corpo;
    var msg = 'Erro ${r.statusCode}';
    if (corpo is Map && corpo['message'] != null) {
      final m = corpo['message'];
      msg = m is List ? m.join(' ') : m.toString();
    }
    throw ErroApi(r.statusCode, msg);
  }

  /// Login do usuário do órgão. Devolve `{access_token, usuario}`.
  Future<Map<String, dynamic>> entrar(String email, String senha) async {
    final r = await _tratar(() => _http.post(_uri('/usuarios/login'), headers: _cabecalhos(), body: jsonEncode({'email': email, 'senha': senha})));
    return Map<String, dynamic>.from(r as Map);
  }

  /// Campanhas de inventário do órgão.
  Future<List<Map<String, dynamic>>> inventarios(String orgaoId) async {
    final r = await _tratar(() => _http.get(_uri('/orgaos/$orgaoId/patrimonio/inventarios'), headers: _cabecalhos(autenticado: true)));
    return (r as List).map((e) => Map<String, dynamic>.from(e as Map)).toList();
  }

  /// Uma campanha com os setores (cada um traz a chave de conferência).
  Future<Map<String, dynamic>> inventario(String orgaoId, String id) async {
    final r = await _tratar(() => _http.get(_uri('/orgaos/$orgaoId/patrimonio/inventarios/$id'), headers: _cabecalhos(autenticado: true)));
    return Map<String, dynamic>.from(r as Map);
  }

  /// Bens e leituras do setor, para guardar no aparelho.
  Future<Map<String, dynamic>> baixarSetor(String chave) async {
    final r = await _tratar(() => _http.get(_uri('/patrimonio-pub/inventario/$chave'), headers: _cabecalhos()));
    return Map<String, dynamic>.from(r as Map);
  }

  /// Envia uma leitura feita no aparelho. O servidor não duplica: o mesmo bem
  /// lido de novo no mesmo setor só atualiza a leitura que já existe.
  Future<Map<String, dynamic>> enviarLeitura(String chave, {required String codigo, required String origem, String? estado, String? observacao, String? lidoPor}) async {
    final r = await _tratar(() => _http.post(
          _uri('/patrimonio-pub/inventario/$chave/leitura'),
          headers: _cabecalhos(),
          body: jsonEncode({
            'codigo': codigo,
            'origem': origem,
            'estado_conservacao': ?estado,
            'observacao': ?observacao,
            'lido_por': ?lidoPor,
          }),
        ));
    return Map<String, dynamic>.from(r as Map);
  }

  /// Foto tirada na conferência, ligada à leitura já enviada.
  Future<void> enviarFoto(String chave, String leituraId, File arquivo, {String? lidoPor}) async {
    await _tratar(() async {
      final req = http.MultipartRequest('POST', _uri('/patrimonio-pub/inventario/$chave/leituras/$leituraId/foto'));
      if (lidoPor != null) req.fields['lido_por'] = lidoPor;
      final ext = arquivo.path.toLowerCase().endsWith('.png') ? 'png' : 'jpeg';
      req.files.add(await http.MultipartFile.fromPath('file', arquivo.path, contentType: MediaType('image', ext)));
      return http.Response.fromStream(await _http.send(req));
    });
  }
}
