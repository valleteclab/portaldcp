# DCP Inventário (app Android e iOS)

Aplicativo móvel do Portal DCP para a **conferência de patrimônio em campo, com ou sem internet**.
Feito em Flutter (canal estável), um único código para Android e iOS.

## O que faz

1. **Login** com o e-mail e a senha do usuário do órgão (os mesmos do painel web). A sessão fica no
   armazenamento seguro do aparelho (Keystore no Android, Keychain no iOS).
2. **Baixar setor:** com internet, o usuário escolhe a campanha de inventário e o setor; os bens são
   guardados no aparelho (SQLite).
3. **Conferência offline:** lê a plaqueta pela câmera (QR Code ou código de barras) ou digita o
   número; marca o estado de conservação, observação e foto. Tudo é gravado no aparelho.
4. **Sincronização:** as leituras ficam numa fila local e sobem quando há conexão, automaticamente
   ao voltar o sinal ou pelo botão "Sincronizar". Depois de enviar, o app traz de volta a situação
   atualizada do setor.

## Integração com o sistema

O app usa a API do próprio Portal DCP, sem back-end separado:

| Para quê | Rota |
|---|---|
| Login | `POST /api/usuarios/login` |
| Campanhas do órgão | `GET /api/orgaos/:orgaoId/patrimonio/inventarios` |
| Setores da campanha | `GET /api/orgaos/:orgaoId/patrimonio/inventarios/:id` |
| Bens do setor (download) | `GET /api/patrimonio-pub/inventario/:chave` |
| Enviar leitura | `POST /api/patrimonio-pub/inventario/:chave/leitura` |
| Enviar foto da leitura | `POST /api/patrimonio-pub/inventario/:chave/leituras/:id/foto` |

As rotas do órgão exigem o módulo **Patrimônio** ligado para o órgão e para o usuário.

## Como a sincronização não perde nem duplica

- Cada coleta sobe em dois passos (leitura, depois a foto) e só sai da fila quando os dois foram
  confirmados. Se a conexão cair no meio, a próxima tentativa retoma do passo que faltou.
- O servidor guarda uma leitura por bem em cada setor: reenviar a mesma leitura atualiza, não duplica.
- Falta de sinal ou servidor ocupado mantêm a coleta na fila. Só o que o servidor recusa de fato
  (setor já finalizado, código que não é do órgão) sai da fila, com o motivo visível na tela.
- Baixar o setor de novo não apaga o que ainda não foi enviado.

Isso é coberto por `test/offline_sync_test.dart`.

## Estrutura

| Arquivo | Papel |
|---|---|
| `lib/api.dart` | chamadas à API do Portal DCP |
| `lib/banco.dart` | banco local (setores, bens e fila de coletas) |
| `lib/sincronizacao.dart` | envio da fila e atualização do setor |
| `lib/codigo.dart` | casa o código lido com o bem guardado no aparelho |
| `lib/sessao.dart` | sessão no armazenamento seguro |
| `lib/telas/` | entrar, início, baixar setor, conferência e leitor de câmera |

## Rodar e gerar

```bash
flutter pub get
flutter test
flutter run
```

Android:

```bash
flutter build apk --release
```

iOS (precisa de um Mac com Xcode e conta de desenvolvedor da Apple):

```bash
flutter build ipa --release
```

O endereço do sistema vem preenchido com a homologação (`https://www.portaldcp.com.br`). Na tela
de login, "Meu órgão usa outro endereço" troca para o endereço do órgão.

## Ainda não tem

- Cadastro de bem sem plaqueta pelo app (a rota do servidor cria um bem a cada chamada; antes de
  pôr numa fila offline ela precisa aceitar uma chave que evite duplicar em reenvio).
- Finalizar a conferência do setor e emitir o termo (continuam no painel web).
- Assinatura de publicação: o APK de `flutter build apk` sai assinado com a chave de depuração.
