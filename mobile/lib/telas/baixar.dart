import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../main.dart';

/// Escolhe a campanha e o setor e guarda os bens no aparelho (precisa de internet).
class TelaBaixar extends StatefulWidget {
  const TelaBaixar({super.key, required this.amb});
  final Ambiente amb;
  @override
  State<TelaBaixar> createState() => _TelaBaixarState();
}

class _TelaBaixarState extends State<TelaBaixar> {
  List<Map<String, dynamic>>? _campanhas;
  final Map<String, List<Map<String, dynamic>>> _setores = {};
  final Set<String> _baixando = {};
  final Set<String> _baixados = {};
  String? _erro;

  @override
  void initState() {
    super.initState();
    _carregar();
  }

  Future<void> _carregar() async {
    setState(() => _erro = null);
    try {
      final guardados = await widget.amb.banco.setores();
      _baixados.addAll(guardados.map((s) => s['chave'] as String));
      final l = await widget.amb.api.inventarios(widget.amb.sessao.orgaoId);
      if (mounted) setState(() => _campanhas = l);
    } on SemConexao {
      if (mounted) setState(() => _erro = 'Sem conexão. Para baixar um setor é preciso internet.');
    } on ErroApi catch (e) {
      if (mounted) {
        setState(() => _erro = e.status == 401
            ? 'Sua sessão expirou. Saia e entre de novo para baixar outro setor (o que já está no aparelho continua funcionando).'
            : e.status == 403
                ? 'Seu usuário não tem acesso ao módulo de Patrimônio.'
                : e.mensagem);
      }
    }
  }

  Future<void> _abrir(String id) async {
    if (_setores.containsKey(id)) return;
    try {
      final inv = await widget.amb.api.inventario(widget.amb.sessao.orgaoId, id);
      final l = (inv['setores'] as List? ?? []).map((e) => Map<String, dynamic>.from(e as Map)).toList();
      if (mounted) setState(() => _setores[id] = l);
    } on SemConexao {
      _avisar('Sem conexão.');
    } on ErroApi catch (e) {
      _avisar(e.mensagem);
    }
  }

  Future<void> _baixar(Map<String, dynamic> setor) async {
    final chave = setor['token_acesso']?.toString();
    if (chave == null) return;
    setState(() => _baixando.add(chave));
    try {
      await widget.amb.banco.guardarSetor(chave, await widget.amb.api.baixarSetor(chave));
      if (mounted) setState(() => _baixados.add(chave));
      _avisar('"${setor['setor_nome']}" guardado no aparelho.');
    } on SemConexao {
      _avisar('A conexão caiu. Tente de novo.');
    } on ErroApi catch (e) {
      _avisar(e.mensagem);
    } finally {
      if (mounted) setState(() => _baixando.remove(chave));
    }
  }

  void _avisar(String m) {
    if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));
  }

  @override
  Widget build(BuildContext context) {
    final campanhas = _campanhas;
    return Scaffold(
      appBar: AppBar(title: const Text('Baixar setor')),
      body: _erro != null
          ? Center(
              child: Padding(
                padding: const EdgeInsets.all(32),
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  Text(_erro!, textAlign: TextAlign.center),
                  const SizedBox(height: 16),
                  OutlinedButton(onPressed: _carregar, child: const Text('Tentar de novo')),
                ]),
              ),
            )
          : campanhas == null
              ? const Center(child: CircularProgressIndicator())
              : campanhas.isEmpty
                  ? const Center(child: Padding(padding: EdgeInsets.all(32), child: Text('Nenhuma campanha de inventário aberta no sistema.', textAlign: TextAlign.center)))
                  : ListView(
                      padding: const EdgeInsets.all(12),
                      children: [
                        for (final c in campanhas)
                          Card(
                            child: ExpansionTile(
                              title: Text('${c['nome']}', style: const TextStyle(fontWeight: FontWeight.w600)),
                              subtitle: Text('${c['ano']} · ${c['status'] == 'FECHADO' ? 'fechada' : 'aberta'} · ${c['setores_total']} setores'),
                              onExpansionChanged: (aberto) {
                                if (aberto) _abrir(c['id'] as String);
                              },
                              children: [
                                if (!_setores.containsKey(c['id']))
                                  const Padding(padding: EdgeInsets.all(16), child: Center(child: CircularProgressIndicator()))
                                else
                                  for (final s in _setores[c['id']]!)
                                    ListTile(
                                      title: Text('${s['setor_nome']}'),
                                      subtitle: Text('${(s['resumo'] as Map?)?['total'] ?? 0} bens${s['status'] == 'FECHADO' ? ' · conferência finalizada' : ''}'),
                                      trailing: _baixando.contains(s['token_acesso'])
                                          ? const SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2.5))
                                          : _baixados.contains(s['token_acesso'])
                                              ? TextButton.icon(onPressed: () => _baixar(s), icon: const Icon(Icons.check_circle, color: verde), label: const Text('Atualizar'))
                                              : FilledButton.tonal(onPressed: () => _baixar(s), child: const Text('Baixar')),
                                    ),
                              ],
                            ),
                          ),
                      ],
                    ),
    );
  }
}
