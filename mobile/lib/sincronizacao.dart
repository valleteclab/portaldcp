import 'dart:io';

import 'api.dart';
import 'banco.dart';

class ResultadoSync {
  int enviadas = 0;
  int recusadas = 0;
  int restantes = 0;
  bool semConexao = false;
  String? aviso;
}

/// Sobe para o servidor o que foi coletado no aparelho e traz de volta a
/// situação atualizada do setor.
///
/// Cada coleta é enviada em dois passos (leitura, depois a foto) e só sai da
/// fila quando os dois foram confirmados. Se a conexão cair no meio, o que
/// faltou continua pendente e a próxima sincronização retoma do ponto certo:
/// reenviar a mesma leitura não duplica nada no servidor.
class Sincronizador {
  Sincronizador(this.api, this.banco);
  final Api api;
  final Banco banco;
  bool _rodando = false;
  bool get rodando => _rodando;

  Future<ResultadoSync> sincronizar(String chave) async {
    final r = ResultadoSync();
    if (_rodando) {
      r.restantes = await banco.totalPendentes(chave);
      return r;
    }
    _rodando = true;
    try {
      final fila = await banco.coletas(chave, status: StatusColeta.pendente);
      for (final c in fila) {
        final id = c['id'] as int;
        try {
          var leituraId = c['leitura_id'] as String?;
          if (leituraId == null) {
            final resp = await api.enviarLeitura(
              chave,
              codigo: c['codigo'] as String,
              origem: c['origem'] as String,
              estado: c['estado_conservacao'] as String?,
              observacao: c['observacao'] as String?,
              lidoPor: c['lido_por'] as String?,
            );
            final leitura = resp['leitura'];
            leituraId = leitura is Map ? leitura['id'] as String? : null;
            if (resp['ignorada'] == true || leituraId == null) {
              await banco.recusar(id, 'O servidor não reconheceu este código como bem do órgão.');
              r.recusadas++;
              continue;
            }
            await banco.marcarLeituraEnviada(id, leituraId: leituraId, situacao: resp['situacao'] as String?);
          }
          final foto = c['foto_caminho'] as String?;
          if (foto != null && (c['foto_enviada'] as int? ?? 0) == 0) {
            final arquivo = File(foto);
            if (await arquivo.exists()) {
              await api.enviarFoto(chave, leituraId, arquivo, lidoPor: c['lido_por'] as String?);
            }
          }
          await banco.concluir(id);
          r.enviadas++;
        } on SemConexao {
          r.semConexao = true;
          break; // o resto fica na fila para a próxima tentativa
        } on ErroApi catch (e) {
          if (e.status >= 500 || e.status == 429) {
            // servidor ocupado: continua pendente, tenta na próxima
            await banco.anotarErro(id, e.mensagem);
            r.aviso = e.mensagem;
            break;
          }
          await banco.recusar(id, e.mensagem);
          r.recusadas++;
        }
      }
      if (!r.semConexao) {
        try {
          await banco.guardarSetor(chave, await api.baixarSetor(chave));
        } on SemConexao {
          r.semConexao = true;
        } on ErroApi catch (e) {
          r.aviso ??= e.mensagem;
        }
      }
      r.restantes = await banco.totalPendentes(chave);
      return r;
    } finally {
      _rodando = false;
    }
  }
}
