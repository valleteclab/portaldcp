/**
 * Leitura da interface de dados aberta do portal da transparência CR2
 * (portalcr2.com.br — aplicativo Bubble). Só leitura, sem credencial.
 * `CR2_URL` troca a base (testes).
 */
import { Injectable, Logger } from '@nestjs/common';
import type { RegistroCr2 } from './mapa-cr2';

const base = () => String(process.env.CR2_URL || 'https://www.portalcr2.com.br').replace(/\/$/, '');

@Injectable()
export class Cr2Client {
  private readonly logger = new Logger(Cr2Client.name);

  private async get(url: string, binario = false, tentativas = 3): Promise<any> {
    let ultimo: any = null;
    for (let i = 1; i <= tentativas; i++) {
      const ctrl = new AbortController();
      const relogio = setTimeout(() => ctrl.abort(), 90_000);
      try {
        const r = await fetch(url, { signal: ctrl.signal, headers: { Accept: binario ? '*/*' : 'application/json', 'User-Agent': 'Mozilla/5.0 (PortalDCP)' }, redirect: 'follow' });
        if (r.status === 404) return null;
        if (!r.ok) throw new Error(`o portal respondeu ${r.status}`);
        return binario ? Buffer.from(await r.arrayBuffer()) : await r.json();
      } catch (e: any) {
        ultimo = e;
        this.logger.warn(`CR2 tentativa ${i}/${tentativas}: ${e?.name === 'AbortError' ? 'tempo esgotado' : e?.message}`);
        if (i < tentativas) await new Promise((ok) => setTimeout(ok, 1500 * i));
      } finally {
        clearTimeout(relogio);
      }
    }
    throw new Error(`O portal da transparência não respondeu (${ultimo?.name === 'AbortError' ? 'tempo esgotado' : ultimo?.message || 'erro'}).`);
  }

  private async objetos(tipo: string, restricoes: Array<{ key: string; constraint_type: string; value: string }>, maximo = 20000): Promise<any[]> {
    const todos: any[] = [];
    for (let cursor = 0; cursor < maximo; cursor += 100) {
      const j = await this.get(`${base()}/api/1.1/obj/${tipo}?limit=100&cursor=${cursor}&constraints=${encodeURIComponent(JSON.stringify(restricoes))}`);
      const r = j?.response;
      todos.push(...(r?.results ?? []));
      if (!r?.results?.length || !(Number(r.remaining) > 0)) break;
    }
    return todos;
  }

  /** O módulo "Contratos" da entidade (cada entidade tem o seu). */
  async moduloDeContratos(slugEntidade: string): Promise<{ id: string; entidade: string } | null> {
    const [m] = await this.objetos('modulo', [{ key: 'Slug', constraint_type: 'equals', value: `contratos-${slugEntidade}` }], 100);
    return m ? { id: String(m._id), entidade: String(m.entidadeModulo ?? '') } : null;
  }

  /** Contratos, aditivos e apostilamentos publicados pela entidade. */
  contratos(moduloId: string): Promise<RegistroCr2[]> {
    return this.objetos('contrato', [{ key: 'modulo', constraint_type: 'equals', value: moduloId }]);
  }

  /** Baixa um documento publicado. Só do próprio portal ou do armazenamento dele. */
  async baixar(url: string): Promise<Buffer | null> {
    let destino: URL;
    try {
      destino = new URL(url);
    } catch {
      return null;
    }
    // Parte das entidades publica o contrato como link do Google Drive: baixa-se o arquivo, não a página de visualização
    const drive = destino.hostname === 'drive.google.com' ? idDoGoogleDrive(destino) : null;
    if (drive) return this.get(`https://drive.google.com/uc?export=download&id=${drive}`, true, 2);
    const doPortal = destino.hostname === new URL(base()).hostname;
    if (!doPortal && !/(^|\.)cdn\.bubble\.io$|(^|\.)bubble\.io$|\.amazonaws\.com$/.test(destino.hostname)) return null;
    return this.get(destino.toString(), true, 2);
  }
}

/** Id do arquivo num link de visualização do Google Drive (`/file/d/<id>/view` ou `?id=<id>`). */
export function idDoGoogleDrive(url: URL): string | null {
  const id = url.pathname.match(/^\/file\/d\/([\w-]{10,})/)?.[1] ?? url.searchParams.get('id');
  return id && /^[\w-]{10,}$/.test(id) ? id : null;
}
