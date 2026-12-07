/** Erreur connue du serveur en ligne : code HTTP + code lisible par la caisse. */
export class CloudAppError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
  ) {
    super(code);
  }
}
