/**
 * Leitor mínimo de .zip: devolve os PDFs de dentro. As plataformas publicam
 * atas e contratos zipados no PNCP; sem isso essas peças ficariam de fora.
 *
 * Lê o diretório central (não confia nos cabeçalhos locais), aceita só entrada
 * guardada ou comprimida por deflate e tem teto de quantidade e de tamanho —
 * arquivo malicioso ("bomba") não passa do teto.
 */
import { inflateRawSync } from 'zlib';

export interface ArquivoDoZip {
  nome: string;
  buffer: Buffer;
}

export const ehZip = (b: Buffer | null | undefined): boolean => !!b && b.length > 22 && b.readUInt32LE(0) === 0x04034b50;

export function pdfsDoZip(zip: Buffer, limites: { maxArquivos?: number; maxBytes?: number } = {}): ArquivoDoZip[] {
  const maxArquivos = limites.maxArquivos ?? 10;
  const maxBytes = limites.maxBytes ?? 25 * 1024 * 1024;
  // Fim do diretório central: procura de trás para frente (pode haver comentário)
  let fim = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 65535); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      fim = i;
      break;
    }
  }
  if (fim < 0) return [];
  const total = zip.readUInt16LE(fim + 10);
  let p = zip.readUInt32LE(fim + 16);
  const saida: ArquivoDoZip[] = [];
  for (let n = 0; n < total && saida.length < maxArquivos; n++) {
    if (p + 46 > zip.length || zip.readUInt32LE(p) !== 0x02014b50) break;
    const metodo = zip.readUInt16LE(p + 10);
    const comprimido = zip.readUInt32LE(p + 20);
    const tamanho = zip.readUInt32LE(p + 24);
    const nomeLen = zip.readUInt16LE(p + 28);
    const extraLen = zip.readUInt16LE(p + 30);
    const comentarioLen = zip.readUInt16LE(p + 32);
    const local = zip.readUInt32LE(p + 42);
    const nome = zip.subarray(p + 46, p + 46 + nomeLen).toString('utf8');
    p += 46 + nomeLen + extraLen + comentarioLen;
    if (!/\.pdf$/i.test(nome) || tamanho === 0 || tamanho > maxBytes || comprimido > maxBytes) continue;
    if (local + 30 > zip.length || zip.readUInt32LE(local) !== 0x04034b50) continue;
    const inicio = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const bruto = zip.subarray(inicio, inicio + comprimido);
    let buffer: Buffer;
    try {
      buffer = metodo === 0 ? Buffer.from(bruto) : metodo === 8 ? inflateRawSync(bruto, { maxOutputLength: maxBytes }) : Buffer.alloc(0);
    } catch {
      continue;
    }
    if (buffer.subarray(0, 5).toString('latin1') !== '%PDF-') continue;
    saida.push({ nome: (nome.split(/[\\/]/).pop() || nome).replace(/\.pdf$/i, ''), buffer });
  }
  return saida;
}
