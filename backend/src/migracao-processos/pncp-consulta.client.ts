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

export interface ContratoPncp {
  numeroControlePNCP: string;
  numeroControlePncpCompra?: string | null;
  anoContrato: number;
  sequencialContrato: number;
  numeroContratoEmpenho?: string | null;
  processo?: string | null;
  objetoContrato?: string | null;
  informacaoComplementar?: string | null;
  niFornecedor?: string | null;
  tipoPessoa?: string | null;
  nomeRazaoSocialFornecedor?: string | null;
  dataAssinatura?: string | null;
  dataVigenciaInicio?: string | null;
  dataVigenciaFim?: string | null;
  dataPublicacaoPncp?: string | null;
  valorInicial?: number | null;
  valorGlobal?: number | null;
  valorParcela?: number | null;
  numeroParcelas?: number | null;
  receita?: boolean | null;
  tipoContrato?: { id?: number; nome?: string } | null;
  categoriaProcesso?: { id?: number; nome?: string } | null;
  unidadeOrgao?: { nomeUnidade?: string | null } | null;
  orgaoEntidade?: { cnpj?: string; razaoSocial?: string } | null;
}

export interface TermoContratoPncp {
  sequencialTermoContrato: number;
  numeroTermoContrato?: string | null;
  tipoTermoContratoNome?: string | null;
  objetoTermoContrato?: string | null;
  informativoObservacao?: string | null;
  dataAssinatura?: string | null;
  dataVigenciaInicio?: string | null;
  dataVigenciaFim?: string | null;
  valorAcrescido?: number | null;
  valorGlobal?: number | null;
  prazoAditadoDias?: number | null;
  qualificacaoAcrescimoSupressao?: boolean | null;
  qualificacaoVigencia?: boolean | null;
  qualificacaoReajuste?: boolean | null;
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

  // ── Contratos ─────────────────────────────────────────────────────────

  contratoPncp(cnpj: string, ano: number, sequencial: number): Promise<ContratoPncp | null> {
    return this.get(`${base()}/pncp/v1/orgaos/${cnpj}/contratos/${ano}/${sequencial}`, { esperaMs: 40_000 });
  }

  /**
   * Todos os contratos que o órgão publicou no ano. A consulta por período do
   * PNCP estoura o tempo com frequência; o contrato pelo sequencial responde em
   * menos de um segundo — então percorre os sequenciais, em blocos, até um
   * bloco inteiro vir vazio.
   */
  async contratosDoAno(cnpj: string, ano: number, aoAvancar?: (lidos: number) => void): Promise<ContratoPncp[]> {
    const BLOCO = 20;
    const todos: ContratoPncp[] = [];
    let vaziosSeguidos = 0;
    for (let inicio = 1; inicio <= 4000 && vaziosSeguidos < 2; inicio += BLOCO) {
      const fila = Array.from({ length: BLOCO }, (_, i) => inicio + i);
      const achados: ContratoPncp[] = [];
      await Promise.all(
        Array.from({ length: 4 }, async () => {
          for (let seq = fila.shift(); seq; seq = fila.shift()) {
            const c = await this.contratoPncp(cnpj, ano, seq);
            if (c) achados.push(c);
          }
        }),
      );
      vaziosSeguidos = achados.length ? 0 : vaziosSeguidos + 1;
      todos.push(...achados);
      aoAvancar?.(todos.length);
    }
    return todos.sort((a, b) => Number(a.sequencialContrato) - Number(b.sequencialContrato));
  }

  async arquivosContrato(cnpj: string, ano: number, sequencial: number): Promise<ArquivoPncp[]> {
    return ((await this.get(`${base()}/pncp/v1/orgaos/${cnpj}/contratos/${ano}/${sequencial}/arquivos`, { esperaMs: 40_000 })) ?? []).filter((a: ArquivoPncp) => a?.statusAtivo !== false);
  }

  /** Termos do contrato: aditivos, apostilamentos e rescisão. */
  async termosContrato(cnpj: string, ano: number, sequencial: number): Promise<TermoContratoPncp[]> {
    return (await this.get(`${base()}/pncp/v1/orgaos/${cnpj}/contratos/${ano}/${sequencial}/termos`, { esperaMs: 40_000 })) ?? [];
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
