import { supabase } from "../db";
import {
  Solicitud,
  Cuota,
  SolicitudConDetalles,
  CreateSolicitudDTO,
  UpdateSolicitudDTO,
  MisVentasKPIs,
} from "../types/solicitud";

export class SolicitudRepository {
  /**
   * Obtiene el próximo número de solicitud (fallback numérico).
   */
  static async getNextNroSolicitud(): Promise<number> {
    const { data, error } = await supabase
      .from("solicitud")
      .select("nrosolicitud, idsolicitud")
      .order("idsolicitud", { ascending: false })
      .limit(25);

    if (error) {
      console.error("Error fetching last solicitud:", error.message);
      throw new Error(`Error al obtener solicitud: ${error.message}`);
    }

    const numeric = (data || [])
      .map((row: any) => {
        const fromNro = parseInt(String(row.nrosolicitud || "").trim(), 10);
        if (Number.isFinite(fromNro)) return fromNro;
        if (Number.isFinite(row.idsolicitud)) return Number(row.idsolicitud);
        return NaN;
      })
      .filter((n: number) => Number.isFinite(n));

    const max = numeric.length > 0 ? Math.max(...numeric) : 0;
    return max + 1;
  }

  /**
   * Obtiene todas las solicitudes con detalles de cliente, producto, vendedor
   */
  static async getAllSolicitudes(
    q?: string,
    page?: number,
    pageSize?: number,
    filtro?: "pagadas" | "bajas" | "pendientes",
  ): Promise<{ data: SolicitudConDetalles[]; total: number }> {
    let query = supabase
      .from("solicitud")
      .select(
        `
        *,
        cliente(appynom, dni, direccion, telefono, localidad(nombre)),
        producto(descripcion),
        contratos(estado, token_acceso, url_pdf_firmado)
      `,
        { count: "exact" },
      )
      .order("idsolicitud", { ascending: false });

    if (filtro === "pagadas") {
      query = query.eq("estado", 2);
    } else if (filtro === "bajas") {
      query = query.eq("estado", 0);
    } else if (filtro === "pendientes") {
      query = query.not("estado", "in", "(0,2)");
    }

    const queryTerm = q?.trim();
    if (queryTerm) {
      const ids = await this.searchSolicitudIds(queryTerm);
      if (ids.length === 0) {
        return { data: [], total: 0 };
      }
      query = query.in("idsolicitud", ids);
    }

    const size = pageSize && pageSize > 0 ? pageSize : undefined;
    const currentPage = page && page > 0 ? page : 1;
    if (size) {
      const from = (currentPage - 1) * size;
      const to = from + size - 1;
      query = query.range(from, to);
    }

    const { data, error, count } = await query;

    if (error) {
      console.error("Error fetching solicitudes:", error.message);
      throw new Error(`Error al obtener solicitudes: ${error.message}`);
    }

    return { data: data || [], total: count || 0 };
  }

  private static async searchSolicitudIds(query: string): Promise<number[]> {
    const q = query.trim();
    if (!q) return [];

    const ids = new Set<number>();
    const numeric = Number(q);
    if (Number.isFinite(numeric)) {
      const { data: nroData, error: nroError } = await supabase
        .from("solicitud")
        .select("idsolicitud")
        .eq("nrosolicitud", numeric)
        .limit(200);

      if (nroError) {
        throw new Error(`Error buscando solicitudes: ${nroError.message}`);
      }

      (nroData || []).forEach((row: any) => {
        if (Number.isFinite(row.idsolicitud)) ids.add(row.idsolicitud);
      });
    } else {
      const { data: nroData, error: nroError } = await supabase
        .from("solicitud")
        .select("idsolicitud")
        .ilike("nrosolicitud", `%${q}%`)
        .limit(200);

      if (nroError) {
        if (nroError.code !== "42883") {
          throw new Error(`Error buscando solicitudes: ${nroError.message}`);
        }
      } else {
        (nroData || []).forEach((row: any) => {
          if (Number.isFinite(row.idsolicitud)) ids.add(row.idsolicitud);
        });
      }
    }

    const clienteIds = new Set<number>();
    const { data: clientesPorNombre, error: clientesNombreError } =
      await supabase
        .from("cliente")
        .select("idcliente")
        .ilike("appynom", `%${q}%`)
        .limit(200);

    if (clientesNombreError) {
      throw new Error(
        `Error buscando clientes por nombre: ${clientesNombreError.message}`,
      );
    }

    (clientesPorNombre || []).forEach((row: any) => {
      if (Number.isFinite(row.idcliente)) clienteIds.add(row.idcliente);
    });

    if (Number.isFinite(numeric)) {
      const { data: clientesPorDni, error: clientesDniError } = await supabase
        .from("cliente")
        .select("idcliente")
        .eq("dni", q)
        .limit(200);

      if (clientesDniError) {
        throw new Error(
          `Error buscando clientes por DNI: ${clientesDniError.message}`,
        );
      }

      (clientesPorDni || []).forEach((row: any) => {
        if (Number.isFinite(row.idcliente)) clienteIds.add(row.idcliente);
      });
    }

    if (clienteIds.size > 0) {
      const { data: solPorCliente, error: solError } = await supabase
        .from("solicitud")
        .select("idsolicitud")
        .in("relacliente", Array.from(clienteIds))
        .limit(500);

      if (solError) {
        throw new Error(`Error buscando solicitudes: ${solError.message}`);
      }

      (solPorCliente || []).forEach((row: any) => {
        if (Number.isFinite(row.idsolicitud)) ids.add(row.idsolicitud);
      });
    }

    return Array.from(ids);
  }

  /**
   * Obtiene una solicitud por ID con todos sus detalles
   */
  static async getSolicitudById(
    idsolicitud: number,
  ): Promise<SolicitudConDetalles | null> {
    const { data, error } = await supabase
      .from("solicitud")
      .select(
        `
        *,
        cliente(appynom, dni, direccion, telefono, localidad(nombre)),
        producto(descripcion),
        contratos(estado, token_acceso, url_pdf_firmado)
      `,
      )
      .eq("idsolicitud", idsolicitud)
      .single();

    if (error && error.code !== "PGRST116") {
      console.error("Error fetching solicitud:", error.message);
      throw new Error(`Error al obtener solicitud: ${error.message}`);
    }

    return data || null;
  }

  /**
   * Obtiene una solicitud por nrosolicitud
   */
  static async getSolicitudByNro(
    nrosolicitud: string,
  ): Promise<SolicitudConDetalles | null> {
    const { data, error } = await supabase
      .from("solicitud")
      .select(
        `
        *,
        cliente(appynom, dni, direccion, telefono, localidad(nombre)),
        producto(descripcion),
        contratos(estado, token_acceso, url_pdf_firmado)
      `,
      )
      .eq("nrosolicitud", nrosolicitud)
      .order("idsolicitud", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error && error.code !== "PGRST116") {
      console.error("Error fetching solicitud by nro:", error.message);
      throw new Error(`Error al obtener solicitud: ${error.message}`);
    }

    return data || null;
  }

  /**
   * Verifica si un nrosolicitud ya existe
   */
  static async nrosolicitudExists(nrosolicitud: string): Promise<boolean> {
    const { count, error } = await supabase
      .from("solicitud")
      .select("idsolicitud", { count: "exact" })
      .eq("nrosolicitud", nrosolicitud);

    if (error) {
      console.error("Error checking nrosolicitud:", error.message);
      return false;
    }

    return (count || 0) > 0;
  }

  /**
   * Crea una nueva solicitud
   */
  static async createSolicitud(dto: CreateSolicitudDTO): Promise<Solicitud> {
    const nroSolicitud =
      dto.nroSolicitud && dto.nroSolicitud.trim().length > 0
        ? dto.nroSolicitud
        : String(await this.getNextNroSolicitud());

    const { data, error } = await supabase
      .from("solicitud")
      .insert([
        {
          relacliente: dto.selectCliente,
          relaproducto: dto.idproducto,
          relavendedor: dto.selectVendedor,
          relausuario: dto.relausuario ?? null,
          monto: dto.monto,
          cantidadcuotas: dto.selectCuotas,
          totalabonado: 0,
          nrosolicitud: nroSolicitud,
          totalapagar: dto.totalapagar,
          porcentajepagado: 0,
          observacion: dto.observacion || "",
          estado: 1, // activa
          fechalta: new Date().toISOString(),
        },
      ])
      .select()
      .single();

    if (error) {
      console.error("Error creating solicitud:", error.message);
      throw new Error(`Error al crear solicitud: ${error.message}`);
    }

    return data;
  }

  /**
   * Actualiza una solicitud
   */
  static async updateSolicitud(dto: UpdateSolicitudDTO): Promise<Solicitud> {
    // Primero obtén el totalabonado actual para recalcular porcentaje
    const { data: solicitudActual } = await supabase
      .from("solicitud")
      .select("totalabonado")
      .eq("idsolicitud", dto.idsolicitud)
      .single();

    const totalabonado = solicitudActual?.totalabonado || 0;
    const nuevoPorcentaje = (totalabonado * 100) / dto.totalapagar;
    const porcentajePagado = Math.round(nuevoPorcentaje * 100) / 100;

    const { data, error } = await supabase
      .from("solicitud")
      .update({
        relacliente: dto.selectCliente ?? undefined,
        relavendedor: dto.selectVendedor ?? undefined,
        relausuario: dto.relausuario ?? undefined,
        monto: dto.monto,
        cantidadcuotas: dto.selectCuotas,
        nrosolicitud: dto.nroSolicitud || undefined,
        totalapagar: dto.totalapagar,
        relaproducto: dto.idproducto ?? undefined,
        porcentajepagado: porcentajePagado,
        observacion: dto.observacion,
        estado: dto.selectEstado,
      })
      .eq("idsolicitud", dto.idsolicitud)
      .select()
      .single();

    if (error) {
      console.error("Error updating solicitud:", error.message);
      throw new Error(`Error al actualizar solicitud: ${error.message}`);
    }

    return data;
  }

  /**
   * Obtiene todas las cuotas de una solicitud
   */
  static async getCuotasBySolicitud(relasolicitud: number): Promise<Cuota[]> {
    const { data, error } = await supabase
      .from("cuotas")
      .select("*")
      .eq("relasolicitud", relasolicitud)
      .order("nrocuota", { ascending: true });

    if (error) {
      console.error("Error fetching cuotas:", error.message);
      throw new Error(`Error al obtener cuotas: ${error.message}`);
    }

    return data || [];
  }

  /**
   * Crea cuotas para una solicitud
   */
  static async createCuotas(
    idsolicitud: number,
    cantidadcuotas: number,
    monto: number,
    mesInicial?: string,
  ): Promise<void> {
    // Calcula fecha inicial (mes actual, día 20)
    const hoy = new Date();
    let fechaVencimiento = new Date(hoy.getFullYear(), hoy.getMonth(), 20);

    // Si ya pasó el día 20, comienza desde próximo mes
    if (hoy.getDate() > 20) {
      fechaVencimiento.setMonth(fechaVencimiento.getMonth() + 1);
    }

    const cuotasArray = [];

    for (let i = 1; i <= cantidadcuotas; i++) {
      // Suma meses para cada cuota
      const vencimiento = new Date(fechaVencimiento);
      vencimiento.setMonth(vencimiento.getMonth() + (i - 1));

      cuotasArray.push({
        relasolicitud: idsolicitud,
        nrocuota: i,
        importe: monto,
        vencimiento: vencimiento.toISOString().split("T")[0], // YYYY-MM-DD
        estado: 0, // impaga
        saldoanterior: 0,
        fecha: null,
      });
    }

    const { error } = await supabase.from("cuotas").insert(cuotasArray);
    console.log("erro:", error);
    if (error) {
      console.error("Error creating cuotas:", error.message);
      throw new Error(`Error al crear cuotas: ${error.message}`);
    }
  }

  /**
   * Actualiza el importe de cuotas impagas
   */
  static async updateCuotasImpagas(
    relasolicitud: number,
    nuevoImporte: number,
  ): Promise<void> {
    const { error } = await supabase
      .from("cuotas")
      .update({ importe: nuevoImporte })
      .eq("relasolicitud", relasolicitud)
      .eq("estado", 0); // solo impagas

    if (error) {
      console.error("Error updating cuotas:", error.message);
      throw new Error(`Error al actualizar cuotas: ${error.message}`);
    }
  }

  /**
   * Agrega cuotas adicionales a una solicitud
   */
  static async adicionarCuotas(
    idsolicitud: number,
    cantidadNueva: number,
  ): Promise<void> {
    // Obtén la última cuota para calcular el siguiente vencimiento
    const { data: ultimasCuotas, error: errorCuota } = await supabase
      .from("cuotas")
      .select("*")
      .eq("relasolicitud", idsolicitud)
      .order("nrocuota", { ascending: false })
      .limit(1);

    if (errorCuota && errorCuota.code !== "PGRST116") {
      throw new Error(`Error al obtener última cuota: ${errorCuota.message}`);
    }
    // Obtén monto de la solicitud
    const { data: solicitud, error: errorSol } = await supabase
      .from("solicitud")
      .select("monto, cantidadcuotas, totalapagar, fechalta, totalabonado")
      .eq("idsolicitud", idsolicitud)
      .single();

    console.log(solicitud, errorSol);
    if (errorSol || !solicitud) {
      throw new Error(
        `Error al obtener solicitud: ${errorSol?.message || "No encontrada"}`,
      );
    }

    let valorCuota = 0;
    let proxNrocuota = 1;
    let proxVencimiento: Date;

    if (ultimasCuotas && ultimasCuotas.length > 0) {
      // Hay cuotas existentes: continuar desde la última
      const ultimaCuota = ultimasCuotas[0];
      valorCuota = ultimaCuota.importe;
      proxNrocuota = ultimaCuota.nrocuota + 1;
      proxVencimiento = new Date(ultimaCuota.vencimiento);
    } else {
      // Sin cuotas: usar monto base de la solicitud como valor de cada cuota
      // `monto` es el valor unitario por cuota (precio base)
      if (solicitud.monto && solicitud.monto > 0) {
        valorCuota = solicitud.monto;
      } else if (solicitud.totalapagar > 0 && cantidadNueva > 0) {
        // Fallback: dividir el total a pagar entre la cantidad a generar
        valorCuota = solicitud.totalapagar / cantidadNueva;
      }

      // Calcular fecha de inicio (igual que createCuotas: día 20)
      const hoy = new Date();
      proxVencimiento = new Date(hoy.getFullYear(), hoy.getMonth(), 20);
      // Si ya pasó el día 20, comenzar desde el próximo mes
      if (hoy.getDate() > 20) {
        proxVencimiento.setMonth(proxVencimiento.getMonth() + 1);
      }
      // La iteración del loop ya le suma +1 mes, entonces retrocedemos 1 mes
      proxVencimiento.setMonth(proxVencimiento.getMonth() - 1);
    }

    // Verificar que el valor de cuota sea válido
    if (!Number.isFinite(valorCuota) || valorCuota <= 0) {
      throw new Error(
        "No se puede determinar el importe de la cuota. Por favor, verifique que la solicitud tenga un monto base o total a pagar válido.",
      );
    }

    const cuotasArray = [];

    for (let i = 0; i < cantidadNueva; i++) {
      proxVencimiento = new Date(proxVencimiento);
      proxVencimiento.setMonth(proxVencimiento.getMonth() + 1);

      cuotasArray.push({
        relasolicitud: idsolicitud,
        nrocuota: proxNrocuota + i,
        importe: Math.round(valorCuota * 100) / 100, // redondeo para prevenir decimales largos
        vencimiento: proxVencimiento.toISOString().split("T")[0],
        estado: 0,
        saldoanterior: 0,
        fecha: null,
      });
    }

    // Inserta nuevas cuotas
    const { error: errorInsert } = await supabase
      .from("cuotas")
      .insert(cuotasArray);

    if (errorInsert) {
      throw new Error(`Error al insertar cuotas: ${errorInsert.message}`);
    }

    // Recalcular totales
    const montoAgregado = valorCuota * cantidadNueva;
    const nuevoTotalAPagar = (solicitud.totalapagar || 0) + montoAgregado;

    // Recalcular porcentaje y estado
    const { data: solActual } = await supabase
      .from("solicitud")
      .select("totalabonado, estado")
      .eq("idsolicitud", idsolicitud)
      .single();

    const totalAbonado = solActual?.totalabonado || 0;
    const nuevoPorcentaje =
      nuevoTotalAPagar > 0 ? (totalAbonado * 100) / nuevoTotalAPagar : 0;

    // Actualiza solicitud (si estaba en estado 2=Pagada y ahora queda saldo pendiente, reactivar a 1=Activa)
    const nuevaCant = (solicitud.cantidadcuotas || 0) + cantidadNueva;
    const updatePayload: Record<string, any> = {
      cantidadcuotas: nuevaCant,
      totalapagar: Math.round(nuevoTotalAPagar * 100) / 100,
      porcentajepagado: Math.round(nuevoPorcentaje * 100) / 100,
    };
    if (solActual?.estado === 2 && totalAbonado < nuevoTotalAPagar - 0.01) {
      updatePayload.estado = 1;
    }

    const { error: errorUpdate } = await supabase
      .from("solicitud")
      .update(updatePayload)
      .eq("idsolicitud", idsolicitud);

    if (errorUpdate) {
      throw new Error(`Error al actualizar solicitud: ${errorUpdate.message}`);
    }
  }

  /**
   * Actualiza observaciones
   */
  static async updateObservaciones(
    nrosolicitud: string,
    observacion: string,
  ): Promise<void> {
    const { error } = await supabase
      .from("solicitud")
      .update({ observacion })
      .eq("nrosolicitud", nrosolicitud);

    if (error) {
      throw new Error(`Error al actualizar observaciones: ${error.message}`);
    }
  }

  /**
   * Obtiene solicitudes con cuotas pagadas hoy/vencidas
   */
  static async getSolicitudesConFiltro(
    filtro: "pagas" | "impagas" | "bajas",
  ): Promise<any[]> {
    let query = supabase.from("solicitud").select(`
        *,
        cliente(appynom, telefono),
        producto(descripcion),
        cuotas(estado, importe),
        contratos(estado, token_acceso, url_pdf_firmado)
      `);

    const hoy = new Date().toISOString().split("T")[0];

    if (filtro === "pagas") {
      // Solicitudes con cuotas pagadas hoy
      query = query
        .filter("cuotas", "eq", `{"estado": 2, "vencimiento": "${hoy}"}`)
        .eq("estado", 1);
    } else if (filtro === "impagas") {
      // Solicitudes con cuotas impagas vencidas hoy
      query = query
        .filter("cuotas", "lte", `{"vencimiento": "${hoy}"}`)
        .filter("cuotas", "eq", `{"estado": 0}`)
        .eq("estado", 1);
    } else if (filtro === "bajas") {
      query = query.eq("estado", 0);
    }

    const { data, error } = await query;

    if (error) {
      throw new Error(`Error al filtrar solicitudes: ${error.message}`);
    }

    return data || [];
  }

  /**
   * Obtiene solicitudes de un usuario específico (mis ventas)
   */
  static async getSolicitudesByUsuario(
    iduser: number,
    page?: number,
    pageSize?: number,
  ): Promise<{
    data: SolicitudConDetalles[];
    total: number;
    kpis: MisVentasKPIs;
  }> {
    // KPI Query
    const { data: allUserSales, error: errorKpi } = await supabase
      .from("solicitud")
      .select("estado, totalapagar")
      .eq("relausuario", iduser);

    let kpis: MisVentasKPIs = {
      totalImporte: 0,
      activas: 0,
      pagadas: 0,
      bajas: 0,
    };

    if (!errorKpi && allUserSales) {
      kpis = {
        totalImporte: allUserSales.reduce(
          (acc: number, v: any) => acc + (v.totalapagar || 0),
          0,
        ),
        activas: allUserSales.filter((v: any) => v.estado === 1).length,
        pagadas: allUserSales.filter((v: any) => v.estado === 2).length,
        bajas: allUserSales.filter((v: any) => v.estado === 0).length,
      };
    }

    let query = supabase
      .from("solicitud")
      .select(
        `
        *,
        cliente(appynom, dni, direccion, telefono, localidad(nombre)),
        producto(descripcion),
        contratos(estado, token_acceso, url_pdf_firmado)
      `,
        { count: "exact" },
      )
      .eq("relausuario", iduser)
      .order("idsolicitud", { ascending: false });

    const size = pageSize && pageSize > 0 ? pageSize : undefined;
    const currentPage = page && page > 0 ? page : 1;
    if (size) {
      const from = (currentPage - 1) * size;
      const to = from + size - 1;
      query = query.range(from, to);
    }

    const { data, error, count } = await query;

    if (error) {
      throw new Error(`Error al obtener mis ventas: ${error.message}`);
    }

    return { data: data || [], total: count || 0, kpis };
  }
}
