import type { FastifyError, FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import type { ApiError } from '@restokasa/shared';

/** Erreur métier connue : code HTTP + clé i18n pour l'interface. */
export class AppError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    readonly messageKey: string,
    readonly details?: unknown,
  ) {
    super(code);
    this.name = 'AppError';
  }
}

export function errorBody(code: string, messageKey: string, details?: unknown): ApiError {
  return { error: { code, messageKey, ...(details === undefined ? {} : { details }) } };
}

/**
 * Gestion d'erreurs unique : jamais de pile d'appels ni de détail interne
 * renvoyé au client ; les erreurs inattendues sont journalisées côté serveur.
 */
export function registerErrorHandling(app: FastifyInstance): void {
  app.setErrorHandler((err: FastifyError | Error, request, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.statusCode).send(errorBody(err.code, err.messageKey, err.details));
    }
    if (err instanceof ZodError) {
      return reply.status(400).send(errorBody('VALIDATION', 'errors.validation', err.issues));
    }
    const status = 'statusCode' in err && typeof err.statusCode === 'number' ? err.statusCode : 500;
    if (status < 500) {
      return reply.status(status).send(errorBody('BAD_REQUEST', 'errors.badRequest'));
    }
    request.log.error({ err }, 'erreur inattendue');
    return reply.status(500).send(errorBody('INTERNAL', 'errors.internal'));
  });

  app.setNotFoundHandler((_request, reply) => {
    reply.status(404).send(errorBody('NOT_FOUND', 'errors.notFound'));
  });
}
