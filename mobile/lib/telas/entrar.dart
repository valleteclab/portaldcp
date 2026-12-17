import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../main.dart';
import '../sessao.dart';

class TelaEntrar extends StatefulWidget {
  const TelaEntrar({super.key, required this.aoEntrar});
  final void Function(Sessao) aoEntrar;
  @override
  State<TelaEntrar> createState() => _TelaEntrarState();
}

class _TelaEntrarState extends State<TelaEntrar> {
  final _email = TextEditingController();
  final _senha = TextEditingController();
  final _servidor = TextEditingController(text: Sessao.servidorPadrao);
  bool _carregando = false;
  bool _mostrarServidor = false;
  String? _erro;

  @override
  void initState() {
    super.initState();
    Sessao.ultimoServidor().then((s) {
      if (mounted) _servidor.text = s;
    });
  }

  @override
  void dispose() {
    _email.dispose();
    _senha.dispose();
    _servidor.dispose();
    super.dispose();
  }

  Future<void> _entrar() async {
    final email = _email.text.trim();
    final servidor = _servidor.text.trim();
    if (email.isEmpty || _senha.text.isEmpty) {
      setState(() => _erro = 'Informe o e-mail e a senha.');
      return;
    }
    if (!servidor.startsWith('https://') && !servidor.startsWith('http://')) {
      setState(() => _erro = 'O endereço do servidor deve começar com https://');
      return;
    }
    setState(() {
      _carregando = true;
      _erro = null;
    });
    try {
      final r = await Api(servidor).entrar(email, _senha.text);
      final u = Map<String, dynamic>.from(r['usuario'] as Map? ?? {});
      final orgao = u['orgao'] is Map ? Map<String, dynamic>.from(u['orgao'] as Map) : const <String, dynamic>{};
      final orgaoId = (u['orgao_id'] ?? orgao['id'])?.toString();
      final token = r['access_token']?.toString();
      if (token == null || orgaoId == null) throw ErroApi(0, 'Este usuário não está ligado a um órgão.');
      final sessao = Sessao(
        servidor: servidor,
        token: token,
        orgaoId: orgaoId,
        nome: (u['nome'] ?? email).toString(),
        orgaoNome: (orgao['nome_fantasia'] ?? orgao['nome'] ?? '').toString(),
      );
      await sessao.salvar();
      widget.aoEntrar(sessao);
    } on SemConexao {
      setState(() => _erro = 'Sem conexão. O primeiro acesso precisa de internet; depois o app funciona sem ela.');
    } on ErroApi catch (e) {
      setState(() => _erro = e.status == 401 || e.status == 400 ? 'E-mail ou senha incorretos.' : e.mensagem);
    } finally {
      if (mounted) setState(() => _carregando = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: azul,
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Icon(Icons.inventory_2_outlined, color: verde, size: 56),
                  const SizedBox(height: 12),
                  const Text('DCP Inventário', textAlign: TextAlign.center, style: TextStyle(color: Colors.white, fontSize: 26, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 4),
                  const Text('Conferência de patrimônio, com ou sem internet', textAlign: TextAlign.center, style: TextStyle(color: Colors.white70)),
                  const SizedBox(height: 28),
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(20),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          TextField(
                            controller: _email,
                            keyboardType: TextInputType.emailAddress,
                            autocorrect: false,
                            textInputAction: TextInputAction.next,
                            decoration: const InputDecoration(labelText: 'E-mail'),
                          ),
                          const SizedBox(height: 14),
                          TextField(
                            controller: _senha,
                            obscureText: true,
                            onSubmitted: (_) => _entrar(),
                            decoration: const InputDecoration(labelText: 'Senha'),
                          ),
                          if (_mostrarServidor) ...[
                            const SizedBox(height: 14),
                            TextField(
                              controller: _servidor,
                              keyboardType: TextInputType.url,
                              autocorrect: false,
                              decoration: const InputDecoration(labelText: 'Endereço do sistema do órgão'),
                            ),
                          ],
                          if (_erro != null) ...[
                            const SizedBox(height: 14),
                            Text(_erro!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
                          ],
                          const SizedBox(height: 18),
                          FilledButton(
                            onPressed: _carregando ? null : _entrar,
                            style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(50)),
                            child: _carregando ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5)) : const Text('Entrar'),
                          ),
                          TextButton(
                            onPressed: () => setState(() => _mostrarServidor = !_mostrarServidor),
                            child: Text(_mostrarServidor ? 'Ocultar endereço do sistema' : 'Meu órgão usa outro endereço'),
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
