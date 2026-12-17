import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../main.dart';
import 'baixar.dart';
import 'setor.dart';

/// Tela inicial: os setores já guardados no aparelho. Abre sem internet.
class TelaInicio extends StatefulWidget {
  const TelaInicio({super.key, required this.amb, required this.aoSair});
  final Ambiente amb;
  final Future<void> Function() aoSair;
  @override
  State<TelaInicio> createState() => _TelaInicioState();
}

class _TelaInicioState extends State<TelaInicio> {
  List<Map<String, Object?>> _setores = [];
  bool _carregando = true;

  @override
  void initState() {
    super.initState();
    _recarregar();
  }

  Future<void> _recarregar() async {
    final l = await widget.amb.banco.setores();
    if (mounted) {
      setState(() {
        _setores = l;
        _carregando = false;
      });
    }
  }

  Future<void> _sair() async {
    final pendentes = await widget.amb.banco.totalPendentes();
    if (!mounted) return;
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Sair da conta?'),
        content: Text(pendentes > 0
            ? 'Há $pendentes leitura(s) ainda não enviada(s). Elas continuam guardadas neste aparelho e sobem quando você entrar de novo e sincronizar.'
            : 'Os setores baixados continuam guardados neste aparelho.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Cancelar')),
          FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Sair')),
        ],
      ),
    );
    if (ok == true) await widget.aoSair();
  }

  Future<void> _remover(Map<String, Object?> s) async {
    final pendentes = (s['pendentes'] as int?) ?? 0;
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text('Remover "${s['setor_nome']}" deste aparelho?'),
        content: Text(pendentes > 0
            ? 'Atenção: $pendentes leitura(s) deste setor ainda não foram enviadas e serão perdidas. Sincronize antes de remover.'
            : 'O que já foi enviado continua no sistema. Você pode baixar o setor de novo quando quiser.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Cancelar')),
          FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Remover')),
        ],
      ),
    );
    if (ok == true) {
      await widget.amb.banco.removerSetor(s['chave'] as String);
      _recarregar();
    }
  }

  @override
  Widget build(BuildContext context) {
    final amb = widget.amb;
    return Scaffold(
      appBar: AppBar(
        title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('Meus setores', style: TextStyle(fontSize: 18)),
          if (amb.sessao.orgaoNome.isNotEmpty) Text(amb.sessao.orgaoNome, style: const TextStyle(fontSize: 12, color: Colors.white70)),
        ]),
        actions: [IconButton(tooltip: 'Sair', onPressed: _sair, icon: const Icon(Icons.logout))],
      ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () async {
          try {
            await Navigator.push(context, MaterialPageRoute(builder: (_) => TelaBaixar(amb: amb)));
          } on ErroApi {
            // tratado na própria tela
          }
          _recarregar();
        },
        icon: const Icon(Icons.download),
        label: const Text('Baixar setor'),
      ),
      body: _carregando
          ? const Center(child: CircularProgressIndicator())
          : _setores.isEmpty
              ? const Padding(
                  padding: EdgeInsets.all(32),
                  child: Center(
                    child: Text(
                      'Nenhum setor neste aparelho.\n\nCom internet, toque em "Baixar setor" para guardar os bens aqui. Depois a conferência funciona sem conexão.',
                      textAlign: TextAlign.center,
                    ),
                  ),
                )
              : ListView.separated(
                  padding: const EdgeInsets.fromLTRB(12, 12, 12, 96),
                  itemCount: _setores.length,
                  separatorBuilder: (_, _) => const SizedBox(height: 8),
                  itemBuilder: (_, i) {
                    final s = _setores[i];
                    final total = (s['total'] as int?) ?? 0;
                    final conferidos = (s['conferidos'] as int?) ?? 0;
                    final pendentes = (s['pendentes'] as int?) ?? 0;
                    return Card(
                      child: ListTile(
                        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                        title: Text(s['setor_nome'] as String, style: const TextStyle(fontWeight: FontWeight.w600)),
                        subtitle: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(s['inventario_nome'] as String),
                          const SizedBox(height: 6),
                          LinearProgressIndicator(value: total == 0 ? 0 : conferidos / total, color: verde),
                          const SizedBox(height: 4),
                          Text('$conferidos de $total bens conferidos${pendentes > 0 ? ' · $pendentes a enviar' : ''}'),
                        ]),
                        trailing: PopupMenuButton<String>(
                          onSelected: (_) => _remover(s),
                          itemBuilder: (_) => const [PopupMenuItem(value: 'remover', child: Text('Remover do aparelho'))],
                        ),
                        onTap: () async {
                          await Navigator.push(context, MaterialPageRoute(builder: (_) => TelaSetor(amb: amb, chave: s['chave'] as String)));
                          _recarregar();
                        },
                      ),
                    );
                  },
                ),
    );
  }
}
