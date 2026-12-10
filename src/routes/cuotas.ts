import crypto from "crypto";
import { Router, Request, Response } from "express";
import multer from "multer";
import { CuotaService, AdelantoService } from "../services/cuotaService";
import { CuotaRepository } from "../repositories/cuotaRepository";
import { AuditService } from "../services/auditService";
import { supabase } from "../db";
import { ComprobanteRepository } from "../repositories/comprobanteRepository";

const cuotasRouter = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

const getRequestMeta = (req: Request) => ({
  ip: (req.headers["x-forwarded-for"] as string) || req.ip,
  userAgent: req.headers["user-agent"] as string,
});

/**
 * GET /api/cuotas - Listar todas las cuotas
 */
cuotasRouter.get("/", async (req: Request, res: Response) => {
  try {
    const filtro = req.query.filtro as
      | "pagadas"
      | "impagas"
      | "vencidas"
      | "pendientes"
      | undefined;
    const q = typeof req.query.q === "string" ? req.query.q : undefined;
    const page = req.query.page ? Number(req.query.page) : undefined;
    const pageSize = req.query.pageSize ? Number(req.query.pageSize) : undefined;

    if (page !== undefined && (!Number.isFinite(page) || page <= 0)) {
      return res
        .status(400)
        .json({ success: false, error: "page inválido" });
    }
    if (
      pageSize !== undefined &&
      (!Number.isFinite(pageSize) || pageSize <= 0)
    ) {
      return res
        .status(400)
        .json({ success: false, error: "pageSize inválido" });
    }

    const cuotas = await CuotaService.obtenerCuotas(
      filtro,
      q,
      page,
      pageSize,
    );

    res.json({
      success: true,
      data: cuotas.data,
      total: cuotas.total,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: (error as Error).message,
    });
  }
});

/**
 * GET /api/cuotas/mis-registros - Obtener registros de cobranza del usuario actual
 */
cuotasRouter.get("/mis-registros", async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    if (!user?.iduser) {
      return res.status(401).json({ success: false, error: "Usuario no autenticado" });
    }

    const page = req.query.page ? Number(req.query.page) : undefined;
    const pageSize = req.query.pageSize ? Number(req.query.pageSize) : undefined;
    const mes = typeof req.query.mes === "string" ? req.query.mes : undefined;
    const q = typeof req.query.q === "string" ? req.query.q : undefined;

    const cuotas = await CuotaService.obtenerMisRegistros(user.iduser, page, pageSize, mes, q);

    res.json({
      success: true,
      data: cuotas.data,
      total: cuotas.total,
      totalRecaudado: cuotas.totalRecaudado,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: (error as Error).message,
    });
  }
});

/**
 * GET /api/cuotas/:idcuota - Obtener detalle de una cuota
 */
cuotasRouter.get("/:idcuota", async (req: Request, res: Response) => {
  try {
    const { idcuota } = req.params;

    const cuota = await CuotaRepository.getCuotaById(Number(idcuota));
    if (!cuota) {
      return res.status(404).json({
        success: false,
        error: "Cuota no encontrada",
      });
    }

    res.json({
      success: true,
      data: cuota,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: (error as Error).message,
    });
  }
});

/**
 * GET /api/cuotas/:idcuota/comprobantes - Listar comprobantes de cuota
 */
cuotasRouter.get(
  "/:idcuota/comprobantes",
  async (req: Request, res: Response) => {
    try {
      const idcuota = Number(req.params.idcuota);
      if (!Number.isFinite(idcuota) || idcuota <= 0) {
        return res.status(400).json({
          success: false,
          error: "idcuota inválido",
        });
      }
      const items = await ComprobanteRepository.listByCuota(idcuota);
      return res.json({ success: true, data: items });
    } catch (error) {
      return res.status(500).json({
        success: false,
        error: (error as Error).message,
      });
    }
  },
);

/**
 * POST /api/cuotas/:idcuota/comprobante - Subir comprobante PDF
 */
cuotasRouter.post(
  "/:idcuota/comprobante",
  upload.single("file"),
  async (req: Request, res: Response) => {
    try {
      const idcuota = Number(req.params.idcuota);
      if (!Number.isFinite(idcuota) || idcuota <= 0) {
        return res.status(400).json({
          success: false,
          error: "idcuota inválido",
        });
      }

      const file = req.file;
      if (!file) {
        return res.status(400).json({
          success: false,
          error: "Archivo PDF requerido",
        });
      }
      if (file.mimetype !== "application/pdf") {
        return res.status(400).json({
          success: false,
          error: "Solo se permite PDF",
        });
      }

      const cuota = await CuotaRepository.getCuotaById(idcuota);
      if (!cuota) {
        return res.status(404).json({
          success: false,
          error: "Cuota no encontrada",
        });
      }

      const ext = "pdf";
      const suffix = crypto.randomBytes(4).toString("hex");
      const safeName = `cuota-${idcuota}-${Date.now()}-${suffix}.${ext}`;
      const path = `cuotas/${idcuota}/${safeName}`;

      const { error: uploadError } = await supabase.storage
        .from("comprobantes")
        .upload(path, file.buffer, {
          contentType: file.mimetype,
          upsert: false,
        });
      if (uploadError) {
        return res.status(500).json({
          success: false,
          error: `Error al subir comprobante: ${uploadError.message}`,
        });
      }

      const { data: publicData } = supabase.storage
        .from("comprobantes")
        .getPublicUrl(path);

      let created;
      try {
        created = await ComprobanteRepository.create({
          idcuota,
          archivo_path: path,
          archivo_url: publicData.publicUrl,
          archivo_nombre: file.originalname,
          archivo_tipo: file.mimetype,
          archivo_size: file.size,
          created_by: (req as any).user?.iduser ?? null,
        });
      } catch (dbError) {
        await supabase.storage.from("comprobantes").remove([path]).catch((cleanupErr) => {
          console.error("Failed to cleanup uploaded comprobante:", cleanupErr);
        });
        throw dbError;
      }

      try {
        await AuditService.log({
          actor: (req as any).user,
          action: "CREATE",
          entity: "cuota_comprobante",
          entityId: created.idcomprobante,
          before: null,
          after: created,
          ...getRequestMeta(req),
        });
      } catch (auditError) {
        console.error("Audit log failed (comprobante):", auditError);
      }

      return res.status(201).json({ success: true, data: created });
    } catch (error) {
      return res.status(500).json({
        success: false,
        error: (error as Error).message,
      });
    }
  },
);

/**
 * GET /api/cuotas/solicitud/:idsolicitud - Obtener cuotas de una solicitud
 */
cuotasRouter.get(
  "/solicitud/:idsolicitud",
  async (req: Request, res: Response) => {
    try {
      const { idsolicitud } = req.params;

      const cuotasResumen = await CuotaService.obtenerCuotasSolicitud(
        Number(idsolicitud),
      );

      res.json({
        success: true,
        data: cuotasResumen,
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        error: (error as Error).message,
      });
    }
  },
);

/**
 * POST /api/cuotas/pagar - Pagar una cuota
 */
cuotasRouter.post("/pagar", async (req: Request, res: Response) => {
  try {
    const { idcuota, formapago } = req.body;
    const iduser = (req as any).user?.iduser;

    if (!idcuota) {
      return res.status(400).json({
        success: false,
        error: "idcuota es requerido",
      });
    }

    const before = await CuotaRepository.getCuotaById(Number(idcuota));
    const resultado = await CuotaService.pagarCuota({ idcuota, formapago, idusuariocobro: iduser });
    const after = await CuotaRepository.getCuotaById(Number(idcuota));

    try {
      await AuditService.log({
        actor: (req as any).user,
        action: "UPDATE",
        entity: "cuotas",
        entityId: idcuota,
        before,
        after,
        ...getRequestMeta(req),
      });
    } catch (auditError) {
      console.error("Audit log failed (pagar cuota):", auditError);
    }

    res.json({
      success: true,
      data: resultado,
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      error: (error as Error).message,
    });
  }
});

/**
 * POST /api/cuotas/pagar-multiples - Pagar múltiples cuotas
 */
cuotasRouter.post("/pagar-multiples", async (req: Request, res: Response) => {
  try {
    const { idcuotas, formapago } = req.body;
    const iduser = (req as any).user?.iduser;

    if (!idcuotas || !Array.isArray(idcuotas) || idcuotas.length === 0) {
      return res.status(400).json({
        success: false,
        error: "idcuotas debe ser un array no vacío",
      });
    }

    const before = await Promise.all(
      idcuotas.map((id: number) => CuotaRepository.getCuotaById(Number(id))),
    );
    const resultado = await CuotaService.pagarMultiplesCuotas({ idcuotas, formapago, idusuariocobro: iduser });
    const after = await Promise.all(
      idcuotas.map((id: number) => CuotaRepository.getCuotaById(Number(id))),
    );

    try {
      await AuditService.log({
        actor: (req as any).user,
        action: "UPDATE",
        entity: "cuotas",
        entityId: idcuotas.join(","),
        before,
        after,
        ...getRequestMeta(req),
      });
    } catch (auditError) {
      console.error("Audit log failed (pagar múltiples):", auditError);
    }

    res.json({
      success: true,
      data: resultado,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: (error as Error).message,
    });
  }
});

/**
 * PUT /api/cuotas/:idcuota/importe - Modificar importe de una cuota
 */
cuotasRouter.put("/:idcuota/importe", async (req: Request, res: Response) => {
  try {
    const { idcuota } = req.params;
    const { importe } = req.body;

    if (!importe) {
      return res.status(400).json({
        success: false,
        error: "importe es requerido",
      });
    }

    const before = await CuotaRepository.getCuotaById(Number(idcuota));
    const cuota = await CuotaService.modificarImporte({
      idcuota: Number(idcuota),
      importe: Number(importe),
    });
    const after = await CuotaRepository.getCuotaById(Number(idcuota));

    try {
      await AuditService.log({
        actor: (req as any).user,
        action: "UPDATE",
        entity: "cuotas",
        entityId: idcuota,
        before,
        after,
        ...getRequestMeta(req),
      });
    } catch (auditError) {
      console.error("Audit log failed (update importe):", auditError);
    }

    res.json({
      success: true,
      data: cuota,
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      error: (error as Error).message,
    });
  }
});

/**
 * PUT /api/cuotas/:idcuota/fecha-pago - Modificar fecha de pago de una cuota pagada
 */
cuotasRouter.put("/:idcuota/fecha-pago", async (req: Request, res: Response) => {
  try {
    const { idcuota } = req.params;
    const { fechaPago } = req.body as { fechaPago?: string };

    if (!idcuota || isNaN(Number(idcuota))) {
      return res.status(400).json({
        success: false,
        error: "ID de cuota inválido",
      });
    }

    if (!fechaPago || !/^\d{4}-\d{2}-\d{2}$/.test(fechaPago)) {
      return res.status(400).json({
        success: false,
        error: "fechaPago inválida (formato YYYY-MM-DD requerido)",
      });
    }

    const before = await CuotaRepository.getCuotaById(Number(idcuota));
    const cuota = await CuotaService.actualizarFechaPago(
      Number(idcuota),
      fechaPago,
    );
    const after = await CuotaRepository.getCuotaById(Number(idcuota));

    try {
      await AuditService.log({
        actor: (req as any).user,
        action: "UPDATE",
        entity: "cuotas",
        entityId: Number(idcuota),
        before,
        after,
        ...getRequestMeta(req),
      });
    } catch (auditError) {
      console.error("Audit log failed (update fecha pago):", auditError);
    }

    res.json({
      success: true,
      data: cuota,
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      error: (error as Error).message,
    });
  }
});

/**
 * PUT /api/cuotas/:idcuota/formapago - Modificar forma de pago de una cuota
 */
cuotasRouter.put("/:idcuota/formapago", async (req: Request, res: Response) => {
  try {
    const { idcuota } = req.params;
    const { formapago } = req.body;

    if (!idcuota || isNaN(Number(idcuota))) {
      return res.status(400).json({
        success: false,
        error: "idcuota inválido",
      });
    }

    if (!formapago) {
      return res.status(400).json({
        success: false,
        error: "formapago es requerido",
      });
    }

    const { data: updated, error } = await supabase
      .from("cuotas")
      .update({ formapago })
      .eq("idcuota", Number(idcuota))
      .select()
      .single();

    if (error || !updated) {
      throw new Error(error?.message || "No se pudo actualizar la forma de pago");
    }

    res.json({
      success: true,
      data: updated,
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      error: (error as Error).message,
    });
  }
});


/**
 * PUT /api/cuotas/solicitud/:idsolicitud/recalcular-vencimientos
 * Actualiza la fecha de inicio de la solicitud y recalcula las fechas
 * de vencimiento de todas las cuotas IMPAGAS de dicha solicitud.
 */
cuotasRouter.put(
  "/solicitud/:idsolicitud/recalcular-vencimientos",
  async (req: Request, res: Response) => {
    try {
      const idsolicitud = Number(req.params.idsolicitud);
      const { fechaInicio } = req.body as { fechaInicio?: string };

      if (!Number.isFinite(idsolicitud) || idsolicitud <= 0) {
        return res.status(400).json({ success: false, error: "idsolicitud inválido" });
      }
      if (!fechaInicio || !/^\d{4}-\d{2}-\d{2}$/.test(fechaInicio)) {
        return res.status(400).json({ success: false, error: "fechaInicio inválida (formato YYYY-MM-DD requerido)" });
      }

      // 1. Update fechalta on the solicitud
      const { error: solError } = await supabase
        .from("solicitud")
        .update({ fechalta: new Date(fechaInicio).toISOString() })
        .eq("idsolicitud", idsolicitud);

      if (solError) {
        return res.status(500).json({ success: false, error: `Error actualizando solicitud: ${solError.message}` });
      }

      // 2. Recalculate vencimientos for all unpaid cuotas
      const cuotasActualizadas = await CuotaRepository.recalcularVencimientos(idsolicitud, fechaInicio);

      try {
        await AuditService.log({
          actor: (req as any).user,
          action: "UPDATE",
          entity: "solicitud_vencimientos",
          entityId: idsolicitud,
          before: null,
          after: { fechaInicio, cuotasActualizadas },
          ...getRequestMeta(req),
        });
      } catch (auditError) {
        console.error("Audit log failed (recalcular-vencimientos):", auditError);
      }

      return res.json({
        success: true,
        data: { cuotasActualizadas, fechaInicio },
      });
    } catch (error) {
      return res.status(500).json({ success: false, error: (error as Error).message });
    }
  },
);

/**
 * DELETE /api/cuotas/:idcuota - Eliminar una cuota
 */
cuotasRouter.delete("/:idcuota", async (req: Request, res: Response) => {
  try {
    const { idcuota } = req.params;

    if (!idcuota || isNaN(Number(idcuota))) {
      return res.status(400).json({
        success: false,
        error: "ID de cuota inválido",
      });
    }

    const before = await CuotaRepository.getCuotaById(Number(idcuota));

    const resultado = await CuotaService.eliminarCuota(Number(idcuota));

    if (!resultado.success) {
      return res.status(400).json(resultado);
    }

    try {
      await AuditService.log({
        actor: (req as any).user,
        action: "DELETE",
        entity: "cuotas",
        entityId: Number(idcuota),
        before,
        after: null,
        ...getRequestMeta(req),
      });
    } catch (auditError) {
      console.error("Audit log failed (delete cuota):", auditError);
    }

    res.json(resultado);
  } catch (error) {
    res.status(500).json({
      success: false,
      error: (error as Error).message,
    });
  }
});
export default cuotasRouter;
