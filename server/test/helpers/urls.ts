export const TEMPLATE_DB = "hh_template";
export const TEST_APP_PASSWORD = "palavra-passe-de-teste";

/** Devolve a mesma ligação, mas para outra base de dados. */
export function withDatabase(url: string, database: string): string {
  const u = new URL(url);
  u.pathname = `/${database}`;
  return u.toString();
}

/** Devolve a ligação com outro utilizador e palavra-passe. */
export function withCredentials(url: string, user: string, password: string): string {
  const u = new URL(url);
  u.username = user;
  u.password = password;
  return u.toString();
}
