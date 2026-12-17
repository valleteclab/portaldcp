import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'banco.dart';
import 'sessao.dart';
import 'sincronizacao.dart';
import 'telas/entrar.dart';
import 'telas/inicio.dart';

/// O que as telas compartilham: sessão, API, banco local e sincronizador.
class Ambiente {
  Ambiente(this.sessao, this.banco) : api = Api(sessao.servidor, token: sessao.token) {
    sync = Sincronizador(api, banco);
  }
  final Sessao sessao;
  final Banco banco;
  final Api api;
  late final Sincronizador sync;
}

const azul = Color(0xFF0F1B3D);
const verde = Color(0xFF1FBF8F);

void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final banco = await Banco.abrir();
  final sessao = await Sessao.carregar();
  runApp(App(banco: banco, sessao: sessao));
}

class App extends StatefulWidget {
  const App({super.key, required this.banco, this.sessao});
  final Banco banco;
  final Sessao? sessao;
  @override
  State<App> createState() => _AppState();
}

class _AppState extends State<App> {
  Sessao? _sessao;

  @override
  void initState() {
    super.initState();
    _sessao = widget.sessao;
  }

  @override
  Widget build(BuildContext context) {
    final s = _sessao;
    return MaterialApp(
      title: 'DCP Inventário',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(seedColor: azul, primary: azul, secondary: verde),
        appBarTheme: const AppBarTheme(backgroundColor: azul, foregroundColor: Colors.white),
        inputDecorationTheme: const InputDecorationTheme(border: OutlineInputBorder()),
        useMaterial3: true,
      ),
      home: s == null
          ? TelaEntrar(aoEntrar: (nova) => setState(() => _sessao = nova))
          : TelaInicio(
              key: ValueKey(s.token),
              amb: Ambiente(s, widget.banco),
              aoSair: () async {
                await Sessao.sair();
                if (mounted) setState(() => _sessao = null);
              },
            ),
    );
  }
}
