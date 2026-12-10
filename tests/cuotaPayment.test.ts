import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response, NextFunction } from "express";

const mockMaybeSingle = vi.fn();
const mockSingle = vi.fn();
const mockNeq = vi.fn();
const mockEq = vi.fn();
const mockSelect = vi.fn();
const mockUpdate = vi.fn();
const mockFrom = vi.fn();

vi.mock("../src/db", () => ({
  supabase: {
    from: (...args: any[]) => mockFrom(...args),
  },
}));

vi.mock("@sentry/node", () => ({
  default: {
    init: vi.fn(),
    setupExpressErrorHandler: vi.fn(),
    captureException: vi.fn(),
  },
}));

import { CuotaRepository } from "../src/repositories/cuotaRepository";
import { errorHandler } from "../src/middleware/errorHandler";

describe("CuotaRepository.pagarCuota - atomicidad contra pagos concurrentes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("lanza 'Esta cuota ya está pagada' si la actualización condicional no afecta filas (race condition)", async () => {
    // 1er llamado: getCuotaById -> devuelve cuota impaga
    // 2do llamado: update condicional con .neq("estado", 2) -> maybeSingle devuelve null
    let callCount = 0;
    mockFrom.mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        return {
          select: () => ({
            eq: () => ({
              single: mockSingle.mockResolvedValue({
                data: { idcuota: 38586, relasolicitud: 1135, importe: 50000, estado: 0 },
                error: null,
              }),
            }),
          }),
        };
      }
      return {
        update: mockUpdate.mockReturnValue({
          eq: mockEq.mockReturnValue({
            neq: mockNeq.mockReturnValue({
              select: mockSelect.mockReturnValue({
                maybeSingle: mockMaybeSingle.mockResolvedValue({
                  data: null,
                  error: null,
                }),
              }),
            }),
          }),
        }),
      };
    });

    await expect(
      CuotaRepository.pagarCuota(38586, "Transferencia", 1),
    ).rejects.toThrow("Esta cuota ya está pagada");

    expect(mockNeq).toHaveBeenCalledWith("estado", 2);
  });
});

describe("errorHandler - MulterError", () => {
  it("devuelve 400 con mensaje claro cuando un comprobante supera 10 MB", () => {
    const err = Object.assign(new Error("File too large"), {
      name: "MulterError",
      code: "LIMIT_FILE_SIZE",
    });

    const json = vi.fn();
    const status = vi.fn().mockReturnValue({ json });
    const req = { method: "POST", path: "/api/cuotas/38586/comprobante", ip: "127.0.0.1" } as unknown as Request;
    const res = { status } as unknown as Response;
    const next = vi.fn() as unknown as NextFunction;

    errorHandler(err, req, res, next);

    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        statusCode: 400,
        error: "El archivo supera el tamaño máximo permitido (10 MB)",
      }),
    );
  });
});
