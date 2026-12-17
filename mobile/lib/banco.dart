import 'package:path/path.dart' as p;
import 'package:sqflite/sqflite.dart';

/// Situação de uma coleta feita no aparelho.
class StatusColeta {
  static const pendente = 'PENDENTE'; // ainda não chegou ao servidor
  static const enviada = 'ENVIADA'; // servidor confirmou
  static const recusada = 'RECUSADA'; // servidor recusou (não adianta reenviar)
}

/// Banco local (SQLite): o que foi baixado para conferir sem internet e a fila
/// do que foi coletado e ainda precisa subir.
class Banco {
  Banco(this.db);
  final Database db;

  static Future<Banco> abrir({String? caminho, DatabaseFactory? fabrica}) async {
    final f = fabrica ?? databaseFactory;
    final arquivo = caminho ?? p.join(await f.getDatabasesPath(), 'dcp_inventario.db');
    final db = await f.openDatabase(
      arquivo,
      options: OpenDatabaseOptions(
        version: 1,
        onCreate: (db, _) async {
          await db.execute('''
            CREATE TABLE setores (
              chave TEXT PRIMARY KEY,
              inventario_id TEXT NOT NULL,
              inventario_nome TEXT NOT NULL,
              setor_nome TEXT NOT NULL,
              status TEXT,
              baixado_em TEXT NOT NULL
            )''');
          await db.execute('''
            CREATE TABLE bens (
              id TEXT NOT NULL,
              chave TEXT NOT NULL,
              plaqueta TEXT,
              descricao TEXT NOT NULL,
              categoria TEXT,
              marca TEXT,
              modelo TEXT,
              estado_conservacao TEXT,
              situacao TEXT,
              PRIMARY KEY (id, chave)
            )''');
          await db.execute('''
            CREATE TABLE coletas (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              chave TEXT NOT NULL,
              codigo TEXT NOT NULL,
              bem_id TEXT,
              origem TEXT NOT NULL,
              estado_conservacao TEXT,
              observacao TEXT,
              foto_caminho TEXT,
              lido_por TEXT,
              criado_em TEXT NOT NULL,
              status TEXT NOT NULL,
              leitura_id TEXT,
              foto_enviada INTEGER NOT NULL DEFAULT 0,
              situacao_servidor TEXT,
              erro TEXT
            )''');
          await db.execute('CREATE INDEX coletas_chave ON coletas (chave, status)');
        },
      ),
    );
    return Banco(db);
  }

  // ── Setores baixados ───────────────────────────────────────────────

  /// Guarda (ou atualiza) o setor e os bens dele, como vieram do servidor.
  /// As coletas ainda não enviadas ficam intocadas.
  Future<void> guardarSetor(String chave, Map<String, dynamic> dados) async {
    final inv = Map<String, dynamic>.from(dados['inventario'] as Map);
    final setor = Map<String, dynamic>.from(dados['setor'] as Map);
    final bens = (dados['bens'] as List? ?? const []);
    await db.transaction((t) async {
      await t.insert(
        'setores',
        {
          'chave': chave,
          'inventario_id': inv['id'],
          'inventario_nome': inv['nome'] ?? 'Inventário',
          'setor_nome': setor['nome'] ?? 'Setor',
          'status': setor['status'],
          'baixado_em': DateTime.now().toIso8601String(),
        },
        conflictAlgorithm: ConflictAlgorithm.replace,
      );
      await t.delete('bens', where: 'chave = ?', whereArgs: [chave]);
      final lote = t.batch();
      for (final b in bens) {
        final m = Map<String, dynamic>.from(b as Map);
        lote.insert('bens', {
          'id': m['id'],
          'chave': chave,
          'plaqueta': m['plaqueta'],
          'descricao': m['descricao'] ?? '',
          'categoria': m['categoria'],
          'marca': m['marca'],
          'modelo': m['modelo'],
          'estado_conservacao': m['estado_conservacao'],
          'situacao': m['situacao'],
        });
      }
      await lote.commit(noResult: true);
    });
  }

  Future<List<Map<String, Object?>>> setores() => db.rawQuery('''
        SELECT s.*,
               (SELECT COUNT(*) FROM bens b WHERE b.chave = s.chave) AS total,
               (SELECT COUNT(*) FROM bens b WHERE b.chave = s.chave AND (b.situacao IS NOT NULL
                  OR EXISTS (SELECT 1 FROM coletas c WHERE c.chave = s.chave AND c.bem_id = b.id AND c.status <> 'RECUSADA'))) AS conferidos,
               (SELECT COUNT(*) FROM coletas c WHERE c.chave = s.chave AND c.status = 'PENDENTE') AS pendentes
          FROM setores s ORDER BY s.inventario_nome, s.setor_nome''');

  Future<Map<String, Object?>?> setor(String chave) async {
    final l = await db.query('setores', where: 'chave = ?', whereArgs: [chave]);
    return l.isEmpty ? null : l.first;
  }

  Future<void> removerSetor(String chave) async {
    await db.transaction((t) async {
      await t.delete('coletas', where: 'chave = ?', whereArgs: [chave]);
      await t.delete('bens', where: 'chave = ?', whereArgs: [chave]);
      await t.delete('setores', where: 'chave = ?', whereArgs: [chave]);
    });
  }

  /// Bens do setor, com a coleta local mais recente de cada um (se houver).
  Future<List<Map<String, Object?>>> bens(String chave) => db.rawQuery('''
        SELECT b.*, c.id AS coleta_id, c.status AS coleta_status, c.estado_conservacao AS coleta_estado,
               c.observacao AS coleta_observacao, c.foto_caminho AS coleta_foto, c.erro AS coleta_erro
          FROM bens b
          LEFT JOIN coletas c ON c.id = (SELECT MAX(x.id) FROM coletas x WHERE x.chave = b.chave AND x.bem_id = b.id)
         WHERE b.chave = ?
         ORDER BY b.plaqueta, b.descricao''', [chave]);

  // ── Coletas (o que foi lido no aparelho) ───────────────────────────

  /// Registra a leitura no aparelho. Bem já coletado e ainda não enviado é
  /// atualizado, não duplicado.
  Future<int> coletar({
    required String chave,
    required String codigo,
    String? bemId,
    required String origem,
    String? estado,
    String? observacao,
    String? fotoCaminho,
    String? lidoPor,
  }) async {
    final dados = <String, Object?>{
      'chave': chave,
      'codigo': codigo,
      'bem_id': bemId,
      'origem': origem,
      'estado_conservacao': estado,
      'observacao': (observacao ?? '').trim().isEmpty ? null : observacao!.trim(),
      'foto_caminho': fotoCaminho,
      'lido_por': lidoPor,
      'criado_em': DateTime.now().toIso8601String(),
      'status': StatusColeta.pendente,
      'leitura_id': null,
      'foto_enviada': 0,
      'situacao_servidor': null,
      'erro': null,
    };
    final ja = await db.query(
      'coletas',
      where: bemId != null ? 'chave = ? AND bem_id = ? AND status = ?' : 'chave = ? AND bem_id IS NULL AND codigo = ? AND status = ?',
      whereArgs: [chave, bemId ?? codigo, StatusColeta.pendente],
      limit: 1,
    );
    if (ja.isNotEmpty) {
      final id = ja.first['id'] as int;
      dados['foto_caminho'] = fotoCaminho ?? ja.first['foto_caminho'];
      await db.update('coletas', dados, where: 'id = ?', whereArgs: [id]);
      return id;
    }
    return db.insert('coletas', dados);
  }

  Future<List<Map<String, Object?>>> coletas(String chave, {String? status}) => db.query(
        'coletas',
        where: status == null ? 'chave = ?' : 'chave = ? AND status = ?',
        whereArgs: status == null ? [chave] : [chave, status],
        orderBy: 'id',
      );

  Future<int> totalPendentes([String? chave]) async {
    final r = await db.rawQuery(
      'SELECT COUNT(*) AS n FROM coletas WHERE status = ?${chave != null ? ' AND chave = ?' : ''}',
      [StatusColeta.pendente, ?chave],
    );
    return (r.first['n'] as int?) ?? 0;
  }

  Future<void> marcarLeituraEnviada(int id, {required String? leituraId, required String? situacao}) =>
      db.update('coletas', {'leitura_id': leituraId, 'situacao_servidor': situacao, 'erro': null}, where: 'id = ?', whereArgs: [id]);

  Future<void> concluir(int id) => db.update('coletas', {'status': StatusColeta.enviada, 'foto_enviada': 1, 'erro': null}, where: 'id = ?', whereArgs: [id]);

  Future<void> recusar(int id, String motivo) => db.update('coletas', {'status': StatusColeta.recusada, 'erro': motivo}, where: 'id = ?', whereArgs: [id]);

  Future<void> anotarErro(int id, String motivo) => db.update('coletas', {'erro': motivo}, where: 'id = ?', whereArgs: [id]);

  Future<void> desfazerColeta(int id) => db.delete('coletas', where: 'id = ? AND status <> ?', whereArgs: [id, StatusColeta.enviada]);
}
