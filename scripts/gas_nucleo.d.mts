// Types for gas_nucleo.mjs, as the public demo (src/demo/planilhaDemo.ts) uses it.
export interface ArquivoDrive {
  id: string;
  tipo: string;
  bytes: number[];
  trashed: boolean;
}
export interface Ambiente {
  get(params?: Record<string, string>): Record<string, unknown>;
  post(body: Record<string, unknown>): Record<string, unknown> & { ok?: boolean; erro?: string };
  props: Map<string, string>;
  drive: { files: Map<string, ArquivoDrive> };
}
export function criarAmbienteCom(
  executar: (sandbox: Record<string, unknown>) => Record<string, (...a: unknown[]) => unknown>,
  data: unknown,
  opcoes?: { chave?: string; agora?: Date },
): Ambiente;
