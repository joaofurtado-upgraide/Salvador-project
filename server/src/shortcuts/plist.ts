// Escrita de property lists em XML: só os tipos de que os Atalhos precisam.

export type Plist = string | number | boolean | Plist[] | { [chave: string]: Plist };

const escapar = (s: string): string =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function valor(v: Plist): string {
  if (typeof v === "string") return `<string>${escapar(v)}</string>`;
  if (typeof v === "boolean") return v ? "<true/>" : "<false/>";
  if (typeof v === "number") return `<integer>${Math.trunc(v)}</integer>`;
  if (Array.isArray(v)) return `<array>${v.map(valor).join("")}</array>`;
  const pares = Object.entries(v).map(([k, x]) => `<key>${escapar(k)}</key>${valor(x)}`);
  return `<dict>${pares.join("")}</dict>`;
}

export function toPlistXml(raiz: Plist): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n' +
    `<plist version="1.0">${valor(raiz)}</plist>\n`
  );
}
