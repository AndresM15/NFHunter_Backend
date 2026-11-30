// Sin valor por defecto: el repositorio es público y una clave escrita en el
// código permitiría firmar sesiones a cualquiera.
export function jwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('Falta la variable de entorno JWT_SECRET.');
  }
  return secret;
}
