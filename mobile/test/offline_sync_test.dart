import 'dart:convert';
import 'dart:io';

import 'package:dcp_inventario/api.dart';
import 'package:dcp_inventario/banco.dart';
import 'package:dcp_inventario/codigo.dart';
import 'package:dcp_inventario/sincronizacao.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

const chave = 'a1b2c3d4a1b2c3d4a1b2c3d4a1b2c3d4a1b2c3d4a1b2c3d4a1b2c3d4a1b2c3d4';
const mesa = '11111111-1111-4111-8111-111111111111';
const cadeira = '22222222-2222-4222-8222-222222222222';

/// Servidor de mentira: guarda as leituras como o back-end (uma por bem no
/// setor) e pode ser "desligado" para simular falta de sinal.
class ServidorFalso {
  bool noAr = true;
  bool falharFoto = false;
  final leituras = <String, Map<String, dynamic>>{}; // por código
  final fotos = <String>[];
  int chamadasLeitura = 0;

  Map<String, dynamic> setor() => {
        'inventario': {'id': 'inv1', 'nome': 'Inventário 2026', 'ano': 2026, 'status': 'ABERTO'},
        'setor': {'id': 's1', 'nome': 'Almoxarifado', 'status': 'EM_ANDAMENTO'},
        'bens': [
          {'id': mesa, 'plaqueta': '000482', 'descricao': 'Mesa de escritório', 'situacao': leituras.containsKey(mesa) ? 'ENCONTRADO' : null},
          {'id': cadeira, 'plaqueta': '000483', 'descricao': 'Cadeira giratória', 'situacao': leituras.containsKey(cadeira) ? 'ENCONTRADO' : null},
        ],
      };

  http.Client cliente() => MockClient((req) async {
        if (!noAr) throw const SocketException('sem sinal');
        final rota = req.url.path;
        if (req.method == 'GET' && rota.endsWith('/inventario/$chave')) return _json(setor());
        if (req.method == 'POST' && rota.endsWith('/leitura')) {
          chamadasLeitura++;
          final corpo = jsonDecode(req.body) as Map<String, dynamic>;
          final codigo = corpo['codigo'] as String;
          if (codigo == 'ETIQUETA-DE-ROUPA') return _json({'ignorada': true, 'situacao': null, 'leitura': null});
          if (codigo == 'SETOR-FECHADO') return _json({'message': 'A conferência deste setor já foi finalizada'}, 400);
          final repetida = leituras.containsKey(codigo);
          leituras[codigo] = corpo;
          return _json({'repetida': repetida, 'situacao': 'ENCONTRADO', 'leitura': {'id': 'L-$codigo'}}, 201);
        }
        if (req.method == 'POST' && rota.endsWith('/foto')) {
          if (falharFoto) throw const SocketException('caiu no meio');
          fotos.add(rota);
          return _json({'ok': true}, 201);
        }
        return _json({'message': 'rota desconhecida'}, 404);
      });

  http.Response _json(Object corpo, [int status = 200]) => http.Response.bytes(utf8.encode(jsonEncode(corpo)), status, headers: {'content-type': 'application/json'});
}

void main() {
  sqfliteFfiInit();
  late Banco banco;
  late ServidorFalso servidor;
  late Sincronizador sync;
  late Api api;

  setUp(() async {
    banco = await Banco.abrir(caminho: inMemoryDatabasePath, fabrica: databaseFactoryFfi);
    servidor = ServidorFalso();
    api = Api('https://exemplo.test', cliente: servidor.cliente());
    sync = Sincronizador(api, banco);
    await banco.guardarSetor(chave, await api.baixarSetor(chave));
  });
  tearDown(() => banco.db.close());

  test('o código lido casa com o bem guardado no aparelho', () async {
    final bens = await banco.bens(chave);
    expect(acharBem('https://www.portaldcp.com.br/p/$mesa', bens), mesa);
    expect(acharBem(mesa.toUpperCase(), bens), mesa);
    expect(acharBem('000483', bens), cadeira);
    expect(acharBem(' 483 ', bens), cadeira); // sem os zeros à esquerda
    expect(acharBem('999', bens), isNull);
    expect(acharBem('', bens), isNull);
  });

  test('sem conexão: a leitura fica no aparelho e sobe quando o sinal volta, sem duplicar', () async {
    servidor.noAr = false;
    await banco.coletar(chave: chave, codigo: mesa, bemId: mesa, origem: 'QR', estado: 'BOM', lidoPor: 'Ana');
    // conferiu de novo o mesmo bem ainda offline: atualiza a mesma coleta
    await banco.coletar(chave: chave, codigo: mesa, bemId: mesa, origem: 'QR', estado: 'REGULAR', observacao: 'tampo riscado', lidoPor: 'Ana');
    expect(await banco.totalPendentes(chave), 1);

    final offline = await sync.sincronizar(chave);
    expect(offline.semConexao, isTrue);
    expect(offline.enviadas, 0);
    expect(offline.restantes, 1);
    expect(servidor.leituras, isEmpty);
    // a lista continua disponível no aparelho, com o bem marcado como conferido
    final guardados = await banco.setores();
    expect(guardados.single['conferidos'], 1);
    expect(guardados.single['pendentes'], 1);

    servidor.noAr = true;
    final online = await sync.sincronizar(chave);
    expect(online.semConexao, isFalse);
    expect(online.enviadas, 1);
    expect(online.restantes, 0);
    expect(servidor.leituras[mesa], containsPair('estado_conservacao', 'REGULAR'));
    expect(servidor.leituras[mesa], containsPair('observacao', 'tampo riscado'));

    // sincronizar de novo não reenvia nada
    final chamadas = servidor.chamadasLeitura;
    await sync.sincronizar(chave);
    expect(servidor.chamadasLeitura, chamadas);
    // e a situação do servidor voltou para o aparelho
    final bens = await banco.bens(chave);
    expect(bens.firstWhere((b) => b['id'] == mesa)['situacao'], 'ENCONTRADO');
  });

  test('conexão cai entre a leitura e a foto: retoma só a foto, sem repetir a leitura', () async {
    final foto = File('${Directory.systemTemp.path}/dcp-teste-${DateTime.now().microsecondsSinceEpoch}.jpg')..writeAsBytesSync([0xFF, 0xD8, 0xFF, 0xD9]);
    addTearDown(() => foto.deleteSync());
    await banco.coletar(chave: chave, codigo: cadeira, bemId: cadeira, origem: 'QR', fotoCaminho: foto.path);

    servidor.falharFoto = true;
    final r1 = await sync.sincronizar(chave);
    expect(r1.semConexao, isTrue);
    expect(r1.restantes, 1);
    expect(servidor.chamadasLeitura, 1);

    servidor.falharFoto = false;
    final r2 = await sync.sincronizar(chave);
    expect(r2.enviadas, 1);
    expect(r2.restantes, 0);
    expect(servidor.chamadasLeitura, 1); // a leitura não foi mandada de novo
    expect(servidor.fotos.single, contains('/leituras/L-$cadeira/foto'));
  });

  test('o que o servidor recusa sai da fila com o motivo, e o resto segue', () async {
    await banco.coletar(chave: chave, codigo: 'ETIQUETA-DE-ROUPA', origem: 'QR');
    await banco.coletar(chave: chave, codigo: 'SETOR-FECHADO', origem: 'MANUAL');
    await banco.coletar(chave: chave, codigo: mesa, bemId: mesa, origem: 'QR');

    final r = await sync.sincronizar(chave);
    expect(r.recusadas, 2);
    expect(r.enviadas, 1);
    expect(r.restantes, 0);
    final recusadas = await banco.coletas(chave, status: StatusColeta.recusada);
    expect(recusadas.map((c) => c['erro']), contains('A conferência deste setor já foi finalizada'));
  });

  test('baixar o setor de novo não apaga o que ainda não foi enviado', () async {
    servidor.noAr = false;
    await banco.coletar(chave: chave, codigo: mesa, bemId: mesa, origem: 'QR');
    servidor.noAr = true;
    await banco.guardarSetor(chave, await api.baixarSetor(chave));
    expect(await banco.totalPendentes(chave), 1);
  });
}
