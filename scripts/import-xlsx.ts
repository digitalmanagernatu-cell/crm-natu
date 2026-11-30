/**
 * Migra el Excel «Mapi. Seguimiento Semanal» (hojas AVANCE INFORME y RESUMEN) al modelo del CRM.
 *
 *   npm run seed -- ruta/Mapi._Seguimiento_Semanal.xlsx [salida.json]
 *
 * - AVANCE INFORME: cada fila con datos → un prospecto del grupo Export (pipeline completo).
 *     FUENTE → canal + origen · SITUACION → estado/calidad · IMPORTE → importe previsto o proyecto
 *     SIGUIENTES PASOS / CONTESTACION → bitácora en la FECHA de la fila · INTERESADOS EN → «Interesado en»
 * - RESUMEN (seguimiento semanal): se une al prospecto del mismo cliente (o se crea) y aporta
 *     responsable, email de contacto y los comentarios semanales a la bitácora.
 * - Los usuarios se conservan del data/seed.real.json existente.
 * Escribe data/seed.real.json, que NO se sube a git (el repo es público).
 *
 * Alias opcionales en data/import-overrides.json (ignorado por git):
 *   { "alias": { "nombre en RESUMEN": "nombre en AVANCE INFORME" } }
 */
import ExcelJS from "exceljs";
import { existsSync, readFileSync, writeFileSync } from "fs";
import type { Accion, Canal, Cliente, CrmData, Proyecto, Usuario } from "../lib/types";

const file = process.argv[2];
if (!file) throw new Error("Uso: npm run seed -- archivo.xlsx");
const destino = process.argv[3] ?? "data/seed.real.json";

const previo: Partial<CrmData> = existsSync("data/seed.real.json") ? JSON.parse(readFileSync("data/seed.real.json", "utf8")) : {};
const usuarios: Usuario[] = previo.usuarios ?? [];
const OVR: { alias?: Record<string, string> } = existsSync("data/import-overrides.json") ? JSON.parse(readFileSync("data/import-overrides.json", "utf8")) : {};

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const clave = (s: string) => norm(s).replace(/[^a-z0-9]/g, "");
const primera = (s: string) => clave(norm(s).trim().split(/[\s\-–(]+/)[0] ?? "");
const emailDe = (nombre: string) => usuarios.find((u) => norm(u.nombre) === norm(nombre.trim()))?.email ?? "";
const MAPI = emailDe("Mapi");
const NOW = new Date().toISOString();

function txt(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    if ("richText" in v) return v.richText.map((r) => r.text).join("");
    if ("result" in v) return txt(v.result as ExcelJS.CellValue);
    if ("text" in v) return String(v.text);
  }
  const t = String(v).replace(/ /g, " ").trim();
  return t === "-" ? "" : t;
}
const num = (v: ExcelJS.CellValue) => { const t = txt(v); const n = Number(t); return t && Number.isFinite(n) ? n : null; };
function dia(v: ExcelJS.CellValue): string {
  if (!(v instanceof Date)) return "";
  const d = new Date(v);
  if (d.getUTCFullYear() < 2020) d.setUTCFullYear(d.getUTCFullYear() + 20); // erratas tipo 2006 → 2026
  return d.toISOString().slice(0, 10);
}
const fechaEnTexto = (s: string) => { const m = s.match(/(\d{2})-(\d{2})-(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : ""; };

function canalDe(fuente: string): Canal | "" {
  const f = norm(fuente);
  if (/cosmoprof|bw |feria/.test(f)) return "Feria";
  if (/linkedin/.test(f)) return "LinkedIn";
  if (/mail/.test(f)) return "Email";
  if (/distribuidor/.test(f)) return "Prospección";
  if (/web/.test(f)) return "Web";
  return f ? "Otro" : "";
}

const clientes: Cliente[] = [];
const acciones: Accion[] = [];
const proyectos: Proyecto[] = [];
let nc = 0, na = 0, np = 0;
const nota = (clienteId: string, fecha: string, comentario: string, autor = MAPI || "importacion") =>
  acciones.push({ id: `A${String(++na).padStart(5, "0")}`, clienteId, fecha, tipo: "Nota", autor, comentario });

(async () => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const avance = wb.worksheets.find((w) => /avance/i.test(w.name));
  const resumen = wb.worksheets.find((w) => /resumen/i.test(w.name));
  if (!avance) throw new Error("No encuentro la hoja AVANCE INFORME");

  // ---- AVANCE INFORME ----
  const H = (avance.getRow(1).values as ExcelJS.CellValue[]).map((h) => norm(txt(h)));
  const col = (re: RegExp) => H.findIndex((h) => re.test(h));
  const C = {
    fuente: col(/^fuente/), cliente: col(/cliente/), pais: col(/^pais/), region: col(/region/), contacto: col(/contacto/),
    interes: col(/interesad/), pasos: col(/siguientes/), respon: col(/^respon/), fecha: col(/^fecha/),
    contestacion: col(/contestacion/), situacion: col(/situacion/), importe: col(/^importe/),
  };
  const prevCols = H.map((h, i) => [h, i] as const).filter(([h]) => h.startsWith("prevision"));
  const vistos = new Map<string, number>();

  avance.eachRow((row, n) => {
    if (n === 1) return;
    const v = (i: number) => (i > 0 ? row.getCell(i).value : null);
    const fuenteRaw = v(C.fuente);
    const fuente = fuenteRaw instanceof Date ? "" : txt(fuenteRaw).replace(/\s+/g, " ");
    if (/^total$/i.test(fuente)) return;
    let nombre = txt(v(C.cliente));
    const contacto = txt(v(C.contacto));
    const pais = txt(v(C.pais)).replace(/\s*\n\s*/g, ", ");
    if (!nombre && !contacto && !pais) return;
    const interes = txt(v(C.interes));
    if (!nombre) nombre = `${contacto || "Sin nombre"}${pais ? ` (${pais})` : ""}`;
    // El mismo cliente con varios proyectos (p. ej. distribución y dos PL) → una oportunidad por proyecto.
    const k = clave(nombre);
    if (vistos.has(k)) nombre = `${nombre} – ${(interes.split(":")[0] || `oportunidad ${vistos.get(k)! + 1}`).slice(0, 60)}`;
    vistos.set(k, (vistos.get(k) ?? 0) + 1);

    const fecha = dia(v(C.fecha)) || dia(fuenteRaw) || NOW.slice(0, 10);
    const alta = dia(fuenteRaw) || fechaEnTexto(fuente) || fecha;
    const situacion = norm(txt(v(C.situacion)));
    const importe = num(v(C.importe));
    const ganado = /cargado|pedido/.test(situacion);
    const caliente = /caliente/.test(situacion);
    const descartar = /descartar/.test(situacion);
    const prev = prevCols.map(([h, i], j) => [h, num(v(i)), j] as const).filter(([, x]) => x !== null);
    const meses = ["oct 2026", "nov 2026", "dic 2026", "ene 2027", "feb 2027", "mar 2027", "abr 2027", "may 2027", "jun 2027", "jul 2027", "ago 2027", "sep 2027", "oct 2027", "nov 2027", "dic 2027", "2027"];
    const eur = (x: number) => `${x.toLocaleString("es-ES", { maximumFractionDigits: 2 })} €`;
    const notas = [
      prev.length ? `Previsión: ${prev.map(([, x, j]) => `${meses[j] ?? `col. ${j + 1}`} ${eur(x!)}`).join(" · ")}` : "",
      "Importado de «Mapi. Seguimiento Semanal» (AVANCE INFORME).",
    ].filter(Boolean).join("\n");

    const c: Cliente = {
      id: `C${String(++nc).padStart(4, "0")}`, nombre, grupo: "Export", responsable: MAPI, agenteInicial: txt(v(C.respon)),
      zona: pais, contacto, cargo: "", email: "", telefono: "",
      canal: canalDe(fuente), origen: fuente, calidad: caliente || ganado ? "A · Caliente" : descartar ? "C · Frío" : "",
      prioridad: "", etiquetas: txt(v(C.region)).toUpperCase(), interes,
      importePrevisto: ganado ? null : importe,
      estado: ganado ? "Ganado" : descartar ? "Perdido" : caliente && importe ? "Negociación" : "Contactado",
      fechaAlta: alta, fechaGanado: ganado ? fecha : "", proximaAccion: "", fechaProximaAccion: "", notas, actualizado: NOW,
    };
    clientes.push(c);
    const pasos = txt(v(C.pasos)), resp = txt(v(C.contestacion));
    if (pasos) nota(c.id, `${fecha}T12:00:00.000Z`, `Siguientes pasos: ${pasos}`);
    if (resp) nota(c.id, `${fecha}T12:01:00.000Z`, `Contestación: ${resp}`);
    if (ganado) {
      proyectos.push({
        id: `P${String(++np).padStart(4, "0")}`, clienteId: c.id, nombre: /cargado/.test(situacion) ? "Pedido cargado" : "Pedido en curso",
        importe, fecha, estado: /cargado/.test(situacion) ? "Entregado" : "En curso", autor: MAPI, notas: "Importado de AVANCE INFORME.",
      });
    }
  });

  // ---- RESUMEN (seguimiento semanal) ----
  if (resumen) {
    const SEG = [
      { col: 7, etiqueta: "Sem. 45-46", fecha: "2026-11-13T12:00:00.000Z", autor: "importacion" },
      { col: 8, etiqueta: "Sem. 47-48", fecha: "2026-11-18T12:00:00.000Z", autor: "importacion" },
      { col: 9, etiqueta: "Últimos comentarios de Mapi", fecha: "2026-11-21T12:00:00.000Z", autor: MAPI },
    ];
    const alias = Object.fromEntries(Object.entries(OVR.alias ?? {}).map(([a, b]) => [clave(a), b]));
    const buscar = (nombre: string) => {
      const objetivo = alias[clave(nombre)] ?? nombre;
      const exacto = clientes.find((c) => clave(c.nombre) === clave(objetivo));
      if (exacto) return exacto;
      const p = primera(objetivo);
      return p.length >= 4 ? clientes.find((c) => { const q = primera(c.nombre); return q.length >= 4 && (q.startsWith(p) || p.startsWith(q)); }) : undefined;
    };
    resumen.eachRow((row, n) => {
      if (n === 1) return;
      const v = (i: number) => txt(row.getCell(i).value);
      const ultimo = v(9);
      let nombre = v(2);
      // Filas con solo comentario: «CLIENTE- PAÍS: texto» o «Cliente (persona) …: texto».
      if (!nombre && ultimo) nombre = ultimo.split(":")[0]!.split(/\s*[-(]\s*/)[0]!.trim();
      if (!nombre) return;
      let c = buscar(nombre);
      if (!c) {
        c = {
          id: `C${String(++nc).padStart(4, "0")}`, nombre, grupo: "Export", responsable: MAPI, agenteInicial: v(1),
          zona: v(4), contacto: v(5), cargo: "", email: v(6), telefono: "", canal: "", origen: "Seguimiento semanal (RESUMEN)",
          calidad: "", prioridad: "", etiquetas: "", interes: "", importePrevisto: null, estado: "Contactado",
          fechaAlta: "2026-11-13", fechaGanado: "", proximaAccion: "", fechaProximaAccion: "", // 1.ª semana del seguimiento
          notas: "Importado de «Mapi. Seguimiento Semanal» (RESUMEN).", actualizado: NOW,
        };
        clientes.push(c);
      }
      const resp = emailDe(v(3));
      if (resp) c.responsable = resp;
      if (v(6) && !c.email) c.email = v(6);
      if (v(5) && !c.contacto) c.contacto = v(5);
      for (const s of SEG) { const t = v(s.col); if (t) nota(c.id, s.fecha, `[${s.etiqueta}] ${t}`, s.autor); }
    });
  }

  const out: CrmData = { clientes, acciones, proyectos, usuarios, agenda: [] };
  writeFileSync(destino, JSON.stringify(out, null, 2));
  const cuenta = (f: (c: Cliente) => boolean) => clientes.filter(f).length;
  console.log(`OK: ${clientes.length} clientes, ${acciones.length} acciones, ${proyectos.length} proyectos, ${usuarios.length} usuarios → ${destino}`);
  console.log(`   Abiertos ${cuenta((c) => !["Ganado", "Perdido"].includes(c.estado))} · Ganados ${cuenta((c) => c.estado === "Ganado")} · Perdidos ${cuenta((c) => c.estado === "Perdido")}`);
})();
