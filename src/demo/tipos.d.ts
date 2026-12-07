declare module "virtual:codigo-gs" {
  type Funcoes = { doGet: (e: unknown) => unknown; doPost: (e: unknown) => unknown; onEdit: (e: unknown) => unknown };
  const criar: (servicos: Record<string, unknown>) => Funcoes;
  export default criar;
}
