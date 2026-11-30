/** Valor de una variable de entorno sin espacios ni comillas alrededor. */
export const envLimpio = (v?: string) => (v ?? "").trim().replace(/^["']|["']$/g, "").trim();

/** DATA_SOURCE=excel (tolerante con mayúsculas, espacios, comillas y «excell») usa el Excel. */
export const usaExcel = () => /^excel+$/.test(envLimpio(process.env.DATA_SOURCE).toLowerCase());

/** Para el diagnóstico: qué valor llega en DATA_SOURCE (no es un secreto). */
export const valorDataSource = () => {
  const v = envLimpio(process.env.DATA_SOURCE);
  return v ? `«${v.slice(0, 20)}»` : "vacía o no definida en este entorno";
};
