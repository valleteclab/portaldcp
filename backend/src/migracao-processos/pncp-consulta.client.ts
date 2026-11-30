import { Injectable, Logger } from '@nestjs/common';
import type { ItemPncp, ResultadoPncp } from './mapa-pncp';

/**
 * Consulta PÚBLICA do PNCP (sem credencial): o que o órgão já publicou lá.
 * Sempre o ambiente de produção do PNCP — é de lá que vêm os processos reais,
 * mesmo quando o envio desta instalação aponta para o treinamento.
 * `PNCP_CONSULTA_URL` troca a base (testes).
 */
export interface ContratacaoPncp {
  numeroControlePNCP: string;
  anoCompra: number;
  sequencialCompra: number;
  numeroCompra?: string | null;
  processo?: string | null;
  objetoCompra?: string | null;
  modalidadeId: number;
  modalidadeNome?: string | null;
  modoDisputaNome?: string | null;
  situacaoCompraNome?: string | null;
  valorTotalEstimado?: number | null;
  valorTotalHomologado?: number | null;
  srp?: boolean | null;
  dataPublicacaoPncp?: string | null;
  dataAberturaProposta?: string | null;
  dataEncerramentoProposta?: string | null;
  linkSistemaOrigem?: string | null;
  amparoLegal?: { codigo?: number | null; nome?: string | null } | null;
  orgaoEntidade?: { cnpj?: string | null; razaoSocial?: string | null } | null;
  unidadeOrgao?: { nomeUnidade?: string | null } | null;
  usuarioNome?: string | null;
}

export interface ArquivoPncp {
  url?: string | null;
  uri?: string | null;
  titulo?: string | null;
  tipoDocumentoNome?: string | null;
  sequencialDocumento?: number | null;
  dataPublicacaoPncp?: string | null;
  statusAtivo?: boolean | null;
}

const base = () => String(process.env.PNCP_CONSULTA_URL || 'https://pncp.gov.br/api').replace(/\/$/, '');

@Injectable()
export class PncpConsultaClient {
  private readonly logger = new Logger(PncpConsultaClient.name);

  /** GET com espera longa (a consulta por CNPJ leva dezenas de segundos) e novas tentativas em erro de servidor. */
  private async get(url: string, opcoes: { esperaMs?: number; tentativas?: number; binario?: boolean } = {}): Promise<any> {
    const tentativas = opcoes.tentativas ?? 3;
    let ultimo: unknown = null;
    for (let i = 1; i <= tentativas; i++) {
      const ctrl = new AbortController();
      const relogio = setTimeout(() => ctrl.abort(), opcoes.esperaMs ?? 120_000);
      try {
        const r = await fetch(url, { signal: ctrl.signal, headers: { Accept: opcoes.binario ? '*/*' : 'application/json' }, redirect: 'follow' });
        if (r.status === 204 || r.status === 404) return null;
        if (r.status >= 500 || r.status === 429) throw new Error(`PNCP respondeu ${r.status}`);
        if (!r.ok) throw Object.assign(new Error(`PNCP respondeu ${r.status}`), { definitivo: true });
        if (opcoes.binario) return Buffer.from(await r.arrayBuffer());
        const texto = await r.text();
        return texto ? JSON.parse(texto) : null;
      } catch (e: any) {
        ultimo = e;
        if (e?.definitivo) break;
        this.logger.warn(`PNCP ${url.replace(base(), '')} tentativa ${i}/${tentativas}: ${e?.name === 'AbortError' ? 'tempo esgotado' : e?.message}`);
        if (i < tentativas) await new Promise((ok) => setTimeout(ok, 1500 * i));
      } finally {
        clearTimeout(relogio);
      }
    }
    throw new Error(`O PNCP não respondeu (${(ultimo as any)?.name === 'AbortError' ? 'tempo esgotado' : (ultimo as any)?.message || 'erro'}). Tente de novo em alguns minutos.`);
  }

  /** Todas as contratações de UMA modalidade publicadas pelo órgão no ano. */
  async contratacoesDoAno(cnpj: string, ano: number, modalidadeId: number): Promise<ContratacaoPncp[]> {
    const todas: ContratacaoPncp[] = [];
    for (let pagina = 1; pagina <= 40; pagina++) {
      const j = await this.get(
        `${base()}/consulta/v1/contratacoes/publicacao?dataInicial=${ano}0101&dataFinal=${ano}1231&codigoModalidadeContratacao=${modalidadeId}&cnpj=${cnpj}&pagina=${pagina}&tamanhoPagina=50`,
      );
      const lista: ContratacaoPncp[] = j?.data ?? [];
      todas.push(...lista);
      if (!lista.length || pagina >= Number(j?.totalPaginas || 1)) break;
    }
    return todas;
  }

  contratacao(cnpj: string, ano: number, sequencial: number): Promise<ContratacaoPncp | null> {
    return this.get(`${base()}/consulta/v1/orgaos/${cnpj}/compras/${ano}/${sequencial}`, { esperaMs: 60_000 });
  }

  async itens(cnpj: string, ano: number, sequencial: number): Promise<ItemPncp[]> {
    const todos: ItemPncp[] = [];
    for (let pagina = 1; pagina <= 40; pagina++) {
      const lista: ItemPncp[] = (await this.get(`${base()}/pncp/v1/orgaos/${cnpj}/compras/${ano}/${sequencial}/itens?pagina=${pagina}&tamanhoPagina=50`, { esperaMs: 60_000 })) ?? [];
      todos.push(...lista);
      if (lista.length < 50) break;
    }
    return todos;
  }

  async resultados(cnpj: string, ano: number, sequencial: number, numeroItem: number): Promise<ResultadoPncp[]> {
    return (await this.get(`${base()}/pncp/v1/orgaos/${cnpj}/compras/${ano}/${sequencial}/itens/${numeroItem}/resultados`, { esperaMs: 60_000 })) ?? [];
  }

  async arquivos(cnpj: string, ano: number, sequencial: number): Promise<ArquivoPncp[]> {
    return ((await this.get(`${base()}/pncp/v1/orgaos/${cnpj}/compras/${ano}/${sequencial}/arquivos`, { esperaMs: 60_000 })) ?? []).filter((a: ArquivoPncp) => a?.statusAtivo !== false);
  }

  /** Baixa um arquivo publicado. Só endereços do próprio PNCP (a URL vem da resposta deles, mas não se busca fora). */
  async baixar(url: string): Promise<Buffer | null> {
    let destino: URL;
    try {
      destino = new URL(url);
    } catch {
      return null;
    }
    const permitido = new URL(base()).hostname;
    if (destino.protocol !== 'https:' && new URL(base()).protocol === 'https:') return null;
    if (destino.hostname !== permitido) return null;
    return this.get(destino.toString(), { binario: true, esperaMs: 120_000, tentativas: 2 });
  }
}
