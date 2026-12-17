import 'dart:async';
import 'dart:io';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';

import '../banco.dart';
import '../codigo.dart';
import '../main.dart';
import '../sincronizacao.dart';
import 'leitor.dart';

const estados = {'BOM': 'Bom', 'REGULAR': 'Regular', 'RUIM': 'Ruim', 'INSERVIVEL': 'Inservível'};

/// Conferência de um setor. Tudo aqui lê e grava no aparelho; a internet só é
/// usada para sincronizar.
class TelaSetor extends StatefulWidget {
  const TelaSetor({super.key, required this.amb, required this.chave});
  final Ambiente amb;
  final String chave;
  @override
  State<TelaSetor> createState() => _TelaSetorState();
}

class _TelaSetorState extends State<TelaSetor> {
  Map<String, Object?>? _setor;
  List<Map<String, Object?>> _bens = [];
  List<Map<String, Object?>> _avulsas = []; // códigos que não são de bem deste setor
  int _pendentes = 0;
  bool _sincronizando = false;
  bool _online = true;
  String _filtro = 'faltam';
  String _busca = '';
  StreamSubscription<List<ConnectivityResult>>? _rede;

  @override
  void initState() {
    super.initState();
    _recarregar();
    _rede = Connectivity().onConnectivityChanged.listen((r) {
      final online = r.any((x) => x != ConnectivityResult.none);
      final voltou = online && !_online;
      if (mounted) setState(() => _online = online);
      // a conexão voltou: sobe sozinho o que ficou na fila
      if (voltou && _pendentes > 0) _sincronizar(silencioso: true);
    });
    Connectivity().checkConnectivity().then((r) {
      if (mounted) setState(() => _online = r.any((x) => x != ConnectivityResult.none));
    });
  }

  @override
  void dispose() {
    _rede?.cancel();
    super.dispose();
  }

  Future<void> _recarregar() async {
    final b = widget.amb.banco;
    final setor = await b.setor(widget.chave);
    final bens = await b.bens(widget.chave);
    final coletas = await b.coletas(widget.chave);
    final pend = await b.totalPendentes(widget.chave);
    if (!mounted) return;
    setState(() {
      _setor = setor;
      _bens = bens;
      _avulsas = coletas.where((c) => c['bem_id'] == null && c['status'] != StatusColeta.enviada).toList();
      _pendentes = pend;
    });
  }

  bool _conferido(Map<String, Object?> b) => b['situacao'] != null || (b['coleta_id'] != null && b['coleta_status'] != StatusColeta.recusada);

  Future<void> _sincronizar({bool silencioso = false}) async {
    if (_sincronizando) return;
    setState(() => _sincronizando = true);
    ResultadoSync r;
    try {
      r = await widget.amb.sync.sincronizar(widget.chave);
    } finally {
      if (mounted) setState(() => _sincronizando = false);
    }
    await _recarregar();
    if (!mounted || (silencioso && r.semConexao)) return;
    final partes = <String>[
      if (r.enviadas > 0) '${r.enviadas} leitura(s) enviada(s)',
      if (r.recusadas > 0) '${r.recusadas} recusada(s) pelo sistema',
      if (r.semConexao) 'sem conexão: ${r.restantes} continuam guardada(s) no aparelho',
      if (!r.semConexao && r.aviso != null) r.aviso!,
    ];
    _avisar(partes.isEmpty ? 'Tudo em dia com o sistema.' : '${partes.join(' · ')}.');
  }

  void _avisar(String m) {
    if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));
  }

  Future<void> _lerPelaCamera() async {
    final codigo = await Navigator.push<String>(context, MaterialPageRoute(builder: (_) => const TelaLeitor()));
    if (codigo != null) await _tratarCodigo(codigo, 'QR');
  }

  Future<void> _digitar() async {
    final ctrl = TextEditingController();
    final codigo = await showDialog<String>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Número da plaqueta'),
        content: TextField(controller: ctrl, autofocus: true, keyboardType: TextInputType.text, onSubmitted: (v) => Navigator.pop(c, v), decoration: const InputDecoration(hintText: 'Ex.: 000482')),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c), child: const Text('Cancelar')),
          FilledButton(onPressed: () => Navigator.pop(c, ctrl.text), child: const Text('Conferir')),
        ],
      ),
    );
    if (codigo != null && codigo.trim().isNotEmpty) await _tratarCodigo(codigo, 'MANUAL');
  }

  Future<void> _tratarCodigo(String codigo, String origem) async {
    final bemId = acharBem(codigo, _bens);
    if (bemId != null) {
      await _abrirBem(_bens.firstWhere((b) => b['id'] == bemId), codigo: codigo, origem: origem);
      return;
    }
    if (!mounted) return;
    final guardar = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Não está na lista deste setor'),
        content: Text('O código "${limparCodigo(codigo)}" não é de nenhum bem baixado para este setor. Pode ser um bem de outro setor.\n\nQuer guardar a leitura? O sistema identifica o bem quando você sincronizar.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Descartar')),
          FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Guardar leitura')),
        ],
      ),
    );
    if (guardar == true) {
      await widget.amb.banco.coletar(chave: widget.chave, codigo: limparCodigo(codigo), origem: origem, lidoPor: widget.amb.sessao.nome);
      await _recarregar();
      _avisar('Leitura guardada no aparelho.');
    }
  }

  Future<void> _abrirBem(Map<String, Object?> bem, {String? codigo, String origem = 'MANUAL'}) async {
    final r = await showModalBottomSheet<_Conferencia>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => _FolhaBem(bem: bem),
    );
    if (r == null) return;
    if (r.desfazer) {
      if (bem['coleta_id'] != null) await widget.amb.banco.desfazerColeta(bem['coleta_id'] as int);
    } else {
      await widget.amb.banco.coletar(
        chave: widget.chave,
        codigo: codigo ?? (bem['id'] as String),
        bemId: bem['id'] as String,
        origem: origem,
        estado: r.estado,
        observacao: r.observacao,
        fotoCaminho: r.foto,
        lidoPor: widget.amb.sessao.nome,
      );
    }
    await _recarregar();
    if (!r.desfazer) {
      _avisar(_online ? 'Conferido. Enviando ao sistema…' : 'Conferido e guardado no aparelho (sem conexão).');
      if (_online) _sincronizar(silencioso: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final total = _bens.length;
    final conferidos = _bens.where(_conferido).length;
    final busca = _busca.trim().toLowerCase();
    final lista = _bens.where((b) {
      if (_filtro == 'faltam' && _conferido(b)) return false;
      if (_filtro == 'conferidos' && !_conferido(b)) return false;
      if (busca.isEmpty) return true;
      return '${b['plaqueta'] ?? ''} ${b['descricao']} ${b['marca'] ?? ''} ${b['modelo'] ?? ''}'.toLowerCase().contains(busca);
    }).toList();

    return Scaffold(
      appBar: AppBar(
        title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('${_setor?['setor_nome'] ?? ''}', style: const TextStyle(fontSize: 18)),
          Text('${_setor?['inventario_nome'] ?? ''}', style: const TextStyle(fontSize: 12, color: Colors.white70)),
        ]),
        actions: [
          IconButton(tooltip: 'Digitar a plaqueta', onPressed: _digitar, icon: const Icon(Icons.keyboard)),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(onPressed: _lerPelaCamera, icon: const Icon(Icons.qr_code_scanner), label: const Text('Ler plaqueta')),
      body: Column(
        children: [
          // Situação da sincronização: sempre visível
          Material(
            color: _pendentes > 0 ? const Color(0xFFFFF4D6) : const Color(0xFFE6F7F1),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 10, 8, 10),
              child: Row(children: [
                Icon(_online ? Icons.cloud_done_outlined : Icons.cloud_off_outlined, color: _online ? const Color(0xFF12805F) : const Color(0xFF8A5A00)),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    _pendentes > 0
                        ? '$_pendentes leitura(s) guardada(s) no aparelho, aguardando envio${_online ? '' : ' (sem conexão)'}'
                        : _online
                            ? 'Tudo enviado ao sistema'
                            : 'Sem conexão: pode conferir, fica guardado no aparelho',
                  ),
                ),
                _sincronizando
                    ? const Padding(padding: EdgeInsets.all(12), child: SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2.5)))
                    : TextButton(onPressed: _sincronizar, child: const Text('Sincronizar')),
              ]),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('$conferidos de $total bens conferidos', style: const TextStyle(fontWeight: FontWeight.w600)),
              const SizedBox(height: 6),
              LinearProgressIndicator(value: total == 0 ? 0 : conferidos / total, color: verde, minHeight: 6),
              const SizedBox(height: 10),
              SegmentedButton<String>(
                segments: [
                  ButtonSegment(value: 'faltam', label: Text('Faltam (${total - conferidos})')),
                  ButtonSegment(value: 'conferidos', label: Text('Conferidos ($conferidos)')),
                  const ButtonSegment(value: 'todos', label: Text('Todos')),
                ],
                selected: {_filtro},
                showSelectedIcon: false,
                onSelectionChanged: (s) => setState(() => _filtro = s.first),
              ),
              const SizedBox(height: 10),
              TextField(
                onChanged: (v) => setState(() => _busca = v),
                decoration: const InputDecoration(prefixIcon: Icon(Icons.search), hintText: 'Buscar por plaqueta ou descrição', isDense: true),
              ),
            ]),
          ),
          Expanded(
            child: ListView(
              padding: const EdgeInsets.fromLTRB(8, 4, 8, 96),
              children: [
                if (_avulsas.isNotEmpty && _filtro != 'faltam')
                  for (final c in _avulsas)
                    Card(
                      color: c['status'] == StatusColeta.recusada ? const Color(0xFFFDECEC) : null,
                      child: ListTile(
                        leading: const Icon(Icons.help_outline),
                        title: Text('Código ${c['codigo']}'),
                        subtitle: Text(c['status'] == StatusColeta.recusada ? 'Recusado: ${c['erro'] ?? ''}' : 'Fora da lista deste setor · aguardando envio'),
                        trailing: IconButton(
                          tooltip: 'Descartar',
                          icon: const Icon(Icons.delete_outline),
                          onPressed: () async {
                            await widget.amb.banco.desfazerColeta(c['id'] as int);
                            _recarregar();
                          },
                        ),
                      ),
                    ),
                if (lista.isEmpty)
                  Padding(
                    padding: const EdgeInsets.all(32),
                    child: Text(
                      total == 0
                          ? 'Este setor não tem bens cadastrados.'
                          : _filtro == 'faltam' && busca.isEmpty
                              ? 'Todos os bens deste setor foram conferidos.'
                              : 'Nenhum bem encontrado.',
                      textAlign: TextAlign.center,
                    ),
                  ),
                for (final b in lista) _linha(b),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _linha(Map<String, Object?> b) {
    final ok = _conferido(b);
    final aguardando = b['coleta_status'] == StatusColeta.pendente;
    final recusada = b['coleta_status'] == StatusColeta.recusada;
    final estado = (b['coleta_estado'] ?? b['estado_conservacao']) as String?;
    final detalhe = [
      if ((b['marca'] as String?)?.isNotEmpty ?? false) b['marca'],
      if ((b['modelo'] as String?)?.isNotEmpty ?? false) b['modelo'],
      if (estado != null) estados[estado] ?? estado,
    ].join(' · ');
    return Card(
      child: ListTile(
        leading: Icon(
          recusada
              ? Icons.error_outline
              : ok
                  ? Icons.check_circle
                  : Icons.radio_button_unchecked,
          color: recusada
              ? Colors.red
              : ok
                  ? verde
                  : Colors.grey,
        ),
        title: Text('${b['descricao']}'),
        subtitle: Text([
          'Plaqueta ${b['plaqueta'] ?? 'sem número'}',
          if (detalhe.isNotEmpty) detalhe,
          if (aguardando) 'Guardado no aparelho, aguardando envio',
          if (recusada) 'Recusado pelo sistema: ${b['coleta_erro'] ?? ''}',
        ].join('\n')),
        isThreeLine: aguardando || recusada || detalhe.isNotEmpty,
        trailing: aguardando ? const Icon(Icons.cloud_upload_outlined, color: Color(0xFF8A5A00)) : null,
        onTap: () => _abrirBem(b),
      ),
    );
  }
}

class _Conferencia {
  _Conferencia({this.estado, this.observacao, this.foto, this.desfazer = false});
  final String? estado;
  final String? observacao;
  final String? foto;
  final bool desfazer;
}

/// Folha de conferência de um bem: estado de conservação, observação e foto.
class _FolhaBem extends StatefulWidget {
  const _FolhaBem({required this.bem});
  final Map<String, Object?> bem;
  @override
  State<_FolhaBem> createState() => _FolhaBemState();
}

class _FolhaBemState extends State<_FolhaBem> {
  late String? _estado = (widget.bem['coleta_estado'] ?? widget.bem['estado_conservacao']) as String?;
  late final _obs = TextEditingController(text: (widget.bem['coleta_observacao'] as String?) ?? '');
  late String? _foto = widget.bem['coleta_foto'] as String?;

  @override
  void dispose() {
    _obs.dispose();
    super.dispose();
  }

  Future<void> _fotografar() async {
    final x = await ImagePicker().pickImage(source: ImageSource.camera, maxWidth: 1600, imageQuality: 80);
    if (x == null) return;
    // copia para a pasta do app: a foto precisa existir até ser enviada
    final pasta = await getApplicationDocumentsDirectory();
    final destino = p.join(pasta.path, 'foto-${DateTime.now().millisecondsSinceEpoch}${p.extension(x.path).isEmpty ? '.jpg' : p.extension(x.path)}');
    await File(x.path).copy(destino);
    if (mounted) setState(() => _foto = destino);
  }

  @override
  Widget build(BuildContext context) {
    final b = widget.bem;
    final podeDesfazer = b['coleta_status'] == StatusColeta.pendente || b['coleta_status'] == StatusColeta.recusada;
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 20, 20, 20 + MediaQuery.of(context).viewInsets.bottom),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('${b['descricao']}', style: Theme.of(context).textTheme.titleLarge),
            const SizedBox(height: 4),
            Text('Plaqueta ${b['plaqueta'] ?? 'sem número'}${b['categoria'] != null ? ' · ${b['categoria']}' : ''}'),
            const SizedBox(height: 18),
            const Text('Estado de conservação', style: TextStyle(fontWeight: FontWeight.w600)),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                for (final e in estados.entries)
                  ChoiceChip(label: Text(e.value), selected: _estado == e.key, onSelected: (_) => setState(() => _estado = e.key)),
              ],
            ),
            const SizedBox(height: 18),
            TextField(controller: _obs, maxLines: 2, decoration: const InputDecoration(labelText: 'Observação (opcional)')),
            const SizedBox(height: 14),
            if (_foto != null && File(_foto!).existsSync())
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: ClipRRect(borderRadius: BorderRadius.circular(8), child: Image.file(File(_foto!), height: 150, fit: BoxFit.cover)),
              ),
            OutlinedButton.icon(onPressed: _fotografar, icon: const Icon(Icons.photo_camera_outlined), label: Text(_foto == null ? 'Tirar foto (opcional)' : 'Trocar a foto')),
            const SizedBox(height: 18),
            FilledButton.icon(
              onPressed: () => Navigator.pop(context, _Conferencia(estado: _estado, observacao: _obs.text, foto: _foto)),
              style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(52)),
              icon: const Icon(Icons.check),
              label: const Text('Confirmar que está no setor'),
            ),
            if (podeDesfazer)
              TextButton(onPressed: () => Navigator.pop(context, _Conferencia(desfazer: true)), child: const Text('Desfazer esta conferência')),
          ],
        ),
      ),
    );
  }
}
