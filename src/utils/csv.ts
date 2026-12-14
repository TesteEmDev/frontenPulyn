// Exportação CSV que abre direto no Excel: separador ";" (padrão do Excel em português),
// BOM UTF-8 para os acentos e aspas nos campos que precisam.
const BOM = String.fromCharCode(0xfeff);

const escapeCell = (value: unknown): string => {
  const text = value === null || value === undefined ? '' : String(value);
  return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export function toCsv(headers: string[], rows: unknown[][]): string {
  return [headers, ...rows].map(line => line.map(escapeCell).join(';')).join('\r\n');
}

// Lê um CSV de planilha: detecta o separador (";" do Excel em português, "," ou tab), aceita campos entre aspas
// (com "" para aspas e quebra de linha dentro) e ignora o BOM e as linhas totalmente vazias.
export function parseCsv(texto: string): string[][] {
  const conteudo = texto.replace(/^﻿/, '');
  const primeiraLinha = conteudo.split(/\r?\n/, 1)[0] ?? '';
  const contar = (c: string) => primeiraLinha.split(c).length - 1;
  const separador = [';', '\t', ','].sort((a, b) => contar(b) - contar(a))[0];

  const linhas: string[][] = [];
  let linha: string[] = [];
  let celula = '';
  let entreAspas = false;

  const fecharCelula = () => { linha.push(celula); celula = ''; };
  const fecharLinha = () => {
    fecharCelula();
    if (linha.some((c) => c.trim() !== '')) linhas.push(linha);
    linha = [];
  };

  for (let i = 0; i < conteudo.length; i++) {
    const c = conteudo[i];
    if (entreAspas) {
      if (c === '"' && conteudo[i + 1] === '"') { celula += '"'; i++; }
      else if (c === '"') entreAspas = false;
      else celula += c;
    } else if (c === '"') entreAspas = true;
    else if (c === separador) fecharCelula();
    else if (c === '\n') fecharLinha();
    else if (c !== '\r') celula += c;
  }
  if (celula !== '' || linha.length > 0) fecharLinha();
  return linhas;
}

export function downloadCsv(filename: string, csv: string) {
  const blob = new Blob([BOM + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
