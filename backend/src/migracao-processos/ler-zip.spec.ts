import { deflateRawSync } from 'zlib';
import { ehZip, pdfsDoZip } from './ler-zip';

/** Monta um .zip mínimo (sem CRC conferido — o leitor não confere). */
function zipar(arquivos: Array<{ nome: string; dados: Buffer; guardar?: boolean }>): Buffer {
  const locais: Buffer[] = [];
  const centrais: Buffer[] = [];
  let pos = 0;
  for (const a of arquivos) {
    const nome = Buffer.from(a.nome, 'utf8');
    const corpo = a.guardar ? a.dados : deflateRawSync(a.dados);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(a.guardar ? 0 : 8, 8);
    local.writeUInt32LE(corpo.length, 18);
    local.writeUInt32LE(a.dados.length, 22);
    local.writeUInt16LE(nome.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(a.guardar ? 0 : 8, 10);
    central.writeUInt32LE(corpo.length, 20);
    central.writeUInt32LE(a.dados.length, 24);
    central.writeUInt16LE(nome.length, 28);
    central.writeUInt32LE(pos, 42);
    locais.push(local, nome, corpo);
    centrais.push(central, nome);
    pos += 30 + nome.length + corpo.length;
  }
  const dir = Buffer.concat(centrais);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0);
  fim.writeUInt16LE(arquivos.length, 8);
  fim.writeUInt16LE(arquivos.length, 10);
  fim.writeUInt32LE(dir.length, 12);
  fim.writeUInt32LE(pos, 16);
  return Buffer.concat([...locais, dir, fim]);
}

const PDF = Buffer.from('%PDF-1.4\n' + 'conteúdo '.repeat(200) + '\n%%EOF\n');

describe('pdfsDoZip', () => {
  it('devolve só os PDFs de verdade, comprimidos ou guardados', () => {
    const zip = zipar([
      { nome: 'pasta/Ata Final.pdf', dados: PDF },
      { nome: 'guardado.PDF', dados: PDF, guardar: true },
      { nome: 'planilha.xlsx', dados: Buffer.from('PK planilha') },
      { nome: 'falso.pdf', dados: Buffer.from('isto não é um pdf') },
    ]);
    expect(ehZip(zip)).toBe(true);
    const r = pdfsDoZip(zip);
    expect(r.map((x) => x.nome)).toEqual(['Ata Final', 'guardado']);
    expect(r[0].buffer.equals(PDF)).toBe(true);
    expect(r[1].buffer.equals(PDF)).toBe(true);
  });

  it('respeita os tetos de quantidade e de tamanho', () => {
    const zip = zipar([1, 2, 3].map((n) => ({ nome: `a${n}.pdf`, dados: PDF })));
    expect(pdfsDoZip(zip, { maxArquivos: 2 })).toHaveLength(2);
    expect(pdfsDoZip(zip, { maxBytes: 100 })).toEqual([]);
  });

  it('o que não é zip (ou está truncado) devolve vazio, sem estourar', () => {
    expect(ehZip(PDF)).toBe(false);
    expect(pdfsDoZip(PDF)).toEqual([]);
    const zip = zipar([{ nome: 'a.pdf', dados: PDF }]);
    expect(pdfsDoZip(zip.subarray(0, zip.length - 30))).toEqual([]);
  });
});
